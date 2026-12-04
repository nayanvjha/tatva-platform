import { Inject, Injectable } from '@nestjs/common';
import type {
  PublishingAction,
  PublishingResult,
  ReinstateResult,
  ReinstateUser,
  RevokeSessionsResult,
  SuspendResult,
  SuspendUser,
} from '@tatva/contracts';
import { copyrightPublishingSuspended, mayReinstate, wholeDays } from '@tatva/core';
import {
  type DbHandle,
  LIBRARY_HOLDER_USER_ID,
  professionalPublicSql,
  projectPublicSql,
} from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { StaffActor } from '../../common/access/current-user.decorator';
import { ServerEventsService } from '../../common/analytics/server-events.service';
import { AuditService } from '../../common/audit/audit.service';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { SessionService } from '../auth/session.service';
import { NTF } from '../notifications/catalogue';
import { NotificationService } from '../notifications/notification.service';
import { ReportsService } from '../safety/reports.service';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';

interface Subject {
  id: string;
  status: 'pending_consent' | 'active' | 'suspended' | 'deletion_pending' | 'deleted';
  suspended_at: Date | null;
  is_self: boolean;
  is_professional: boolean;
}

interface ProfessionalSubject {
  id: string;
  user_id: string;
  publishing_suspended_at: Date | null;
  is_self: boolean;
}

const one = async <T>(tx: Tx, query: ReturnType<typeof sql>): Promise<T | undefined> =>
  ((await tx.execute(query)) as unknown as T[])[0];

/**
 * ADM-25 account actions (08 §4.5.5 to §4.5.7, §4.6.8; ADMIN-011, ADMIN-012, SAFETY-011). Each
 * runs in one transaction with its moderation action, audit row (ids and codes only), member
 * notice and staff event, so a refusal or a failure leaves nothing behind. Staff writes use state
 * checks rather than the idempotency store (08 B-03, D-P14-26): a repeat answers 409.
 */
