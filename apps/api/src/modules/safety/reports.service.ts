import { Inject, Injectable } from '@nestjs/common';
import type { CreateReport, ReportCreated } from '@tatva/contracts';
import {
  autoHideOutcome,
  distinctReporters,
  holdReason,
  initialSeverity,
  ntf15DedupeKey,
  ntf15PortfolioProjectAutoHidden,
  ntf33DedupeKey,
  ntf33MessageUnderReview,
  ntf33PhotoUnderReview,
  reportNoteProblem,
  canReportBoard,
  type ReportReason,
  type ReportTarget,
} from '@tatva/core';
import {
  imagePublicSql,
  projectPublicSql,
  refreshPortfolioCompleteness,
  withholdPortfolioImage,
  type DbHandle,
} from '@tatva/db';
import { sql } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ServerEventsService } from '../../common/analytics/server-events.service';
import { AuditService } from '../../common/audit/audit.service';
import { runnerOf, type Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { IdempotencyService } from '../../common/idempotency/idempotency.service';
import { DB } from '../../infra/infra.module';
import { NotificationService } from '../notifications/notification.service';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { otherParticipant, visibleTo } from './visibility';

const DAY_MS = 86_400_000;
const UNIQUE_VIOLATION = '23505';

/** What a report names, resolved: the target row and the member it is about. */
interface Resolved {
  targetType: ReportTarget;
  targetId: string;
  /**
   * The author of the message, the owner of the project or photo, or the person; null for a
   * library design, which has no member author (TC-15, D-EV-01).
   */
  subjectUserId: string | null;
}

/** The report target as `moderation_target` names it (07 §4). */
const MODERATION_TARGET: Record<
  Exclude<ReportTarget, 'user' | 'board' | 'ai_output' | 'library_design' | 'project'>,
  string
> = {
  message: 'message',
  portfolio_project: 'portfolio_project',
  portfolio_image: 'portfolio_image',
  plan_comment: 'plan_comment',
};

function pgCode(err: unknown): string | undefined {
  const e = err as { code?: string; cause?: { code?: string } };
  return e?.code ?? e?.cause?.code;
}

/**
 * P10 reports and the three-reporter hold (08 §2.13; SAFETY-005, 006, 009, 012; P10-PLAN §5 and
 * §6). The reporter is never named to anyone in the member app; the note is redacted in audit and
 * never logged, sent or recorded in analytics. Staff decisions on reports are P14.
 */
@Injectable()
export class ReportsService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly settings: SettingsService,
    private readonly idempotency: IdempotencyService,
    private readonly audit: AuditService,
    private readonly events: ServerEventsService,
    private readonly notifications: NotificationService,
  ) {}

  private limits() {
    return this.settings.get(SETTING.safetyLimits.key, SETTING.safetyLimits.schema);
  }

  // ---------------------------------------------------------------------------------------------
  // POST /reports

  async create(
    actor: UserActor,
    body: CreateReport,
    idempotencyKey: string | undefined,
    now = new Date(),
  ): Promise<{ status: number; body: ReportCreated; replayed: boolean }> {
    const problem = reportNoteProblem(body.reason, body.note);
    if (problem) throw new ApiError('VALIDATION_FAILED', { field: 'note', rule: problem });
    const limits = await this.limits();
    try {
      return await this.db.db.transaction((tx) =>
        this.idempotency.run(
          tx,
          { userId: actor.userId, scope: 'POST /reports', key: idempotencyKey, body },
          async () => {
            const reportId = await this.file(tx, actor, body, limits, now);
            return {
              status: 201,
              resourceType: 'report',
              resourceId: reportId,
              body: { report_id: reportId, status: 'open' as const },
            };
          },
          (_type, reportId) => Promise.resolve({ report_id: reportId, status: 'open' as const }),
        ),
      );
    } catch (err) {
      // Two identical reports racing: the dedupe index refuses the second (SAFETY-005).
      if (pgCode(err) !== UNIQUE_VIOLATION) throw err;
      const existing = await this.openReportOf(this.db.db, actor.userId, body);
      if (!existing) throw err;
      throw new ApiError('REPORT_EXISTS', { report_id: existing });
    }
  }

  private async openReportOf(
    runner: Pick<Tx, 'execute'>,
    me: string,
    body: CreateReport,
  ): Promise<string | null> {
    const targetId =
      body.target_id ??
      (
        (await runner.execute(
          body.conversation_id
            ? otherParticipant(me, body.conversation_id)
            : sql`SELECT user_id FROM professionals WHERE id = ${body.professional_id!}`,
        )) as unknown as { user_id: string }[]
      )[0]?.user_id;
    if (!targetId) return null;
    const [row] = (await runner.execute(sql`
      SELECT id FROM reports
       WHERE reporter_user_id = ${me} AND target_type = ${body.target_type}::report_target
         AND target_id = ${targetId} AND status IN ('open', 'in_review')`)) as unknown as {
      id: string;
    }[];
    return row?.id ?? null;
  }

  /**
   * SAFETY-005 checks, in order: the target is known (404), it is not the caller's own (422,
   * before visibility as for blocks, D-P10-37), the caller can see it (404 with the same body),
   * no open report by the caller on it (409 with its id), the daily limit (429). A block does not
   * prevent a report (SRS rule 9). Then the insert, the hold check, audit and the event.
   */
  private async file(
    tx: Tx,
    actor: UserActor,
    body: CreateReport,
    limits: Awaited<ReturnType<ReportsService['limits']>>,
    now: Date,
  ): Promise<string> {
    const me = actor.userId;
    const target = await this.resolve(tx, me, body);
    const existing = await this.openReportOf(tx, me, { ...body, target_id: target.targetId });
    if (existing) throw new ApiError('REPORT_EXISTS', { report_id: existing });
    await this.checkDailyLimit(tx, me, limits.reports_per_day, now);

    const held = await this.isHeld(tx, target);
    const note = body.note?.trim() || null;
    const [row] = (await tx.execute(sql`
      INSERT INTO reports (reporter_user_id, subject_user_id, target_type, target_id, reason, note,
                           severity, auto_hidden_at)
      VALUES (${me}, ${target.subjectUserId}, ${target.targetType}::report_target, ${target.targetId},
              ${body.reason}::report_reason, ${note},
              ${held ? 'high' : initialSeverity(body.reason)}::report_severity,
              ${held ? sql`now()` : sql`NULL`})
      RETURNING id`)) as unknown as { id: string }[];
    const reportId = row!.id;

    await this.audit.write(tx, {
      actor: { actorType: 'user', actorId: me },
      action: 'report.create',
      entityType: 'report',
      entityId: reportId,
      // The note is a personal field and is redacted (SAFETY-012); its presence is kept.
      after: {
        target_type: target.targetType,
        target_id: target.targetId,
        reason: body.reason,
        note,
      },
    });
    await this.events.write(tx, { userId: me, role: actor.activeRole ?? null }, 'report_created', {
      report_id: reportId,
      target_type: target.targetType,
      reason: body.reason,
      has_note: note !== null,
      source_screen_id: body.source_screen_id ?? null,
    });
    await this.autoHide(tx, target, reportId, limits.auto_hide_distinct_reporters, held);
    return reportId;
  }

  /** L-24: reports filed in the last 24 hours, counted from the table (D-P10-05). */
  private async checkDailyLimit(tx: Tx, me: string, limit: number, now: Date) {
    const [row] = (await tx.execute(sql`
      SELECT count(*)::int AS n, min(created_at) AS oldest FROM reports
       WHERE reporter_user_id = ${me} AND created_at > now() - interval '24 hours'`)) as unknown as {
      n: number;
      oldest: string | null;
    }[];
    if (Number(row?.n ?? 0) < limit) return;
    const until = new Date(row!.oldest!).getTime() + DAY_MS;
    const retryAfterS = Math.max(1, Math.ceil((until - now.getTime()) / 1000));
    throw new ApiError('RATE_LIMITED', { retry_after_s: retryAfterS, limit }, undefined, {
      'Retry-After': String(retryAfterS),
    });
  }

  /**
   * The target and its subject, or 404 / 422 (D-P10-28, SRS rule 15). Content stays reportable
   * while held by reports, by those who could see it before (an automated hold on it exists).
   */
  private async resolve(tx: Tx, me: string, body: CreateReport): Promise<Resolved> {
    const one = async <T>(query: ReturnType<typeof sql>) =>
      ((await tx.execute(query)) as unknown as T[])[0];
    const heldByReports = (type: string, id: string) => sql`EXISTS (
      SELECT 1 FROM moderation_actions ma
       WHERE ma.target_type = ${type}::moderation_target AND ma.target_id = ${id}
         AND ma.source = 'automated' AND ma.action = 'hold' AND ma.report_id IS NOT NULL)`;

    switch (body.target_type) {
      case 'message': {
        // A message in a conversation the caller is part of, sent by a member (not a system line).
        const m = await one<{ sender_user_id: string | null; mine: boolean }>(sql`
          SELECT m.sender_user_id,
                 (c.homeowner_user_id = ${me} OR pr.user_id = ${me}) AS mine
            FROM messages m
            JOIN conversations c ON c.id = m.conversation_id
            JOIN professionals pr ON pr.id = c.professional_id
           WHERE m.id = ${body.target_id!}`);
        if (!m || !m.mine || m.sender_user_id === null) throw new ApiError('NOT_FOUND');
        if (m.sender_user_id === me) throw new ApiError('SELF_TARGET');
        return {
          targetType: 'message',
          targetId: body.target_id!,
          subjectUserId: m.sender_user_id,
        };
      }
      case 'portfolio_project': {
        const p = await one<{ owner: string; visible: boolean }>(sql`
          SELECT pr.user_id AS owner,
                 (${sql.raw(projectPublicSql('pp', 'pr', 'u'))}
                  OR ${heldByReports('portfolio_project', body.target_id!)}) AS visible
            FROM portfolio_projects pp
            JOIN professionals pr ON pr.id = pp.professional_id
            JOIN users u ON u.id = pr.user_id
           WHERE pp.id = ${body.target_id!} AND pp.deleted_at IS NULL`);
        if (!p) throw new ApiError('NOT_FOUND');
        if (p.owner === me) throw new ApiError('SELF_TARGET');
        if (!p.visible) throw new ApiError('NOT_FOUND');
        return {
          targetType: 'portfolio_project',
          targetId: body.target_id!,
          subjectUserId: p.owner,
        };
      }
      case 'portfolio_image': {
        const i = await one<{ owner: string; visible: boolean }>(sql`
          SELECT pr.user_id AS owner,
                 (${sql.raw(imagePublicSql('pi', 'f', 'pp', 'pr', 'u'))}
                  OR ${heldByReports('portfolio_image', body.target_id!)}) AS visible
            FROM portfolio_images pi
            JOIN files f ON f.id = pi.file_id
            JOIN portfolio_projects pp ON pp.id = pi.project_id
            JOIN professionals pr ON pr.id = pp.professional_id
            JOIN users u ON u.id = pr.user_id
           WHERE pi.id = ${body.target_id!} AND pp.deleted_at IS NULL`);
        if (!i) throw new ApiError('NOT_FOUND');
        if (i.owner === me) throw new ApiError('SELF_TARGET');
        if (!i.visible) throw new ApiError('NOT_FOUND');
        return { targetType: 'portfolio_image', targetId: body.target_id!, subjectUserId: i.owner };
      }
      case 'board': {
        // MB-6 (prompt 07 section 5.6): a board shared into a live conversation share whose
        // conversation the caller belongs to. Anything else is 404 (the board is not theirs to
        // see); the owner gets SELF_TARGET (canReportBoard in @tatva/core).
        const b = await one<{ owner: string; deleted: boolean; shared_with_me: boolean }>(sql`
          SELECT bd.owner_user_id AS owner, bd.deleted_at IS NOT NULL AS deleted,
                 EXISTS (SELECT 1 FROM board_shares bs
                           JOIN conversations c ON c.id = bs.conversation_id
                           JOIN professionals pr ON pr.id = c.professional_id
                          WHERE bs.board_id = bd.id AND bs.kind = 'conversation'
                            AND bs.revoked_at IS NULL
                            AND (c.homeowner_user_id = ${me} OR pr.user_id = ${me})) AS shared_with_me
            FROM boards bd WHERE bd.id = ${body.target_id!}`);
        if (!b) throw new ApiError('NOT_FOUND');
        const verdict = canReportBoard({
          viewerUserId: me,
          ownerUserId: b.owner,
          boardDeleted: b.deleted,
          liveShares: b.shared_with_me ? [{ conversationId: 'shared', memberUserIds: [me] }] : [],
        });
        if (verdict === 'self') throw new ApiError('SELF_TARGET');
        if (verdict === 'not_visible') throw new ApiError('NOT_FOUND');
        return { targetType: 'board', targetId: body.target_id!, subjectUserId: b.owner };
      }
      case 'ai_output': {
        // MB-8 (prompt 09 section 8.4): the owner reports their own AI output (A-22 target "AI
        // output"). The conversation recipient path arrives with sharing in MB-9. Anything else 404.
        const o = await one<{ owner: string }>(sql`
          SELECT r.user_id AS owner
            FROM ai_run_outputs o JOIN ai_runs r ON r.id = o.run_id
           WHERE o.id = ${body.target_id!} AND r.deleted_at IS NULL`);
        if (!o || o.owner !== me) throw new ApiError('NOT_FOUND');
        return { targetType: 'ai_output', targetId: body.target_id!, subjectUserId: o.owner };
      }
      case 'library_design': {
        // TC-15 (D-EV-01): a library design a member may see, by the one rule every library read
        // uses (`library_designs_eligible`, D-TC-47). Nobody authors it, so there is no subject and
        // no SELF_TARGET; anything else is 404.
        const d = await one<{ design_id: string }>(sql`
          SELECT design_id FROM library_designs_eligible WHERE design_id = ${body.target_id!}`);
        if (!d) throw new ApiError('NOT_FOUND');
        return { targetType: 'library_design', targetId: body.target_id!, subjectUserId: null };
      }
      case 'plan_comment': {
        // BF-140 / DS-060 item 10: a comment on a plan the reporter can read (the owner, or an active
        // editor or commenter; viewers and link holders cannot read comments). Removed comments and
        // anything else are 404; the author gets SELF_TARGET.
        const c = await one<{ author: string | null; readable: boolean; removed: boolean }>(sql`
          SELECT c.author_user_id AS author, c.deleted_at IS NOT NULL AS removed,
                 (p.owner_user_id = ${me} OR EXISTS (
                    SELECT 1 FROM plan_members m
                     WHERE m.plan_id = p.id AND m.user_id = ${me} AND m.status = 'active'
                       AND m.role IN ('editor', 'commenter'))
                  -- W0.03: a commenting member of the plan's home project reads comments too.
                  OR EXISTS (
                    SELECT 1 FROM project_members pm
                      JOIN home_projects hp ON hp.id = pm.project_id AND hp.deleted_at IS NULL
                     WHERE pm.project_id = p.project_id AND pm.user_id = ${me} AND pm.status = 'active'
                       AND pm.role IN ('editor', 'commenter', 'professional'))) AS readable
            FROM plan_comments c
            JOIN plan_threads t ON t.id = c.thread_id
            JOIN home_plans p ON p.id = t.plan_id AND p.deleted_at IS NULL
           WHERE c.id = ${body.target_id!}`);
        if (!c || !c.readable || c.removed || c.author === null) throw new ApiError('NOT_FOUND');
        if (c.author === me) throw new ApiError('SELF_TARGET');
        return { targetType: 'plan_comment', targetId: body.target_id!, subjectUserId: c.author };
      }
      case 'project': {
        // Scenario 2 W4.01 (33/04 PR-3): one of the job's two people reports it; the other person is
        // the subject. Anyone else, or a job with an erased other side, is 404 (no leak, D-PR-17).
        const j = await one<{ homeowner: string; pro: string }>(sql`
          SELECT j.homeowner_user_id AS homeowner, pr.user_id AS pro
            FROM projects j JOIN professionals pr ON pr.id = j.professional_id
           WHERE j.id = ${body.target_id!}`);
        if (!j || (j.homeowner !== me && j.pro !== me)) throw new ApiError('NOT_FOUND');
        return {
          targetType: 'project',
          targetId: body.target_id!,
          subjectUserId: j.homeowner === me ? j.pro : j.homeowner,
        };
      }
      case 'user': {
        const u = await one<{ user_id: string }>(
          body.professional_id
            ? sql`SELECT user_id FROM professionals
                   WHERE id = ${body.professional_id} AND deleted_at IS NULL`
            : body.conversation_id
              ? otherParticipant(me, body.conversation_id)
              : sql`SELECT id AS user_id FROM users WHERE id = ${body.target_id!}`,
        );
        if (!u) throw new ApiError('NOT_FOUND');
        if (u.user_id === me) throw new ApiError('SELF_TARGET');
        const v = await one<{ ok: boolean }>(
          sql`SELECT ${visibleTo(me, sql`${u.user_id}::uuid`)} AS ok`,
        );
        if (!v?.ok) throw new ApiError('NOT_FOUND');
        return { targetType: 'user', targetId: u.user_id, subjectUserId: u.user_id };
      }
    }
  }

  /** Whether the content is already held (a person is never held). */
  private async isHeld(tx: Tx, t: Resolved): Promise<boolean> {
    const query =
      t.targetType === 'message'
        ? sql`SELECT moderation_hidden_at IS NOT NULL AS held FROM messages WHERE id = ${t.targetId}`
        : t.targetType === 'portfolio_project'
          ? sql`SELECT status = 'held_for_review' AS held FROM portfolio_projects WHERE id = ${t.targetId}`
          : t.targetType === 'portfolio_image'
            ? sql`SELECT (f.moderation_status = 'flagged' OR pi.moderation_hidden_at IS NOT NULL) AS held
                    FROM portfolio_images pi JOIN files f ON f.id = pi.file_id WHERE pi.id = ${t.targetId}`
            : t.targetType === 'plan_comment'
              ? sql`SELECT hidden_at IS NOT NULL AS held FROM plan_comments WHERE id = ${t.targetId}`
              : null;
    if (!query) return false;
    const [row] = (await tx.execute(query)) as unknown as { held: boolean }[];
    return row?.held === true;
  }

  /**
   * SAFETY-006, SRS rule 20, D-P10-09 to D-P10-11: at the threshold of distinct open reporters,
   * hold the content once (a message hidden, a published project held for review, a photo held
   * through the J-12 held state), raise every open report on it to high, record an automated hold
   * and tell the author without naming anyone or counting. A person only gets the severity raise.
   */
  private async autoHide(
    tx: Tx,
    t: Resolved,
    reportId: string,
    threshold: number,
    alreadyHeld: boolean,
  ) {
    // One hold per target at a time: lock the row the hold changes before counting.
    if (t.targetType === 'message') {
      await tx.execute(sql`SELECT id FROM messages WHERE id = ${t.targetId} FOR UPDATE`);
    } else if (t.targetType === 'portfolio_project') {
      await tx.execute(sql`SELECT id FROM portfolio_projects WHERE id = ${t.targetId} FOR UPDATE`);
    } else if (t.targetType === 'plan_comment') {
      await tx.execute(sql`SELECT id FROM plan_comments WHERE id = ${t.targetId} FOR UPDATE`);
    } else if (t.targetType === 'portfolio_image') {
      await tx.execute(sql`
        SELECT pp.id FROM portfolio_projects pp
         WHERE pp.id = (SELECT project_id FROM portfolio_images WHERE id = ${t.targetId}) FOR UPDATE OF pp`);
    }
    const open = (await tx.execute(sql`
      SELECT reporter_user_id, reason FROM reports
       WHERE target_type = ${t.targetType}::report_target AND target_id = ${t.targetId}
         AND status IN ('open', 'in_review')
       ORDER BY created_at, id`)) as unknown as {
      reporter_user_id: string;
      reason: ReportReason;
    }[];
    const distinct = distinctReporters(open.map((r) => r.reporter_user_id));
    const outcome = autoHideOutcome(t.targetType, distinct, threshold, alreadyHeld);
    if (outcome === 'none') return;

    await tx.execute(sql`
      UPDATE reports SET severity = 'high'${outcome === 'hold' ? sql`, auto_hidden_at = coalesce(auto_hidden_at, now())` : sql``}
       WHERE target_type = ${t.targetType}::report_target AND target_id = ${t.targetId}
         AND status IN ('open', 'in_review')`);
    // A person, a board and a library design are never held (raise_only); the guard keeps the
    // type narrow.
    if (
      outcome !== 'hold' ||
      t.targetType === 'user' ||
      t.targetType === 'board' ||
      t.targetType === 'ai_output' ||
      t.targetType === 'library_design' ||
      t.targetType === 'project' ||
      t.subjectUserId === null
    )
      return;
    const subjectUserId = t.subjectUserId;

    const [action] = (await tx.execute(sql`
      INSERT INTO moderation_actions (report_id, source, subject_user_id, target_type, target_id,
                                      action, reason_code)
      VALUES (${reportId}, 'automated', ${subjectUserId},
              ${MODERATION_TARGET[t.targetType]}::moderation_target, ${t.targetId}, 'hold',
              ${holdReason(open.map((r) => r.reason))}::moderation_reason_code)
      RETURNING id`)) as unknown as { id: string }[];
    const actionId = action!.id;

    let before: Record<string, unknown> | null = null;
    if (t.targetType === 'plan_comment') {
      // BF-140 / DS-060: a held comment reads "Hidden after reports" to everyone but its author.
      // The author is not sent a notice in this prompt (staff decisions are DS-066).
      await tx.execute(sql`UPDATE plan_comments SET hidden_at = now() WHERE id = ${t.targetId}`);
    } else if (t.targetType === 'message') {
      const [m] = (await tx.execute(sql`
        UPDATE messages SET moderation_hidden_at = now() WHERE id = ${t.targetId}
        RETURNING conversation_id`)) as unknown as { conversation_id: string }[];
      await this.notifications.emit(tx, {
        userId: subjectUserId,
        copy: ntf33MessageUnderReview(m!.conversation_id),
        entity: { type: 'conversation', id: m!.conversation_id },
        dedupeKey: ntf33DedupeKey(actionId),
      });
    } else if (t.targetType === 'portfolio_project') {
      const [p] = (await tx.execute(sql`
        SELECT status, title FROM portfolio_projects WHERE id = ${t.targetId}`)) as unknown as {
        status: string;
        title: string;
      }[];
      before = { status: p!.status };
      // Only a public project is held; a draft or hidden one keeps its state (D-P10-10).
      if (p!.status === 'published') {
        await tx.execute(sql`
          UPDATE portfolio_projects SET status = 'held_for_review' WHERE id = ${t.targetId}`);
        await this.notifications.emit(tx, {
          userId: subjectUserId,
          copy: ntf15PortfolioProjectAutoHidden(p!.title, t.targetId),
          entity: { type: 'portfolio_project', id: t.targetId },
          dedupeKey: ntf15DedupeKey(actionId),
          // The project title is the one name NTF-15 may carry (the sheet draws it, C-3).
          push: { code: 'NTF-15', projectTitle: p!.title },
        });
      }
    } else {
      const [img] = (await tx.execute(sql`
        SELECT pi.file_id, f.moderation_status FROM portfolio_images pi
          JOIN files f ON f.id = pi.file_id WHERE pi.id = ${t.targetId}`)) as unknown as {
        file_id: string;
        moderation_status: string;
      }[];
      before = { moderation_status: img!.moderation_status };
      await tx.execute(
        sql`UPDATE files SET moderation_status = 'flagged' WHERE id = ${img!.file_id}`,
      );
      const run = runnerOf(tx);
      const withheld = await withholdPortfolioImage(run, t.targetId, { moveCover: true });
      if (withheld) {
        await refreshPortfolioCompleteness(run, withheld.professionalId);
        await this.notifications.emit(tx, {
          userId: subjectUserId,
          copy: ntf33PhotoUnderReview(withheld.projectTitle, withheld.projectId),
          entity: { type: 'portfolio_project', id: withheld.projectId },
          dedupeKey: ntf33DedupeKey(actionId),
        });
      }
    }
    await this.audit.write(tx, {
      actor: { actorType: 'system' },
      action: 'moderation.auto_hide',
      entityType: t.targetType,
      entityId: t.targetId,
      before,
      after: { moderation_action_id: actionId, distinct_reporters: distinct },
    });
  }

  // ---------------------------------------------------------------------------------------------
  // Copyright repeat rule (SAFETY-011, D-P10-29): read by P14's publishing service

  /**
   * Staff copyright hides of a professional's content, each with whether it was later restored.
   * Feed to `copyrightPublishingSuspended` from `@tatva/core`. Pass the decision's transaction so
   * a hide written in it counts (SAFETY-011 step 1: "in the decision transaction").
   */
  async copyrightHides(subjectUserId: string, tx?: Tx): Promise<{ restored: boolean }[]> {
    const query = sql`
      SELECT EXISTS (SELECT 1 FROM moderation_actions r
                      WHERE r.target_type = h.target_type AND r.target_id = h.target_id
                        AND r.action = 'restore' AND r.created_at > h.created_at) AS restored
        FROM moderation_actions h
       WHERE h.subject_user_id = ${subjectUserId} AND h.source = 'staff' AND h.action = 'hide'
         AND h.reason_code = 'copyright'
       ORDER BY h.created_at`;
    return (await (tx ?? this.db.db).execute(query)) as unknown as { restored: boolean }[];
  }
}
