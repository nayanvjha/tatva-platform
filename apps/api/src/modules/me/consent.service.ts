import { Inject, Injectable } from '@nestjs/common';
import {
  type ServerEventProps,
  UUID_PATTERN,
  type Consent,
  type ConsentHistory,
  type ConsentHistoryQuery,
  type ConsentRequest,
  type ConsentResult,
  type HeldConsent,
} from '@tatva/contracts';
import { type DbHandle, schema } from '@tatva/db';
import { and, asc, desc, eq, inArray, sql } from 'drizzle-orm';
import { ServerEventsService } from '../../common/analytics/server-events.service';
import { AuditService } from '../../common/audit/audit.service';
import { ApiError } from '../../common/errors/api-error';
import type { Tx } from '../../common/database/transaction';
import { IdempotencyService } from '../../common/idempotency/idempotency.service';
import { DB } from '../../infra/infra.module';
import { SessionService } from '../auth/session.service';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { LegalNoticesService } from './legal-notices.service';
import { MeService } from './me.service';

interface Caller {
  userId: string;
  status: string;
  ip?: string;
  userAgent?: string;
}

const CONSENT_COLUMNS = {
  id: schema.consents.id,
  purposes: schema.consents.purposes,
  action: schema.consents.action,
  channel: schema.consents.channel,
  createdAt: schema.consents.createdAt,
  noticeId: schema.legalNotices.id,
  kind: schema.legalNotices.kind,
  version: schema.legalNotices.version,
  effectiveAt: schema.legalNotices.effectiveAt,
};

type ConsentRow = {
  id: string;
  purposes: string[];
  action: 'given' | 'withdrawn';
  channel: 'app' | 'website';
  createdAt: Date;
  noticeId: string;
  kind: 'privacy' | 'terms' | 'ai_processing';
  version: string;
  effectiveAt: Date;
};

function toConsent(r: ConsentRow): Consent {
  return {
    id: r.id,
    notice: {
      id: r.noticeId,
      kind: r.kind,
      version: r.version,
      effective_at: r.effectiveAt.toISOString(),
    },
    purposes: r.purposes,
    action: r.action,
    channel: r.channel,
    created_at: r.createdAt.toISOString(),
  };
}

/** The cursor is the last row's id (opaque to clients); the query reads its position. */
function decodeCursor(cursor: string): string {
  const id = Buffer.from(cursor, 'base64url').toString('utf8');
  if (!UUID_PATTERN.test(id)) throw new ApiError('INVALID_CURSOR');
  return id;
}

