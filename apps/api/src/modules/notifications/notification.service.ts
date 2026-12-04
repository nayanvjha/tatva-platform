import { Inject, Injectable, Optional } from '@nestjs/common';
import type { Notification, NotificationList, NotificationsQuery } from '@tatva/contracts';
import { UUID_PATTERN } from '@tatva/contracts';
import {
  isPushCode,
  parseSmsTemplates,
  PUSH_CODES,
  pushCopy,
  pushDecision,
  type PushInput,
} from '@tatva/core';
import {
  type DbHandle,
  pushFacts,
  queueEmailDelivery,
  queueSmsDelivery,
  readyDevices,
  schema,
} from '@tatva/db';
import { and, count, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { ApiError } from '../../common/errors/api-error';
import { runnerOf, type Tx } from '../../common/database/transaction';
import { ENV, type Env } from '../../config/env';
import { DB } from '../../infra/infra.module';
import type { InAppCopy } from './catalogue';

/**
 * Groups a member notice may carry (P11.3-5, NOTIF-008): there is no marketing category, `ops` is
 * staff only and `consultations` and `updates` are cut. Anything else is a defect and throws, which
 * rolls the business change back with it.
 */
export const MEMBER_GROUPS: ReadonlySet<string> = new Set([
  'security',
  'account',
  'messages',
  'verification',
  'safety',
]);

export interface EmitInput {
  userId: string;
  copy: InAppCopy;
  entity?: { type: string; id: string };
  /** 11 §3.2 dedupe key, e.g. `ntf37:{request_id}`; a repeat emit is a no-op. */
  dedupeKey: string;
  actorUserId?: string;
  /**
   * The names a push may carry (D-P11-03) for the codes whose push copy has blanks (NTF-15, 16, 17,
   * 18). Fixed-copy codes need nothing; a blank code without it is written in-app only.
   */
  push?: PushInput;
}

/** Push copy version written on every delivery row (`template_version`). */
export const PUSH_TEMPLATE_VERSION = 1;
const BLANK_CODES = new Set(['NTF-15', 'NTF-16', 'NTF-17', 'NTF-18']);
/** The Postgres channel the worker listens on; NOTIFY is delivered only when the transaction commits. */
export const PUSH_CHANNEL = 'tatva_push';

/**
 * Notification core (08 §1.16, 11 §1 and §3.1): `emit` writes the in-app row inside the business
 * transaction, so a rolled-back action never notifies. Delivery rows are written here in the same
 * transaction, one writer per channel, each with its own rule: push (P11, one row per ready device)
 * and email (W4.05, at most one row, only to a verified address, only while EMAIL_PROVIDER is not
 * `disabled`), and SMS (W4.06, at most one row, only for the critical SMS_CODES with a DLT template
 * id, only while SMS_NOTICE_PROVIDER is not `disabled`). A person with no device can still get an
 * email or an SMS, and the other way round.
 */
@Injectable()
export class NotificationService {
  /** W4.05 (D-S2-4502): email rows are written only while the service has an email provider. */
  private readonly emailOn: boolean;
  /**
   * W4.06 (D-S2-4601): SMS rows only while the service has an SMS notice provider, and only for codes
   * with a template id in MSG91_NOTICE_TEMPLATES (env, validated at boot).
   */
  private readonly smsTemplates: Readonly<Record<string, string>> | null;

  constructor(
    @Inject(DB) private readonly db: DbHandle,
    // The CLIs build this service by hand without an environment: they send locked-group notices,
    // which never go by email, so email stays off there.
    @Optional() @Inject(ENV) env?: Env,
  ) {
    this.emailOn = (env?.EMAIL_PROVIDER ?? 'disabled') !== 'disabled';
    const templates = parseSmsTemplates(env?.MSG91_NOTICE_TEMPLATES);
    this.smsTemplates =
      (env?.SMS_NOTICE_PROVIDER ?? 'disabled') !== 'disabled' && templates.ok
        ? templates.templates
        : null;
  }

  /**
   * Writes nothing when the notice comes from a member who is blocked by, or has blocked, the
   * recipient (11 principle 1.14, NQA-06, D-P10-13). System notices carry no actor and always go.
   */
  async emit(tx: Tx, input: EmitInput): Promise<string | null> {
    if (!MEMBER_GROUPS.has(input.copy.group)) {
      throw new Error(`notification group not allowed for members: ${input.copy.group}`);
    }
    if (input.actorUserId && input.actorUserId !== input.userId) {
      const blocked = (await tx.execute(sql`
        SELECT 1 FROM blocks
         WHERE (blocker_user_id = ${input.actorUserId} AND blocked_user_id = ${input.userId})
            OR (blocker_user_id = ${input.userId} AND blocked_user_id = ${input.actorUserId})
         LIMIT 1`)) as unknown as unknown[];
      if (blocked.length > 0) return null;
    }
    const [row] = await tx
      .insert(schema.notifications)
      .values({
        userId: input.userId,
        actorUserId: input.actorUserId ?? null,
        eventCode: input.copy.code,
        eventGroup: input.copy.group,
        priority: input.copy.priority,
        title: input.copy.title,
        body: input.copy.body,
        deepLink: input.copy.deepLink,
        entityType: input.entity?.type ?? null,
        entityId: input.entity?.id ?? null,
        dedupeKey: input.dedupeKey,
      })
      .onConflictDoNothing()
      .returning({ id: schema.notifications.id });
    if (row) {
      await this.writePushDeliveries(tx, row.id, input);
      if (this.emailOn) {
        await queueEmailDelivery(runnerOf(tx), {
          notificationId: row.id,
          userId: input.userId,
          actorUserId: input.actorUserId ?? null,
          code: input.copy.code,
        });
      }
      if (this.smsTemplates) {
        await queueSmsDelivery(
          runnerOf(tx),
          {
            notificationId: row.id,
            userId: input.userId,
            actorUserId: input.actorUserId ?? null,
            code: input.copy.code,
          },
          this.smsTemplates,
        );
      }
    }
    return row?.id ?? null;
  }

  /**
   * The push outbox (P11.2-1, D-P11-27): one queued push row per device that can take it, in the
   * notice's transaction, after the same rule the worker applies again at send time. The commit
   * wakes the worker through NOTIFY; its sweeper catches anything the wake-up missed.
   */
  private async writePushDeliveries(
    tx: Tx,
    notificationId: string,
    input: EmitInput,
  ): Promise<void> {
    const code = input.copy.code;
    if (!isPushCode(code)) return;
    if (BLANK_CODES.has(code) && input.push?.code !== code) return;
    const copy = pushCopy(input.push ?? { code });
    if (!copy) return;
    const run = runnerOf(tx);
    const facts = await pushFacts(
      run,
      input.userId,
      input.actorUserId ?? null,
      PUSH_CODES[code]!.group,
    );
    if (!facts) return;
    const devices = await readyDevices(run, input.userId);
    const decision = pushDecision({
      code,
      recipientState: facts.state,
      blocked: facts.blocked,
      groupEnabled: facts.groupEnabled,
      consented: facts.consented,
      deviceReady: devices.length > 0,
    });
    if (decision !== 'send') return;
    if (code === 'NTF-17' && input.entity) {
      // One message push per conversation (C-7, D-P11-33): a newer one replaces any still waiting.
      await tx.execute(sql`
        UPDATE notification_deliveries d SET status = 'suppressed', reason_code = 'collapsed'
          FROM notifications n
         WHERE n.id = d.notification_id AND n.user_id = ${input.userId} AND n.event_code = 'NTF-17'
           AND n.entity_id = ${input.entity.id} AND n.id <> ${notificationId}
           AND d.status = 'queued' AND d.channel = 'push'`);
    }
    await tx.insert(schema.notificationDeliveries).values(
      devices.map((d) => ({
        notificationId,
        channel: 'push' as const,
        templateVersion: PUSH_TEMPLATE_VERSION,
        status: 'queued' as const,
        nextAttemptAt: sql`now()`,
        deviceId: d.id,
        pushTitle: copy.title,
        pushBody: copy.body,
      })),
    );
    await tx.execute(sql`SELECT pg_notify(${PUSH_CHANNEL}, '')`);
  }

  async list(userId: string, query: NotificationsQuery): Promise<NotificationList> {
    const limit = query.limit ?? 20;
    let after: string | null = null;
    if (query.cursor) {
      after = Buffer.from(query.cursor, 'base64url').toString('utf8');
      if (!UUID_PATTERN.test(after)) throw new ApiError('INVALID_CURSOR');
    }
    const rows = await this.db.db
      .select()
      .from(schema.notifications)
      .where(
        and(
          eq(schema.notifications.userId, userId),
          after
            ? sql`(${schema.notifications.createdAt}, ${schema.notifications.id}) <
                (SELECT n.created_at, n.id FROM notifications n WHERE n.id = ${after}::uuid AND n.user_id = ${userId}::uuid)`
            : undefined,
        ),
      )
      .orderBy(desc(schema.notifications.createdAt), desc(schema.notifications.id))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    const [unread] = await this.db.db
      .select({ n: count() })
      .from(schema.notifications)
      .where(and(eq(schema.notifications.userId, userId), isNull(schema.notifications.readAt)));
    const stale = await this.staleIds(userId, page);
    return {
      data: page.map((r): Notification => ({
        id: r.id,
        event_code: r.eventCode,
        event_group: r.eventGroup,
        title: r.title,
        body: r.body,
        deep_link: r.deepLink,
        entity_type: r.entityType,
        entity_id: r.entityId,
        read_at: r.readAt?.toISOString() ?? null,
        created_at: r.createdAt.toISOString(),
        stale: stale.has(r.id),
      })),
      next_cursor:
        rows.length > limit && page.length > 0
          ? Buffer.from(page[page.length - 1]!.id).toString('base64url')
          : null,
      unread_count: Number(unread?.n ?? 0),
    };
  }

  /** Marks the caller's rows read; ids that are not the caller's are ignored (no existence leak). */
  async markRead(userId: string, ids: string[] | 'all'): Promise<void> {
    await this.db.db
      .update(schema.notifications)
      .set({ readAt: sql`now()` })
      .where(
        and(
          eq(schema.notifications.userId, userId),
          isNull(schema.notifications.readAt),
          ids === 'all' ? undefined : inArray(schema.notifications.id, ids),
        ),
      );
  }

  /**
   * `stale` (NOTIF-010, D-P11-15): the row's target is gone or is no longer the reader's. A
   * conversation the reader is not a participant of, a portfolio project deleted or owned by
   * someone else, a missing verification case, a tombstoned professional, a missing data request.
   * One query per entity type on the page, keyed by primary key.
   */
  private async staleIds(
    userId: string,
    rows: (typeof schema.notifications.$inferSelect)[],
  ): Promise<Set<string>> {
    const ids = (type: string) => [
      ...new Set(rows.filter((r) => r.entityType === type && r.entityId).map((r) => r.entityId!)),
    ];
    const live = new Set<string>();
    const add = (found: unknown) => {
      for (const r of found as { id: string }[]) live.add(r.id);
    };
    const checks: [string, (list: string[]) => ReturnType<typeof sql>][] = [
      [
        'conversation',
        (list) => sql`
          SELECT c.id FROM conversations c JOIN professionals pr ON pr.id = c.professional_id
           WHERE c.id IN ${list}
             AND (c.homeowner_user_id = ${userId} OR pr.user_id = ${userId})`,
      ],
      [
        'portfolio_project',
        (list) => sql`
          SELECT pp.id FROM portfolio_projects pp JOIN professionals pr ON pr.id = pp.professional_id
           WHERE pp.id IN ${list} AND pp.deleted_at IS NULL AND pr.user_id = ${userId}`,
      ],
      ['verification_case', (list) => sql`SELECT id FROM verification_cases WHERE id IN ${list}`],
      [
        'professional',
        (list) => sql`
          SELECT id FROM professionals WHERE id IN ${list} AND deleted_at IS NULL`,
      ],
      ['data_request', (list) => sql`SELECT id FROM data_requests WHERE id IN ${list}`],
    ];
    const checked = new Set<string>();
    for (const [type, query] of checks) {
      const list = ids(type);
      if (list.length === 0) continue;
      checked.add(type);
      add(await this.db.db.execute(query(list)));
    }
    return new Set(
      rows
        .filter(
          (r) => r.entityType && r.entityId && checked.has(r.entityType) && !live.has(r.entityId),
        )
        .map((r) => r.id),
    );
  }
}
