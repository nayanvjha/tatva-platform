import { Inject, Injectable } from '@nestjs/common';
import type { ClientPlatform, OtpVerifyResult } from '@tatva/contracts';
import { type DbHandle, schema } from '@tatva/db';
import { and, eq, ne, sql } from 'drizzle-orm';
import { ServerEventsService } from '../../common/analytics/server-events.service';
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
      const user = await this.me.build(userId, tx);
      return {
        user,
        is_new: isNew,
        next: this.me.next(user),
        session: { token: session.token, expires_at: session.expiresAt.toISOString() },
      };
    });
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