/** POST /me/consents (08 §2.2; REQ-CNS-001 to 004 and 006; MVP-D-050). */
@Injectable()
export class ConsentService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly notices: LegalNoticesService,
    private readonly me: MeService,
    private readonly audit: AuditService,
    private readonly idempotency: IdempotencyService,
    private readonly sessions: SessionService,
    private readonly settings: SettingsService,
    private readonly events: ServerEventsService,
  ) {}

  /**
   * `consent_recorded` per notice (13 §2.3.1; P15 7.8), after the rows are in: kind, version,
   * action and purposes, and whether an earlier row for the same kind exists (a re-prompt).
   */
  private async recordEvents(
    tx: Tx,
    userId: string,
    items: { notice_id: string; purposes: string[] }[],
    action: 'given' | 'withdrawn',
  ): Promise<void> {
    const [user] = await tx
      .select({ activeRole: schema.users.activeRole })
      .from(schema.users)
      .where(eq(schema.users.id, userId));
    for (const item of items) {
      const [notice] = (await tx.execute(sql`
        SELECT n.kind::text AS kind, n.version,
               EXISTS (SELECT 1 FROM consents c JOIN legal_notices p ON p.id = c.notice_id
                        WHERE c.user_id = ${userId} AND p.kind = n.kind
                          AND c.created_at < now()) AS earlier
          FROM legal_notices n WHERE n.id = ${item.notice_id}`)) as unknown as {
        kind: 'privacy' | 'terms' | 'ai_processing';
        version: string;
        earlier: boolean;
      }[];
      if (!notice) continue;
      await this.events.write(tx, { userId, role: user?.activeRole ?? null }, 'consent_recorded', {
        notice_kind: notice.kind,
        notice_version: notice.version,
        consent_action: action,
        // Checked against the notice's own purposes above; the schema refuses anything else.
        purposes: item.purposes as ServerEventProps<'consent_recorded'>['purposes'],
        is_reprompt: notice.earlier,
      });
    }
  }

  async record(
    caller: Caller,
    body: ConsentRequest,
    idempotencyKey: string | undefined,
  ): Promise<{ status: number; body: ConsentResult | null; replayed: boolean }> {
    if (body.action === 'declined') {
      await this.decline(caller, idempotencyKey);
      return { status: 204, body: null, replayed: false };
    }
    if (body.action === 'withdrawn') return this.withdraw(caller, body, idempotencyKey);
    return this.db.db.transaction((tx) =>
      this.idempotency.run(
        tx,
        { userId: caller.userId, scope: 'POST /me/consents', key: idempotencyKey, body },
        async () => {
          const current = await this.notices.current('en');
          // MB-8 (D-MB8-04): the AI processing notice is accepted only while `features.ai` is on, so no
          // AI consent row exists before the area ships and installed builds never see the new kind.
          const ai = await this.aiNoticeIfEnabled();
          const byId = new Map<string, { id: string; kind: string; purposes: string[] }>(
            [...current, ...(ai ? [ai] : [])].map((n) => [n.id, n]),
          );
          const notCurrent = body.consents.filter((c) => !byId.has(c.notice_id));
          if (notCurrent.length > 0) {
            throw new ApiError('NOTICE_NOT_CURRENT', {
              current_notice_ids: current.map((n) => n.id),
            });
          }
          for (const item of body.consents) {
            const allowed = new Set(byId.get(item.notice_id)!.purposes);
            if (item.purposes.some((p) => !allowed.has(p))) {
              throw new ApiError('VALIDATION_FAILED', {
                fields: [{ path: 'consents.purposes', rule: 'purpose_not_in_notice' }],
              });
            }
          }
          const state = await this.me.consentState(caller.userId, caller.status, tx);
          if (state.required) {
            const covered = new Set(body.consents.map((c) => byId.get(c.notice_id)!.kind));
            const missing = (['privacy', 'terms'] as const).filter(
              (kind) => current.some((n) => n.kind === kind) && !covered.has(kind),
            );
            if (missing.length > 0) throw new ApiError('CONSENT_INCOMPLETE', { missing });
          }

          await tx.insert(schema.consents).values(
            body.consents.map((c) => ({
              userId: caller.userId,
              noticeId: c.notice_id,
              purposes: c.purposes,
              action: 'given' as const,
              channel: 'app' as const,
              ip: caller.ip ?? null,
              userAgent: caller.userAgent?.slice(0, 300) ?? null,
            })),
          );
          await this.recordEvents(tx, caller.userId, body.consents, 'given');
          if (caller.status === 'pending_consent') {
            await tx
              .update(schema.users)
              .set({ status: 'active' })
              .where(eq(schema.users.id, caller.userId));
          }
          await this.audit.write(tx, {
            actor: { actorType: 'user', actorId: caller.userId },
            action: 'consent.given',
            entityType: 'user',
            entityId: caller.userId,
            after: {
              notice_ids: body.consents.map((c) => c.notice_id),
              purposes: body.consents.flatMap((c) => c.purposes),
            },
          });
          return {
            status: 201,
            resourceType: 'user_consents',
            resourceId: caller.userId,
            body: await this.result(
              caller.userId,
              body.consents.map((c) => c.notice_id),
              tx,
            ),
          };
        },
        (_type, userId) =>
          this.result(
            userId,
            body.consents.map((c) => c.notice_id),
          ),
      ),
    );
  }

  private async aiNoticeIfEnabled() {
    const flag = await this.settings.get(SETTING.aiFeatures.key, SETTING.aiFeatures.schema);
    return flag.enabled ? this.notices.currentAi('en') : null;
  }

  private async result(
    userId: string,
    noticeIds: string[],
    runner = this.db.db as Parameters<MeService['build']>[1],
  ) {
    const me = await this.me.build(userId, runner);
    const rows = await runner!
      .select(CONSENT_COLUMNS)
      .from(schema.consents)
      .innerJoin(schema.legalNotices, eq(schema.legalNotices.id, schema.consents.noticeId))
      .where(and(eq(schema.consents.userId, userId), inArray(schema.consents.noticeId, noticeIds)))
      .orderBy(desc(schema.consents.createdAt))
      .limit(noticeIds.length);
    const consents: Consent[] = rows.map(toConsent);
    const next = this.me.next(me);
    return { consents, me, next: next === 'name' ? ('name' as const) : ('home' as const) };
  }

  /**
   * Withdraw (REQ-CNS-006): only purposes still held can be withdrawn; rows are appended, never
   * changed. Withdrawing an essential purpose answers `next = delete_account` so the app opens A-20.
   */
  private async withdraw(
    caller: Caller,
    body: Extract<ConsentRequest, { action: 'withdrawn' }>,
    idempotencyKey: string | undefined,
  ): Promise<{ status: number; body: ConsentResult; replayed: boolean }> {
    if (caller.status !== 'active')
      throw new ApiError('INVALID_STATE', { current_status: caller.status });
    const noticeIds = body.consents.map((c) => c.notice_id);
    return this.db.db.transaction((tx) =>
      this.idempotency.run(
        tx,
        { userId: caller.userId, scope: 'POST /me/consents', key: idempotencyKey, body },
        async () => {
          const held = new Map(
            (await this.held(caller.userId, tx)).map((h) => [h.notice.id, h.purposes]),
          );
          for (const item of body.consents) {
            const have = held.get(item.notice_id) ?? [];
            if (item.purposes.some((p) => !have.includes(p))) {
              throw new ApiError('VALIDATION_FAILED', {
                fields: [{ path: 'consents.purposes', rule: 'purpose_not_given' }],
              });
            }
          }
          await tx.insert(schema.consents).values(
            body.consents.map((c) => ({
              userId: caller.userId,
              noticeId: c.notice_id,
              purposes: c.purposes,
              action: 'withdrawn' as const,
              channel: 'app' as const,
              ip: caller.ip ?? null,
              userAgent: caller.userAgent?.slice(0, 300) ?? null,
            })),
          );
          await this.recordEvents(tx, caller.userId, body.consents, 'withdrawn');
          await this.audit.write(tx, {
            actor: { actorType: 'user', actorId: caller.userId },
            action: 'consent.withdrawn',
            entityType: 'user',
            entityId: caller.userId,
            after: { notice_ids: noticeIds, purposes: body.consents.flatMap((c) => c.purposes) },
          });
          return {
            status: 201,
            resourceType: 'user_consents',
            resourceId: caller.userId,
            body: await this.withdrawResult(caller.userId, noticeIds, tx),
          };
        },
        (_type, userId) => this.withdrawResult(userId, noticeIds),
      ),
    );
  }

  private async withdrawResult(
    userId: string,
    noticeIds: string[],
    runner = this.db.db as Parameters<MeService['build']>[1],
  ): Promise<ConsentResult> {
    const base = await this.result(userId, noticeIds, runner);
    const essential = await this.settings.get(
      SETTING.essentialPurposes.key,
      SETTING.essentialPurposes.schema,
    );
    const stopsAccount = base.consents.some(
      (c) => c.action === 'withdrawn' && c.purposes.some((p) => essential.includes(p)),
    );
    return { ...base, next: stopsAccount ? 'delete_account' : null };
  }

  /** GET /me/consents: history newest first (keyset cursor) plus the purposes still held. */
  async history(userId: string, query: ConsentHistoryQuery): Promise<ConsentHistory> {
    const limit = query.limit ?? 20;
    const after = query.cursor ? decodeCursor(query.cursor) : null;
    const rows = await this.db.db
      .select(CONSENT_COLUMNS)
      .from(schema.consents)
      .innerJoin(schema.legalNotices, eq(schema.legalNotices.id, schema.consents.noticeId))
      .where(
        and(
          eq(schema.consents.userId, userId),
          // Compared in SQL so the microsecond timestamp is never rounded through JavaScript.
          after
            ? sql`(${schema.consents.createdAt}, ${schema.consents.id}) <
                (SELECT c.created_at, c.id FROM consents c WHERE c.id = ${after}::uuid AND c.user_id = ${userId}::uuid)`
            : undefined,
        ),
      )
      .orderBy(desc(schema.consents.createdAt), desc(schema.consents.id))
      .limit(limit + 1);
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      data: page.map(toConsent),
      next_cursor: rows.length > limit && last ? Buffer.from(last.id).toString('base64url') : null,
      current: await this.held(userId),
    };
  }

  /** Folds the append-only rows per notice: given adds purposes, withdrawn removes them. */
  async held(
    userId: string,
    runner = this.db.db as Parameters<MeService['build']>[1],
  ): Promise<HeldConsent[]> {
    const rows = await runner!
      .select(CONSENT_COLUMNS)
      .from(schema.consents)
      .innerJoin(schema.legalNotices, eq(schema.legalNotices.id, schema.consents.noticeId))
      .where(eq(schema.consents.userId, userId))
      .orderBy(asc(schema.consents.createdAt), asc(schema.consents.id));
    const essential = await this.settings.get(
      SETTING.essentialPurposes.key,
      SETTING.essentialPurposes.schema,
    );
    const byNotice = new Map<
      string,
      { row: (typeof rows)[number]; purposes: Set<string>; givenAt: Date }
    >();
    for (const row of rows) {
      const entry = byNotice.get(row.noticeId) ?? {
        row,
        purposes: new Set<string>(),
        givenAt: row.createdAt,
      };
      if (row.action === 'given') {
        row.purposes.forEach((p) => entry.purposes.add(p));
        entry.givenAt = row.createdAt;
      } else {
        row.purposes.forEach((p) => entry.purposes.delete(p));
      }
      byNotice.set(row.noticeId, entry);
    }
    return [...byNotice.values()]
      .filter((e) => e.purposes.size > 0)
      .map((e) => {
        const purposes = [...e.purposes].sort();
        return {
          notice: {
            id: e.row.noticeId,
            kind: e.row.kind,
            version: e.row.version,
            effective_at: e.row.effectiveAt.toISOString(),
          },
          purposes,
          essential_purposes: purposes.filter((p) => essential.includes(p)),
          given_at: e.givenAt.toISOString(),
        };
      });
  }

  /** Decline: only before any consent; the account is removed entirely (MVP-D-050, REQ-CNS-004). */
  private async decline(caller: Caller, idempotencyKey: string | undefined): Promise<void> {
    if (caller.status !== 'pending_consent')
      throw new ApiError('INVALID_STATE', { current_status: caller.status });
    if (!idempotencyKey) throw new ApiError('IDEMPOTENCY_KEY_REQUIRED');
    await this.db.db.transaction(async (tx) => {
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: caller.userId },
        action: 'consent.declined',
        entityType: 'user',
        entityId: caller.userId,
      });
      await this.sessions.forgetUser(caller.userId, tx);
      await tx.execute(
        sql`UPDATE analytics_events SET user_id = NULL WHERE user_id = ${caller.userId}`,
      );
      // sessions, otp_challenges, user_roles and idempotency_keys cascade.
      await tx.delete(schema.users).where(eq(schema.users.id, caller.userId));
    });
  }
}
