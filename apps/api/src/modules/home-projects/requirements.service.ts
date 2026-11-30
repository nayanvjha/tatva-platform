import { Inject, Injectable } from '@nestjs/common';
import {
  BoardRequirement,
  HomeRequirements,
  RequirementConfirmation,
  type ConfirmRequirement,
  type RequirementList,
  type RequirementRow,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import {
  confirmableKey,
  emptyRequirements,
  evaluateRequirements,
  requirementKeys,
} from '@tatva/design';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { AuditService } from '../../common/audit/audit.service';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import type { Runner } from '../conversations/conversation-views';
import { readStoredPlan } from '../plans/plan-store';
import { projectAccess } from '../projects/project-access';

/**
 * Scenario 2 W1.10: the project's requirements with statuses the plan's checks decide. Computed on
 * read (`evaluateRequirements`), never stored. Any project member reads; the owner or the project's
 * professional confirms what the plan cannot show (a wish, attached bathrooms) on the plan's current
 * version. Confirmations are server-stamped in `home_projects.design.confirmations`; audit rows
 * carry the key and version only (a wish's words stay out of the log).
 */
const Confirmations = z.array(RequirementConfirmation).max(40);
const BoardRows = z.array(BoardRequirement).max(30);
const json = (v: unknown) => (typeof v === 'string' ? (JSON.parse(v) as unknown) : v);

interface ProjectRow {
  requirements: unknown;
  design: unknown;
}

@Injectable()
export class RequirementsService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly audit: AuditService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  private async load(tx: Runner, projectId: string, planId: string | null) {
    const [p] = (await tx.execute(sql`
      SELECT requirements, design FROM home_projects WHERE id = ${projectId}`)) as unknown as ProjectRow[];
    const req = HomeRequirements.safeParse(json(p?.requirements));
    const design = json(p?.design) as { confirmations?: unknown; board_rows?: unknown } | null;
    const confirmations = Confirmations.safeParse(design?.confirmations ?? []);
    const boardRows = BoardRows.safeParse(design?.board_rows ?? []);
    // The chosen plan, or the project's most recently updated live plan.
    const [plan] = (await tx.execute(sql`
      SELECT p.id, p.current_version, v.scene FROM home_plans p
        JOIN home_plan_versions v ON v.plan_id = p.id AND v.version = p.current_version
       WHERE p.project_id = ${projectId} AND p.deleted_at IS NULL
         ${planId ? sql`AND p.id = ${planId}` : sql``}
       ORDER BY p.updated_at DESC, p.id LIMIT 1`)) as unknown as {
      id: string;
      current_version: number;
      scene: unknown;
    }[];
    if (planId && !plan) throw new ApiError('NOT_FOUND');
    return {
      req: req.success ? req.data : null,
      confirmations: confirmations.success ? confirmations.data : [],
      boardRows: boardRows.success ? boardRows.data : [],
      plan: plan
        ? {
            id: plan.id,
            version: Number(plan.current_version),
            scene: readStoredPlan(plan.id, plan.scene),
          }
        : null,
    };
  }

  async list(actor: UserActor, projectId: string, planId: string | null): Promise<RequirementList> {
    return this.db.transaction(async (tx) => {
      await projectAccess(tx, actor.userId, projectId, 'view', { missing: 'NOT_FOUND' });
      const s = await this.load(tx, projectId, planId);
      return {
        plan_id: s.plan?.id ?? null,
        version: s.plan?.version ?? null,
        rows: s.req
          ? evaluateRequirements(
              s.req,
              s.plan ? { scene: s.plan.scene, version: s.plan.version } : null,
              s.confirmations,
              s.boardRows,
            )
          : // W2.02: a canvas-first project with no requirements yet still lists its board rows.
            evaluateRequirements(emptyRequirements(), null, s.confirmations, s.boardRows).filter(
              (r) => r.source === 'board',
            ),
      };
    });
  }

  async confirm(
    actor: UserActor,
    projectId: string,
    body: ConfirmRequirement,
  ): Promise<RequirementRow> {
    const me = actor.userId;
    return this.db.transaction(async (tx) => {
      const head = await projectAccess(tx, me, projectId, 'view', {
        lock: true,
        missing: 'NOT_FOUND',
      });
      if (head.role !== 'owner' && head.role !== 'professional') throw new ApiError('NOT_FOUND');
      const s = await this.load(tx, projectId, null);
      const boardKey = body.key.startsWith('board:');
      if (
        (!s.req && !boardKey) ||
        !requirementKeys(s.req ?? emptyRequirements(), s.boardRows).has(body.key)
      )
        throw new ApiError('VALIDATION_FAILED', { fields: { key: 'not_a_requirement' } });
      // AC-06: what the plan can show is decided by the check alone.
      if (!confirmableKey(body.key))
        throw new ApiError('VALIDATION_FAILED', { fields: { key: 'decided_by_the_plan' } });
      if (!s.plan || s.plan.version !== body.version)
        throw new ApiError('VALIDATION_FAILED', { fields: { version: 'not_current' } });
      const [u] = (await tx.execute(sql`
        SELECT coalesce(left(nullif(btrim(name), ''), 120), 'A member') AS name FROM users WHERE id = ${me}`)) as unknown as {
        name: string;
      }[];
      const next = [
        ...s.confirmations.filter((c) => c.key !== body.key),
        {
          key: body.key,
          version: body.version,
          by_user_id: me,
          by_name: u!.name.trim().split(/\s+/)[0]!,
          at: new Date().toISOString(),
        },
      ];
      await this.write(tx, projectId, next);
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: me },
        action: 'project.requirement_confirmed',
        entityType: 'home_project',
        entityId: projectId,
        after: { key: body.key, version: body.version },
      });
      const rows = evaluateRequirements(
        s.req ?? emptyRequirements(),
        { scene: s.plan.scene, version: s.plan.version },
        next,
        s.boardRows,
      );
      return rows.find((r) => r.key === body.key)!;
    });
  }

  async withdraw(actor: UserActor, projectId: string, key: string): Promise<void> {
    const me = actor.userId;
    await this.db.transaction(async (tx) => {
      const head = await projectAccess(tx, me, projectId, 'view', {
        lock: true,
        missing: 'NOT_FOUND',
      });
      const s = await this.load(tx, projectId, null);
      const c = s.confirmations.find((x) => x.key === key);
      if (!c) throw new ApiError('NOT_FOUND');
      if (head.role !== 'owner' && c.by_user_id !== me) throw new ApiError('NOT_FOUND');
      await this.write(
        tx,
        projectId,
        s.confirmations.filter((x) => x.key !== key),
      );
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: me },
        action: 'project.requirement_confirmation_withdrawn',
        entityType: 'home_project',
        entityId: projectId,
        after: { key },
      });
    });
  }

  private async write(tx: Runner, projectId: string, confirmations: RequirementConfirmation[]) {
    await tx.execute(sql`
      UPDATE home_projects
         SET design = coalesce(design, '{}'::jsonb) ||
                      jsonb_build_object('confirmations', ${JSON.stringify(confirmations)}::jsonb)
       WHERE id = ${projectId}`);
  }
}
