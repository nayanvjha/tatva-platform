import { Inject, Injectable } from '@nestjs/common';
import type { RedesignSharing } from '@tatva/contracts';
import { REDESIGN_APPROVAL_WORDING_VERSION, redesignSnapshot } from '@tatva/core';
import type { DbHandle } from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import { DB } from '../../infra/infra.module';
import { assertAiOutputReleasable } from '../ai/output-review';
import { RedesignSharesService } from '../ai/redesign-shares.service';
import { ApprovalsService } from './approvals.service';

/**
 * EC-018 (D-EC-1806) redesign approval by name, moved here from `modules/ai` by Scenario 2 W0.04
 * so the approvals record is reachable only from people's flows. The owner approves a version (it
 * moves the one approval on `design_projects`, as before) or withdraws it; each decision also writes
 * one `approvals` row in the same transaction: approving another version writes a `superseded` row
 * for the old approval and an `approved` row for the new one; approving the approved version again
 * and withdrawing when nothing is approved change nothing, as before.
 */
@Injectable()
export class RedesignApprovalService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly shares: RedesignSharesService,
    private readonly approvals: ApprovalsService,
    private readonly audit: AuditService,
  ) {}

  async approve(actor: UserActor, versionId: string): Promise<RedesignSharing> {
    await this.shares.assertOn();
    const me = actor.userId;
    return this.handle.db.transaction(async (tx) => {
      const version = await this.shares.ownVersion(tx, me, versionId, true);
      assertAiOutputReleasable(version.file_purpose, version.file_moderation);
      await tx.execute(sql`
        UPDATE design_projects
           SET approved_redesign_version_id = ${version.id}, approved_by_user_id = ${me},
               approved_at = now(), updated_at = now()
         WHERE id = ${version.project_id}`);
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: me },
        action: 'redesign_version.approve',
        entityType: 'design_project',
        entityId: version.project_id,
        after: { version_id: version.id, version_number: version.number },
      });
      const [d] = (await tx.execute(sql`
        SELECT dp.home_project_id, v.file_id FROM design_projects dp
          JOIN redesign_versions v ON v.id = ${version.id}
         WHERE dp.id = ${version.project_id}`)) as unknown as {
        home_project_id: string | null;
        file_id: string | null;
      }[];
      await this.approvals.record(tx, {
        homeProjectId: d?.home_project_id ?? null,
        subjectKind: 'redesign',
        subjectId: version.project_id,
        subjectVersion: version.number,
        subjectRefId: version.id,
        scope: 'design',
        decision: 'approved',
        snapshot: redesignSnapshot({
          design_project_id: version.project_id,
          version_id: version.id,
          number: version.number,
          file_id: d?.file_id ?? null,
        }),
        approverUserId: me,
        approverRole: 'homeowner',
        wordingVersion: REDESIGN_APPROVAL_WORDING_VERSION,
        same: 'skip',
      });
      return this.shares.view(tx, me, version.project_id);
    });
  }

  async withdraw(actor: UserActor, projectId: string): Promise<RedesignSharing> {
    await this.shares.assertOn();
    const me = actor.userId;
    return this.handle.db.transaction(async (tx) => {
      await this.shares.ownProject(tx, me, projectId);
      const [before] = (await tx.execute(sql`
        SELECT dp.approved_redesign_version_id AS version_id, dp.home_project_id, v.number, v.file_id
          FROM design_projects dp
          LEFT JOIN redesign_versions v ON v.id = dp.approved_redesign_version_id
         WHERE dp.id = ${projectId} FOR UPDATE OF dp`)) as unknown as {
        version_id: string | null;
        home_project_id: string | null;
        number: number | null;
        file_id: string | null;
      }[];
      if (before?.version_id) {
        await tx.execute(sql`
          UPDATE design_projects
             SET approved_redesign_version_id = NULL, approved_by_user_id = NULL, approved_at = NULL,
                 updated_at = now()
           WHERE id = ${projectId}`);
        await this.audit.write(tx, {
          actor: { actorType: 'user', actorId: me },
          action: 'redesign_version.approval_withdraw',
          entityType: 'design_project',
          entityId: projectId,
          before: { version_id: before.version_id },
        });
        await this.approvals.record(tx, {
          homeProjectId: before.home_project_id,
          subjectKind: 'redesign',
          subjectId: projectId,
          subjectVersion: Number(before.number ?? 0),
          subjectRefId: before.version_id,
          scope: 'design',
          decision: 'withdrawn',
          snapshot: redesignSnapshot({
            design_project_id: projectId,
            version_id: before.version_id,
            number: before.number ?? 0,
            file_id: before.file_id,
          }),
          approverUserId: me,
          approverRole: 'homeowner',
          wordingVersion: REDESIGN_APPROVAL_WORDING_VERSION,
          same: 'skip',
        });
      }
      return this.shares.view(tx, me, projectId);
    });
  }
}
