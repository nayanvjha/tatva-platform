import { Inject, Injectable } from '@nestjs/common';
import type { Consent, ConsentRequest, ConsentResult } from '@tatva/contracts';
import { type DbHandle, schema } from '@tatva/db';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';
import { AuditService } from '../../common/audit/audit.service';
import { ApiError } from '../../common/errors/api-error';
import { IdempotencyService } from '../../common/idempotency/idempotency.service';
import { DB } from '../../infra/infra.module';
import { SessionService } from '../auth/session.service';
import { LegalNoticesService } from './legal-notices.service';
import { MeService } from './me.service';

interface Caller {
  userId: string;
  status: string;
  ip?: string;
  userAgent?: string;
}

/** POST /me/consents (08 §2.2; REQ-CNS-001 to 004; MVP-D-050). */
@Injectable()
export class ConsentService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly notices: LegalNoticesService,
    private readonly me: MeService,
    private readonly audit: AuditService,
    private readonly idempotency: IdempotencyService,
    private readonly sessions: SessionService,
  ) {}

  async record(
    caller: Caller,
    body: ConsentRequest,
    idempotencyKey: string | undefined,
  ): Promise<{ status: number; body: ConsentResult | null; replayed: boolean }> {
    if (body.action === 'declined') {
      await this.decline(caller, idempotencyKey);
      return { status: 204, body: null, replayed: false };
    }
    return this.db.db.transaction((tx) =>
      this.idempotency.run(
        tx,
        { userId: caller.userId, scope: 'POST /me/consents', key: idempotencyKey, body },
        async () => {
          const current = await this.notices.current('en');
          const byId = new Map(current.map((n) => [n.id, n]));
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

  private async result(
    userId: string,
    noticeIds: string[],
    runner = this.db.db as Parameters<MeService['build']>[1],
  ) {
    const me = await this.me.build(userId, runner);
    const rows = await runner!
      .select({
        id: schema.consents.id,
        purposes: schema.consents.purposes,
        action: schema.consents.action,
        channel: schema.consents.channel,
        createdAt: schema.consents.createdAt,
        noticeId: schema.legalNotices.id,
        kind: schema.legalNotices.kind,
        version: schema.legalNotices.version,
        effectiveAt: schema.legalNotices.effectiveAt,
      })
      .from(schema.consents)
      .innerJoin(schema.legalNotices, eq(schema.legalNotices.id, schema.consents.noticeId))
      .where(and(eq(schema.consents.userId, userId), inArray(schema.consents.noticeId, noticeIds)))
      .orderBy(desc(schema.consents.createdAt))
      .limit(noticeIds.length);
    const consents: Consent[] = rows.map((r) => ({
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
    }));
    const next = this.me.next(me);
    return { consents, me, next: next === 'name' ? ('name' as const) : ('home' as const) };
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
