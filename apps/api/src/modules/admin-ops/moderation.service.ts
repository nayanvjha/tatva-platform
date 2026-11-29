import { Inject, Injectable } from '@nestjs/common';
import type {
  AdminHide,
  AdminHideResult,
  AdminRestore,
  AdminRestoreResult,
} from '@tatva/contracts';
import {
  ntf15DedupeKey,
  ntf15PortfolioProjectHidden,
  ntf33DedupeKey,
  ntf33PortfolioPhotoHidden,
  reasonText,
} from '@tatva/core';
import {
  type DbHandle,
  refreshPortfolioCompleteness,
  reopenPortfolioProject,
  withholdPortfolioImage,
} from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { StaffActor } from '../../common/access/current-user.decorator';
import { AuditService } from '../../common/audit/audit.service';
import { runnerOf, type Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { NTF, type InAppCopy } from '../notifications/catalogue';
import { NotificationService } from '../notifications/notification.service';
import type { PushInput } from '@tatva/core';
import { AccountActionsService } from './account-actions.service';
import { refundRunAfterTakedown } from '../credits/refund';
import { ServerEventsService } from '../../common/analytics/server-events.service';

export type HideTarget =
  'message' | 'portfolio_project' | 'portfolio_image' | 'board' | 'ai_output' | 'library_design';
export type RestoreTarget = 'message' | 'portfolio_project' | 'portfolio_image';

/** What a hide or restore changed, for the audit row and the subject's notice. */
export interface TargetChange {
  subjectUserId: string | null;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  /** The subject's notice; the caller emits it with the moderation action's dedupe key. */
  notice: { copy: InAppCopy; entity: { type: string; id: string }; push?: PushInput } | null;
}

const one = async <T>(tx: Tx, query: ReturnType<typeof sql>): Promise<T | undefined> =>
  ((await tx.execute(query)) as unknown as T[])[0];

const iso = (d: Date | string | null) => (d ? new Date(d).toISOString() : null);

/**
 * Staff hide and restore (08 §4.6.4 hide branch, §4.6.6, §4.6.7; REQ-SAFE-004, REQ-SAFE-007). The
 * target changes reuse the P6 and P10 paths: a project is hidden with `moderation_hidden_at` and
 * `status = hidden`; a photo with `portfolio_images.moderation_hidden_at` and the shared hold rule;
 * a message with `messages.moderation_hidden_at`. A board has no hidden state, so hiding it ends
 * every live share (its owner keeps it); an AI design's file is removed (D-P14-47). Restore lifts a
 * staff hide or the three-reporter hold; a project goes back to `published` only with a ready
 * photo and publishing open, else `hidden` (D-P14-48).
 */
@Injectable()
export class ModerationService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly audit: AuditService,
    private readonly notifications: NotificationService,
    private readonly actions: AccountActionsService,
    private readonly events: ServerEventsService,
  ) {}

  // -------------------------------------------------------------------------------------------
  // Routes: POST /admin/moderation/hide and /restore

  async hide(staff: StaffActor, body: AdminHide, reason: string): Promise<AdminHideResult> {
    return this.db.db.transaction(async (tx) => {
      const change = await this.hideTarget(tx, body.target_type, body.target_id, body.reason_code);
      const actionId = await this.actions.moderationAction(tx, staff, {
        subjectUserId: change.subjectUserId,
        targetType: body.target_type,
        targetId: body.target_id,
        action: 'hide',
        reasonCode: body.reason_code,
        note: body.note,
      });
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'moderation.hide',
        entityType: body.target_type,
        entityId: body.target_id,
        before: change.before,
        after: { ...change.after, moderation_action_id: actionId, reason_code: body.reason_code },
      });
      await this.notify(tx, change, actionId);
      if (body.reason_code === 'copyright' && change.subjectUserId) {
        await this.actions.applyCopyrightRule(tx, staff.staffId, change.subjectUserId, reason);
      }
      return {
        target_type: body.target_type,
        target_id: body.target_id,
        moderation_action_id: actionId,
      };
    });
  }

  async restore(
    staff: StaffActor,
    body: AdminRestore,
    reason: string,
  ): Promise<AdminRestoreResult> {
    return this.db.db.transaction(async (tx) => {
      if (body.report_id) {
        const report = await one<{ id: string }>(
          tx,
          sql`SELECT id FROM reports WHERE id = ${body.report_id}
               AND target_type = ${body.target_type}::report_target AND target_id = ${body.target_id}`,
        );
        if (!report) throw new ApiError('NOT_FOUND');
      }
      const change = await this.restoreTarget(tx, body.target_type, body.target_id);
      const actionId = await this.actions.moderationAction(tx, staff, {
        subjectUserId: change.subjectUserId,
        targetType: body.target_type,
        targetId: body.target_id,
        action: 'restore',
        reasonCode: body.reason_code,
        note: body.note,
        reportId: body.report_id ?? null,
      });
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'moderation.restore',
        entityType: body.target_type,
        entityId: body.target_id,
        before: change.before,
        after: { ...change.after, moderation_action_id: actionId },
      });
      return {
        target_type: body.target_type,
        target_id: body.target_id,
        status: typeof change.after.status === 'string' ? change.after.status : 'visible',
      };
    });
  }

  /** Emits the subject's notice with the action's dedupe key (11 §3.2). */
  async notify(tx: Tx, change: TargetChange, actionId: string): Promise<void> {
    if (!change.notice || !change.subjectUserId) return;
    const key =
      change.notice.copy.code === 'NTF-15' ? ntf15DedupeKey(actionId) : ntf33DedupeKey(actionId);
    await this.notifications.emit(tx, {
      userId: change.subjectUserId,
      copy: change.notice.copy,
      entity: change.notice.entity,
      dedupeKey: key,
      ...(change.notice.push ? { push: change.notice.push } : {}),
    });
  }

  // -------------------------------------------------------------------------------------------
  // Target changes, inside the caller's transaction

  /** Hides one target. 409 `INVALID_STATE` when staff already hid it (08 §4.6.6). */
  async hideTarget(
    tx: Tx,
    type: HideTarget,
    id: string,
    reasonCode: string,
  ): Promise<TargetChange> {
    switch (type) {
      case 'message': {
        const m = await one<{
          sender_user_id: string | null;
          conversation_id: string;
          moderation_hidden_at: Date | null;
        }>(
          tx,
          sql`SELECT sender_user_id, conversation_id, moderation_hidden_at FROM messages
               WHERE id = ${id} FOR UPDATE`,
        );
        if (!m) throw new ApiError('NOT_FOUND');
        // A message held by reports is already hidden; the decision makes the hide final.
        await tx.execute(sql`
          UPDATE messages SET moderation_hidden_at = coalesce(moderation_hidden_at, now())
           WHERE id = ${id}`);
        return {
          subjectUserId: m.sender_user_id,
          before: { moderation_hidden_at: iso(m.moderation_hidden_at) },
          after: { moderation_hidden_at: 'set' },
          notice: {
            copy: NTF.contentHidden('message', reasonCode, `/messages/${m.conversation_id}`),
            entity: { type: 'conversation', id: m.conversation_id },
          },
        };
      }
      case 'portfolio_project': {
        const p = await one<{
          status: string;
          title: string;
          moderation_hidden_at: Date | null;
          professional_id: string;
          owner: string;
        }>(
          tx,
          sql`SELECT pp.status::text AS status, pp.title, pp.moderation_hidden_at,
                     pp.professional_id, pr.user_id AS owner
                FROM portfolio_projects pp JOIN professionals pr ON pr.id = pp.professional_id
               WHERE pp.id = ${id} AND pp.deleted_at IS NULL
               FOR UPDATE OF pp`,
        );
        if (!p) throw new ApiError('NOT_FOUND');
        if (p.moderation_hidden_at) throw new ApiError('INVALID_STATE', { hidden: true });
        await tx.execute(sql`
          UPDATE portfolio_projects SET moderation_hidden_at = now(), status = 'hidden'
           WHERE id = ${id}`);
        await refreshPortfolioCompleteness(runnerOf(tx), p.professional_id);
        return {
          subjectUserId: p.owner,
          before: { status: p.status, moderation_hidden_at: null },
          after: { status: 'hidden', moderation_hidden_at: 'set' },
          notice: {
            copy: ntf15PortfolioProjectHidden(p.title, id, reasonText(reasonCode)),
            entity: { type: 'portfolio_project', id },
            // The project title is the one name NTF-15 may carry (D-P10, C-3).
            push: { code: 'NTF-15', projectTitle: p.title },
          },
        };
      }
      case 'portfolio_image': {
        // Lock order as the owner API and the worker: the project row, then the image and file.
        const i = await one<{
          project_id: string;
          file_id: string;
          moderation_hidden_at: Date | null;
          file_status: string;
          professional_id: string;
          owner: string;
        }>(
          tx,
          sql`SELECT pp.id AS project_id, pi.file_id, pi.moderation_hidden_at,
                     f.moderation_status::text AS file_status, pp.professional_id, pr.user_id AS owner
                FROM portfolio_images pi
                JOIN portfolio_projects pp ON pp.id = pi.project_id
                JOIN professionals pr ON pr.id = pp.professional_id
                JOIN files f ON f.id = pi.file_id
               WHERE pi.id = ${id} AND pp.deleted_at IS NULL
               FOR UPDATE OF pp`,
        );
        if (!i) throw new ApiError('NOT_FOUND');
        if (i.moderation_hidden_at) throw new ApiError('INVALID_STATE', { hidden: true });
        await tx.execute(sql`
          UPDATE portfolio_images SET moderation_hidden_at = now() WHERE id = ${id}`);
        // A photo held by reports or the scanner leaves the Held images tab once it is decided.
        if (i.file_status === 'flagged') {
          await tx.execute(
            sql`UPDATE files SET moderation_status = 'removed' WHERE id = ${i.file_id}`,
          );
        }
        const run = runnerOf(tx);
        await withholdPortfolioImage(run, id, { moveCover: true });
        await refreshPortfolioCompleteness(run, i.professional_id);
        return {
          subjectUserId: i.owner,
          before: { moderation_hidden_at: null, file_moderation_status: i.file_status },
          after: {
            moderation_hidden_at: 'set',
            file_moderation_status: i.file_status === 'flagged' ? 'removed' : i.file_status,
          },
          notice: {
            copy: ntf33PortfolioPhotoHidden(i.project_id),
            entity: { type: 'portfolio_project', id: i.project_id },
          },
        };
      }
      case 'board': {
        const b = await one<{ owner: string }>(
          tx,
          sql`SELECT owner_user_id AS owner FROM boards WHERE id = ${id} FOR UPDATE`,
        );
        if (!b) throw new ApiError('NOT_FOUND');
        const ended = (await tx.execute(sql`
          UPDATE board_shares SET revoked_at = now()
           WHERE board_id = ${id} AND revoked_at IS NULL
          RETURNING id`)) as unknown as { id: string }[];
        return {
          subjectUserId: b.owner,
          before: { live_shares: ended.length },
          after: { live_shares: 0 },
          notice: {
            copy: NTF.contentHidden('board', reasonCode, null),
            entity: { type: 'board', id },
          },
        };
      }
      case 'ai_output': {
        const o = await one<{ owner: string; file_id: string | null; file_status: string | null }>(
          tx,
          sql`SELECT r.user_id AS owner, o.file_id, f.moderation_status::text AS file_status
                FROM ai_run_outputs o JOIN ai_runs r ON r.id = o.run_id
                LEFT JOIN files f ON f.id = o.file_id
               WHERE o.id = ${id}
               FOR UPDATE OF o`,
        );
        if (!o) throw new ApiError('NOT_FOUND');
        if (o.file_id) {
          await tx.execute(
            sql`UPDATE files SET moderation_status = 'removed' WHERE id = ${o.file_id}`,
          );
        }
        // G-24 gap: the run's credits go back once no picture from it is left to the member.
        const refund = await refundRunAfterTakedown(tx, id);
        if (refund) {
          await this.events.write(
            tx,
            { system: true, subjectUserId: refund.userId },
            'credits_refunded',
            {
              run_id: refund.runId,
              amount: refund.amount,
            },
          );
        }
        const refunded = refund?.amount ?? 0;
        return {
          subjectUserId: o.owner,
          before: { file_moderation_status: o.file_status },
          after: {
            file_moderation_status: o.file_id ? 'removed' : null,
            ...(refunded ? { credits_refunded: refunded } : {}),
          },
          notice: {
            copy: NTF.contentHidden('Tatva AI design', reasonCode, null),
            entity: { type: 'ai_output', id },
          },
        };
      }
      case 'library_design': {
        // TC-15 (D-EV-01): the library file is removed, so `library_designs_eligible` drops the
        // design everywhere (feeds, detail, boards) at once. Nobody authored it: no notice. The
        // licence and the asset stay for the takedown record (admin/removal-requests).
        const d = await one<{ file_id: string | null; file_status: string | null }>(
          tx,
          sql`SELECT d.file_id, f.moderation_status::text AS file_status
                FROM studio_designs d LEFT JOIN files f ON f.id = d.file_id
               WHERE d.id = ${id} AND d.source_kind = 'licensed'
               FOR UPDATE OF d`,
        );
        if (!d) throw new ApiError('NOT_FOUND');
        if (d.file_status === 'removed') throw new ApiError('INVALID_STATE', { hidden: true });
        if (d.file_id) {
          await tx.execute(
            sql`UPDATE files SET moderation_status = 'removed' WHERE id = ${d.file_id}`,
          );
        }
        return {
          subjectUserId: null,
          before: { file_moderation_status: d.file_status },
          after: { file_moderation_status: d.file_id ? 'removed' : null },
          notice: null,
        };
      }
    }
  }

  /**
   * Lifts a staff hide or the three-reporter hold, and releases the auto-hide on the target's
   * open reports (they stay open for a decision). 409 `INVALID_STATE` when nothing is hidden.
   */
  async restoreTarget(tx: Tx, type: RestoreTarget, id: string): Promise<TargetChange> {
    let change: TargetChange;
    switch (type) {
      case 'message': {
        const m = await one<{ sender_user_id: string | null; moderation_hidden_at: Date | null }>(
          tx,
          sql`SELECT sender_user_id, moderation_hidden_at FROM messages WHERE id = ${id} FOR UPDATE`,
        );
        if (!m) throw new ApiError('NOT_FOUND');
        if (!m.moderation_hidden_at) throw new ApiError('INVALID_STATE', { hidden: false });
        await tx.execute(sql`UPDATE messages SET moderation_hidden_at = NULL WHERE id = ${id}`);
        change = {
          subjectUserId: m.sender_user_id,
          before: { moderation_hidden_at: iso(m.moderation_hidden_at) },
          after: { moderation_hidden_at: null, status: 'visible' },
          notice: null,
        };
        break;
      }
      case 'portfolio_project': {
        const p = await one<{
          status: string;
          moderation_hidden_at: Date | null;
          professional_id: string;
          owner: string;
        }>(
          tx,
          sql`SELECT pp.status::text AS status, pp.moderation_hidden_at, pp.professional_id,
                     pr.user_id AS owner
                FROM portfolio_projects pp JOIN professionals pr ON pr.id = pp.professional_id
               WHERE pp.id = ${id} AND pp.deleted_at IS NULL
               FOR UPDATE OF pp`,
        );
        if (!p) throw new ApiError('NOT_FOUND');
        if (!p.moderation_hidden_at && p.status !== 'held_for_review') {
          throw new ApiError('INVALID_STATE', { hidden: false });
        }
        await this.clearAutoHide(tx, 'portfolio_project', id);
        const status = await reopenPortfolioProject(runnerOf(tx), id, { force: true });
        await refreshPortfolioCompleteness(runnerOf(tx), p.professional_id);
        change = {
          subjectUserId: p.owner,
          before: { status: p.status, moderation_hidden_at: iso(p.moderation_hidden_at) },
          after: { status, moderation_hidden_at: null },
          notice: null,
        };
        break;
      }
      case 'portfolio_image': {
        const i = await one<{
          project_id: string;
          file_id: string;
          moderation_hidden_at: Date | null;
          file_status: string;
          professional_id: string;
          owner: string;
        }>(
          tx,
          sql`SELECT pp.id AS project_id, pi.file_id, pi.moderation_hidden_at,
                     f.moderation_status::text AS file_status, pp.professional_id, pr.user_id AS owner
                FROM portfolio_images pi
                JOIN portfolio_projects pp ON pp.id = pi.project_id
                JOIN professionals pr ON pr.id = pp.professional_id
                JOIN files f ON f.id = pi.file_id
               WHERE pi.id = ${id} AND pp.deleted_at IS NULL
               FOR UPDATE OF pp`,
        );
        if (!i) throw new ApiError('NOT_FOUND');
        const autoHeld = i.file_status === 'flagged';
        if (!i.moderation_hidden_at && !autoHeld) {
          throw new ApiError('INVALID_STATE', { hidden: false });
        }
        await tx.execute(sql`
          UPDATE portfolio_images SET moderation_hidden_at = NULL WHERE id = ${id}`);
        // Restoring an automatically flagged photo approves it (REQ-SAFE-007 acceptance).
        const fileStatus = ['flagged', 'removed'].includes(i.file_status)
          ? 'approved'
          : i.file_status;
        if (fileStatus !== i.file_status) {
          await tx.execute(sql`
            UPDATE files SET moderation_status = ${fileStatus}::moderation_status
             WHERE id = ${i.file_id}`);
        }
        await this.clearAutoHide(tx, 'portfolio_image', id);
        await reopenPortfolioProject(runnerOf(tx), i.project_id, { force: false });
        await refreshPortfolioCompleteness(runnerOf(tx), i.professional_id);
        change = {
          subjectUserId: i.owner,
          before: {
            moderation_hidden_at: iso(i.moderation_hidden_at),
            file_moderation_status: i.file_status,
          },
          after: {
            moderation_hidden_at: null,
            file_moderation_status: fileStatus,
            status: 'visible',
          },
          notice: null,
        };
        break;
      }
    }
    if (type === 'message') await this.clearAutoHide(tx, 'message', id);
    return change;
  }

  /** The three-reporter hold is released: open reports on the target keep their high severity. */
  private async clearAutoHide(tx: Tx, type: RestoreTarget, id: string): Promise<void> {
    await tx.execute(sql`
      UPDATE reports SET auto_hidden_at = NULL
       WHERE target_type = ${type}::report_target AND target_id = ${id}
         AND status IN ('open', 'in_review')`);
  }
}
