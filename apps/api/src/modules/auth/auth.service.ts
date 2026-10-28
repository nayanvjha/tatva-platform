import { Inject, Injectable } from '@nestjs/common';
import type { ClientPlatform, OtpVerifyResult } from '@tatva/contracts';
import { type DbHandle, schema } from '@tatva/db';
import { and, eq, ne, sql } from 'drizzle-orm';
import { analyticsConsented } from '../../common/analytics/consent';
import { ServerEventsService } from '../../common/analytics/server-events.service';
import type { Tx } from '../../common/database/transaction';
import { AuditService } from '../../common/audit/audit.service';
import { DB } from '../../infra/infra.module';
import { MeService } from '../me/me.service';
import { OtpService } from './otp.service';
import { SessionService } from './session.service';

export interface ClientInfo {
  platform: ClientPlatform;
  appVersion?: string;
  ip?: string;
  userAgent?: string;
  /** The app's analytics anonymous id, for guest linking (D-P15-13). */
  anonymousId?: string;
}

/** Sign-in after a verified code: find or create the account, open a session, audit it. */
@Injectable()
export class AuthService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly otp: OtpService,
    private readonly sessions: SessionService,
    private readonly me: MeService,
    private readonly audit: AuditService,
    private readonly events: ServerEventsService,
  ) {}

  async verify(rawPhone: string, code: string, client: ClientInfo): Promise<OtpVerifyResult> {
    const { phone, challengeId } = await this.otp.verify(rawPhone, code, client.ip);
    return this.db.db.transaction(async (tx) => {
      const [existing] = await tx
        .select({ id: schema.users.id })
        .from(schema.users)
        .where(and(eq(schema.users.phone, phone), ne(schema.users.status, 'deleted')));
      let userId = existing?.id;
      const isNew = !userId;
      if (!userId) {
        // MVP-D-050: a new account holds only the phone until consent is given.
        const [created] = await tx
          .insert(schema.users)
          .values({ phone, status: 'pending_consent', lastSeenAt: sql`now()` })
          .returning({ id: schema.users.id });
        userId = created!.id;
        await this.audit.write(tx, {
          actor: { actorType: 'user', actorId: userId },
          action: 'user.created',
          entityType: 'user',
          entityId: userId,
          after: { status: 'pending_consent' },
        });
      } else {
        await tx
          .update(schema.users)
          .set({ lastSeenAt: sql`now()` })
          .where(eq(schema.users.id, userId));
      }
      const session = await this.sessions.create(tx, {
        userId,
        platform: client.platform,
        appVersion: client.appVersion,
        ip: client.ip,
        userAgent: client.userAgent,
      });
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: userId },
        action: 'auth.sign_in',
        entityType: 'session',
        entityId: session.sessionId,
        after: { is_new: isNew, platform: client.platform },
        ip: client.ip,
        userAgent: client.userAgent,
      });
      // 13 §2.3.1 (P15 7.8): never the phone, the code or the IP.
      const [state] = (await tx.execute(sql`
        SELECT u.status::text AS status, u.active_role::text AS active_role,
               (SELECT attempts FROM otp_challenges WHERE id = ${challengeId}) AS attempts
          FROM users u WHERE u.id = ${userId}`)) as unknown as {
        status: string;
        active_role: 'homeowner' | 'professional' | null;
        attempts: number | null;
      }[];
      const actor = { userId, role: state?.active_role ?? null };
      await this.events.write(tx, actor, 'otp_verified', {
        is_new_account: isNew,
        attempt_number: state?.attempts ?? 1,
      });
      if (!isNew) {
        await this.events.write(tx, actor, 'login_completed', {
          is_in_deletion_grace: state?.status === 'deletion_pending',
        });
      }
      if (client.anonymousId) await this.linkGuest(tx, userId, client.anonymousId);
      const user = await this.me.build(userId, tx);
      return {
        user,
        is_new: isNew,
        next: this.me.next(user),
        session: { token: session.token, expires_at: session.expiresAt.toISOString() },
      };
    });
  }

  /**
   * Guest linking (ANALYTICS-006, D-P15-13): the device's `held` guest rows from the last 30 days,
   * written before this sign-in, become this member's, forwarded by their consent. An anonymous id
   * that already has another member's rows is ignored, so nobody can claim someone else's
   * history by sending their id.
   */
  private async linkGuest(tx: Tx, userId: string, anonymousId: string): Promise<void> {
    const [other] = (await tx.execute(sql`
      SELECT 1 AS one FROM analytics_events
       WHERE anonymous_id = ${anonymousId} AND user_id IS NOT NULL AND user_id <> ${userId}
       LIMIT 1`)) as unknown as unknown[];
    if (other) return;
    const forward = (await analyticsConsented(tx, userId)) ? 'pending' : 'never';
    await tx.execute(sql`
      UPDATE analytics_events
         SET user_id = ${userId}, actor_type = 'user', forward_state = ${forward}::analytics_forward_state
       WHERE anonymous_id = ${anonymousId} AND user_id IS NULL AND actor_type = 'guest'
         AND source = 'client' AND forward_state = 'held'
         AND created_at > now() - interval '30 days' AND created_at < now()`);
  }

  async logout(actor: { userId: string; sessionId: string }): Promise<void> {
    await this.sessions.revoke(actor.sessionId, 'logout');
    await this.db.db.transaction(async (tx) => {
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: actor.userId },
        action: 'auth.sign_out',
        entityType: 'session',
        entityId: actor.sessionId,
      });
      const [user] = await tx
        .select({ activeRole: schema.users.activeRole })
        .from(schema.users)
        .where(eq(schema.users.id, actor.userId));
      await this.events.write(
        tx,
        { userId: actor.userId, role: user?.activeRole ?? null },
        'logout',
        {},
      );
    });
  }

  async logoutAll(userId: string): Promise<void> {
    await this.db.db.transaction(async (tx) => {
      const count = await this.sessions.revokeAll(userId, 'logout_all', tx);
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: userId },
        action: 'auth.sign_out_all',
        entityType: 'user',
        entityId: userId,
        after: { sessions_revoked: count },
      });
    });
  }
}