@Injectable()
export class AccountActionsService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly audit: AuditService,
    private readonly events: ServerEventsService,
    private readonly sessions: SessionService,
    private readonly notifications: NotificationService,
    private readonly reports: ReportsService,
    private readonly settings: SettingsService,
  ) {}

  /**
   * The member row, locked for this transaction. `pending_consent` rows are not accounts
   * (MVP-D-050) and answer the same 404 as an unknown id. `is_self` compares the staff email with
   * the member's email: staff and members are separate tables with no link (D-P14-20). Only a
   * verified member email counts (D-S2-4511): since W4.05 a member can type any address, and an
   * unverified staff address must not shield an account from that staff member.
   */
  private async subject(tx: Tx, staff: StaffActor, userId: string): Promise<Subject> {
    // The content library holder (D-TC-52) is not a member account: no staff action reaches it.
    if (userId === LIBRARY_HOLDER_USER_ID) throw new ApiError('NOT_FOUND');
    const row = await one<Subject>(
      tx,
      sql`
        SELECT u.id, u.status::text AS status, u.suspended_at,
               (u.email_verified_at IS NOT NULL AND lower(u.email) = lower(s.email::text)) AS is_self,
               EXISTS (SELECT 1 FROM professionals p
                        WHERE p.user_id = u.id AND p.deleted_at IS NULL) AS is_professional
          FROM users u, staff s
         WHERE u.id = ${userId} AND s.id = ${staff.staffId}
         FOR UPDATE OF u`,
    );
    if (!row || row.status === 'pending_consent') throw new ApiError('NOT_FOUND');
    if (row.is_self) throw new ApiError('SELF_ACTION_NOT_ALLOWED');
    return row;
  }

  // -------------------------------------------------------------------------------------------
  // Suspend and reinstate (08 §4.5.5, §4.5.6; D-P14-19, D-P14-21)

  async suspend(
    staff: StaffActor,
    userId: string,
    body: SuspendUser,
    reason: string,
  ): Promise<SuspendResult> {
    return this.db.db.transaction(
      async (tx) => (await this.suspendWithin(tx, staff, userId, body, reason, null)).result,
    );
  }

  /**
   * The suspension effects inside the caller's transaction, so a report decision (08 §4.6.4)
   * writes exactly what the account action writes, plus the report id on the moderation action
   * and `is_from_report` on the event. Returns the moderation action id with the result.
   */
  async suspendWithin(
    tx: Tx,
    staff: StaffActor,
    userId: string,
    body: SuspendUser,
    reason: string,
    reportId: string | null,
  ): Promise<{ result: SuspendResult; actionId: string }> {
    const user = await this.subject(tx, staff, userId);
    if (user.status !== 'active') {
      throw new ApiError('INVALID_STATE', { status: user.status });
    }
    // Counted before the change: what the member loses is what was public a moment ago.
    const radius = (await one<{
      conversations: number;
      projects: number;
      profile: boolean;
    }>(
      tx,
      sql`
        SELECT (SELECT count(*)::int FROM conversations c
                  LEFT JOIN professionals p ON p.id = c.professional_id
                 WHERE c.status IN ('new', 'active')
                   AND (c.homeowner_user_id = ${userId} OR p.user_id = ${userId})) AS conversations,
               (SELECT count(*)::int FROM portfolio_projects pp
                  JOIN professionals pr ON pr.id = pp.professional_id
                  JOIN users u ON u.id = pr.user_id
                 WHERE pr.user_id = ${userId}
                   AND ${sql.raw(projectPublicSql('pp', 'pr', 'u'))}) AS projects,
               EXISTS (SELECT 1 FROM professionals pr JOIN users u ON u.id = pr.user_id
                        WHERE pr.user_id = ${userId}
                          AND ${sql.raw(professionalPublicSql('pr', 'u'))}) AS profile`,
    ))!;

    const [after] = (await tx.execute(sql`
      UPDATE users SET status = 'suspended', suspended_at = now(),
                       suspension_reason_code = ${body.reason_code}
       WHERE id = ${userId}
       RETURNING suspended_at`)) as unknown as { suspended_at: Date }[];
    const suspendedAt = new Date(after!.suspended_at);
    // Every session ends and the devices go with them (D-P14-21); never restored by reinstate.
    const sessionsRevoked = await this.sessions.revokeAll(userId, 'suspended', tx);
    // The suspension code goes on the action as it is: the enum holds the subset (D-P14-18 dropped).
    const action = await this.moderationAction(tx, staff, {
      subjectUserId: userId,
      targetType: 'user',
      targetId: userId,
      action: 'suspend',
      reasonCode: body.reason_code,
      note: body.note,
      reportId,
    });
    const blastRadius = {
      sessions_revoked: sessionsRevoked,
      open_conversations: radius.conversations,
      published_projects_hidden: radius.projects,
      public_profile_hidden: radius.profile,
    };
    await this.audit.write(tx, {
      actor: { actorType: 'staff', actorId: staff.staffId, reason },
      action: 'user.suspend',
      entityType: 'user',
      entityId: userId,
      before: { status: 'active', suspended_at: null, suspension_reason_code: null },
      after: {
        status: 'suspended',
        suspended_at: suspendedAt.toISOString(),
        suspension_reason_code: body.reason_code,
        moderation_action_id: action,
        blast_radius: blastRadius,
      },
    });
    await this.notifications.emit(tx, {
      userId,
      copy: NTF.suspended(body.reason_code),
      entity: { type: 'user', id: userId },
      dedupeKey: `ntf35:${action}`,
    });
    await this.events.write(tx, { staffId: staff.staffId }, 'user_suspended', {
      subject_user_id: userId,
      reason_code: body.reason_code,
      is_from_report: reportId !== null,
      is_professional: user.is_professional,
    });
    return {
      actionId: action,
      result: {
        user_id: userId,
        status: 'suspended' as const,
        suspended_at: suspendedAt.toISOString(),
        blast_radius: blastRadius,
      },
    };
  }

  async reinstate(
    staff: StaffActor,
    userId: string,
    body: ReinstateUser,
    reason: string,
  ): Promise<ReinstateResult> {
    return this.db.db.transaction(async (tx) => {
      const user = await this.subject(tx, staff, userId);
      if (user.status !== 'suspended') {
        throw new ApiError('INVALID_STATE', { status: user.status });
      }
      // 12 §2.4: never the staff member whose suspension stands (the latest suspend action).
      const latest = await one<{ staff_id: string | null }>(
        tx,
        sql`
          SELECT staff_id FROM moderation_actions
           WHERE subject_user_id = ${userId} AND target_type = 'user' AND action = 'suspend'
           ORDER BY created_at DESC LIMIT 1`,
      );
      if (!mayReinstate(staff.staffId, latest?.staff_id ?? null)) {
        throw new ApiError('SELF_ACTION_NOT_ALLOWED');
      }
      const before = await one<{ suspension_reason_code: string | null }>(
        tx,
        sql`SELECT suspension_reason_code FROM users WHERE id = ${userId}`,
      );
      // Only the status reverses; sessions stay revoked, so the member signs in again.
      await tx.execute(sql`
        UPDATE users SET status = 'active', suspended_at = NULL, suspension_reason_code = NULL
         WHERE id = ${userId}`);
      const action = await this.moderationAction(tx, staff, {
        subjectUserId: userId,
        targetType: 'user',
        targetId: userId,
        action: 'reinstate',
        reasonCode: 'other',
        note: body.note,
      });
      const visible = await one<{ visible: boolean }>(
        tx,
        sql`
          SELECT EXISTS (SELECT 1 FROM professionals pr JOIN users u ON u.id = pr.user_id
                          WHERE pr.user_id = ${userId}
                            AND ${sql.raw(professionalPublicSql('pr', 'u'))}) AS visible`,
      );
      const now = new Date();
      const suspendedAt = user.suspended_at ? new Date(user.suspended_at) : now;
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'user.reinstate',
        entityType: 'user',
        entityId: userId,
        before: {
          status: 'suspended',
          suspended_at: suspendedAt.toISOString(),
          suspension_reason_code: before?.suspension_reason_code ?? null,
        },
        after: {
          status: 'active',
          suspended_at: null,
          suspension_reason_code: null,
          moderation_action_id: action,
        },
      });
      await this.notifications.emit(tx, {
        userId,
        copy: NTF.reinstated(now),
        entity: { type: 'user', id: userId },
        dedupeKey: `ntf36:${action}`,
      });
      await this.events.write(tx, { staffId: staff.staffId }, 'user_reinstated', {
        subject_user_id: userId,
        days_suspended: wholeDays(suspendedAt, now),
      });
      return { user_id: userId, status: 'active' as const, visible_again: visible!.visible };
    });
  }

  // -------------------------------------------------------------------------------------------
  // Force sign-out (08 §4.5.7, ADMIN-012; D-P14-12)

  async revokeSessions(
    staff: StaffActor,
    userId: string,
    reason: string,
  ): Promise<RevokeSessionsResult> {
    return this.db.db.transaction(async (tx) => {
      await this.subject(tx, staff, userId);
      const live = await one<{ n: number }>(
        tx,
        sql`
          SELECT count(*)::int AS n FROM sessions
           WHERE user_id = ${userId} AND revoked_at IS NULL AND expires_at > now()`,
      );
      if (live!.n === 0) throw new ApiError('INVALID_STATE', { active_sessions: 0 });
      const revoked = await this.sessions.revokeAll(userId, 'admin', tx);
      const now = new Date();
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'user.sessions_revoke',
        entityType: 'user',
        entityId: userId,
        after: { sessions_revoked: revoked },
      });
      // NTF-53, in-app only: the devices went with the sessions (D-P14-12).
      await this.notifications.emit(tx, {
        userId,
        copy: NTF.signedOutEverywhere(now),
        entity: { type: 'user', id: userId },
        dedupeKey: `ntf53:${userId}:${now.toISOString()}`,
      });
      return { user_id: userId, sessions_revoked: revoked };
    });
  }

  // -------------------------------------------------------------------------------------------
  // Publishing (08 §4.6.8, SAFETY-011, MVP-D-079)

  async publishing(
    staff: StaffActor,
    professionalId: string,
    body: PublishingAction,
    reason: string,
  ): Promise<PublishingResult> {
    return this.db.db.transaction(async (tx) => {
      const pro = await one<ProfessionalSubject>(
        tx,
        sql`
          SELECT pr.id, pr.user_id, pr.publishing_suspended_at,
                 (u.email_verified_at IS NOT NULL AND lower(u.email) = lower(s.email::text)) AS is_self
            FROM professionals pr JOIN users u ON u.id = pr.user_id, staff s
           WHERE pr.id = ${professionalId} AND pr.deleted_at IS NULL AND s.id = ${staff.staffId}
           FOR UPDATE OF pr`,
      );
      if (!pro) throw new ApiError('NOT_FOUND');
      if (pro.is_self) throw new ApiError('SELF_ACTION_NOT_ALLOWED');
      const strikes = await this.strikes(tx, pro.user_id);

      if (body.action === 'suspend') {
        if (pro.publishing_suspended_at) {
          throw new ApiError('INVALID_STATE', { publishing: 'suspended' });
        }
        // 08 §4.6.8: a manual suspension needs at least one upheld copyright hide.
        if (strikes === 0) throw new ApiError('INVALID_STATE', { copyright_strikes: 0 });
        const at = await this.suspendPublishing(tx, staff.staffId, pro, {
          note: body.note,
          reason,
          noticeReason: 'copyright',
        });
        return {
          professional_id: pro.id,
          publishing_suspended_at: at.toISOString(),
          copyright_strikes: strikes,
        };
      }

      if (!pro.publishing_suspended_at) {
        throw new ApiError('INVALID_STATE', { publishing: 'active' });
      }
      await tx.execute(sql`
        UPDATE professionals SET publishing_suspended_at = NULL WHERE id = ${pro.id}`);
      const action = await this.moderationAction(tx, staff, {
        subjectUserId: pro.user_id,
        targetType: 'professional',
        targetId: pro.id,
        action: 'reinstate_publishing',
        reasonCode: 'copyright',
        note: body.note,
      });
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.staffId, reason },
        action: 'professional.publishing_reinstate',
        entityType: 'professional',
        entityId: pro.id,
        before: { publishing_suspended_at: new Date(pro.publishing_suspended_at).toISOString() },
        after: { publishing_suspended_at: null, moderation_action_id: action },
      });
      await this.notifications.emit(tx, {
        userId: pro.user_id,
        copy: NTF.publishingRestored(),
        entity: { type: 'professional', id: pro.id },
        dedupeKey: `ntf55:${action}`,
      });
      return { professional_id: pro.id, publishing_suspended_at: null, copyright_strikes: strikes };
    });
  }

  /**
   * The copyright repeat rule (SAFETY-011 steps 1 and 2, D-P10-29), for 7.4's report decision and
   * `moderation/hide` to call inside their own transaction after writing a copyright hide. At the
   * threshold (`limits.safety.copyright_strikes_to_suspend_publishing`) and while publishing is
   * open, it suspends publishing in the name of the deciding staff member. Returns whether it did.
   */
  async applyCopyrightRule(
    tx: Tx,
    staffId: string,
    subjectUserId: string,
    reason: string,
  ): Promise<boolean> {
    const pro = await one<ProfessionalSubject>(
      tx,
      sql`
        SELECT id, user_id, publishing_suspended_at, false AS is_self FROM professionals
         WHERE user_id = ${subjectUserId} AND deleted_at IS NULL
         FOR UPDATE`,
    );
    if (!pro || pro.publishing_suspended_at) return false;
    const hides = await this.reports.copyrightHides(subjectUserId, tx);
    const limits = await this.settings.get(SETTING.safetyLimits.key, SETTING.safetyLimits.schema);
    if (!copyrightPublishingSuspended(hides, limits.copyright_strikes_to_suspend_publishing)) {
      return false;
    }
    const strikes = hides.filter((h) => !h.restored).length;
    await this.suspendPublishing(tx, staffId, pro, {
      note: `Copyright repeat rule: ${strikes} upheld copyright hides`,
      reason,
      noticeReason: 'copyright_repeat',
    });
    return true;
  }

  /** Upheld copyright hides: those with no later restore (SAFETY-011 step 1). */
  private async strikes(tx: Tx, userId: string): Promise<number> {
    return (await this.reports.copyrightHides(userId, tx)).filter((h) => !h.restored).length;
  }

  /**
   * Sets `publishing_suspended_at`. Published projects stay public (08 §4.6.8, NTF-54): only
   * publishing and adding images are refused, with 403 `PUBLISHING_SUSPENDED` (D-P14-41).
   */
  private async suspendPublishing(
    tx: Tx,
    staffId: string,
    pro: ProfessionalSubject,
    input: { note: string; reason: string; noticeReason: 'copyright' | 'copyright_repeat' },
  ): Promise<Date> {
    const [row] = (await tx.execute(sql`
      UPDATE professionals SET publishing_suspended_at = now() WHERE id = ${pro.id}
      RETURNING publishing_suspended_at`)) as unknown as { publishing_suspended_at: Date }[];
    const at = new Date(row!.publishing_suspended_at);
    const action = await this.moderationAction(
      tx,
      { staffId },
      {
        subjectUserId: pro.user_id,
        targetType: 'professional',
        targetId: pro.id,
        action: 'suspend_publishing',
        reasonCode: 'copyright',
        note: input.note,
      },
    );
    await this.audit.write(tx, {
      actor: { actorType: 'staff', actorId: staffId, reason: input.reason },
      action: 'professional.publishing_suspend',
      entityType: 'professional',
      entityId: pro.id,
      before: { publishing_suspended_at: null },
      after: { publishing_suspended_at: at.toISOString(), moderation_action_id: action },
    });
    await this.notifications.emit(tx, {
      userId: pro.user_id,
      copy: NTF.publishingSuspended(input.noticeReason),
      entity: { type: 'professional', id: pro.id },
      dedupeKey: `ntf54:${action}`,
    });
    return at;
  }

  /** One staff `moderation_actions` row (07 §3.12); the id goes on the audit row and the notice key. */
  async moderationAction(
    tx: Tx,
    staff: { staffId: string },
    input: {
      subjectUserId: string | null;
      targetType: string;
      targetId: string;
      action: string;
      reasonCode: string;
      note: string;
      reportId?: string | null;
    },
  ): Promise<string> {
    const row = await one<{ id: string }>(
      tx,
      sql`
        INSERT INTO moderation_actions
               (report_id, source, staff_id, subject_user_id, target_type, target_id, action,
                reason_code, note)
        VALUES (${input.reportId ?? null}, 'staff', ${staff.staffId}, ${input.subjectUserId},
                ${input.targetType}::moderation_target, ${input.targetId},
                ${input.action}::moderation_action_type,
                ${input.reasonCode}::moderation_reason_code, ${input.note})
        RETURNING id`,
    );
    return row!.id;
  }
}
