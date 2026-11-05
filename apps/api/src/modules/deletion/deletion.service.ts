import { Inject, Injectable } from '@nestjs/common';
import {
  UUID_PATTERN,
  type DeletionPreview,
  type DeletionRequest,
  type DeletionRestoreResult,
} from '@tatva/contracts';
import { type DbHandle, LIBRARY_HOLDER_USER_ID, schema } from '@tatva/db';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { ServerEventsService } from '../../common/analytics/server-events.service';
import { AuditService } from '../../common/audit/audit.service';
import { ApiError } from '../../common/errors/api-error';
import { IdempotencyService } from '../../common/idempotency/idempotency.service';
import { DB } from '../../infra/infra.module';
import { OtpService } from '../auth/otp.service';
import { SessionService } from '../auth/session.service';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { MeService } from '../me/me.service';
import { NTF } from '../notifications/catalogue';
import { NotificationService } from '../notifications/notification.service';

const DAY_MS = 86_400_000;
const UNIQUE_VIOLATION = '23505';

interface Caller {
  userId: string;
  ip?: string;
  userAgent?: string;
}

/**
 * Account deletion (08 §2.2, 07 §9.2, REQ-DEL-001 to 004). A request after a step-up code puts the
 * account into the grace period and signs out every device; signing in during grace offers
 * Restore. Erasure after grace is the worker's J-10 job.
 */
@Injectable()
export class DeletionService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly settings: SettingsService,
    private readonly otp: OtpService,
    private readonly sessions: SessionService,
    private readonly idempotency: IdempotencyService,
    private readonly audit: AuditService,
    private readonly me: MeService,
    private readonly notifications: NotificationService,
    private readonly events: ServerEventsService,
  ) {}

  private graceDays(): Promise<number> {
    return this.settings.get(SETTING.deletionGraceDays.key, SETTING.deletionGraceDays.schema);
  }

  async preview(userId: string): Promise<DeletionPreview> {
    const graceDays = await this.graceDays();
    const [user] = await this.db.db
      .select({ emailVerifiedAt: schema.users.emailVerifiedAt })
      .from(schema.users)
      .where(eq(schema.users.id, userId));
    const roles = await this.db.db
      .select({ role: schema.userRoles.role })
      .from(schema.userRoles)
      .where(eq(schema.userRoles.userId, userId));
    // Published projects that disappear with the account (P6). Deleted projects never count.
    const [published] = await this.db.db
      .select({ n: sql<number>`count(*)::int` })
      .from(schema.portfolioProjects)
      .innerJoin(
        schema.professionals,
        eq(schema.professionals.id, schema.portfolioProjects.professionalId),
      )
      .where(
        and(
          eq(schema.professionals.userId, userId),
          eq(schema.portfolioProjects.status, 'published'),
          isNull(schema.portfolioProjects.deletedAt),
        ),
      );
    const [open] = (await this.db.db.execute(sql`
      SELECT count(*)::int AS n FROM conversations c
        JOIN professionals pr ON pr.id = c.professional_id
       WHERE (c.homeowner_user_id = ${userId} OR pr.user_id = ${userId})
         AND c.status IN ('new', 'active')`)) as unknown as { n: number }[];
    return {
      grace_days: graceDays,
      execute_after_if_requested_now: new Date(Date.now() + graceDays * DAY_MS).toISOString(),
      // New and active conversations on either side close when the account is erased (J-10, P9);
      // consultations are cut (MVP-D-119).
      open_conversations: Number(open?.n ?? 0),
      upcoming_consultations: 0,
      requested_consultations: 0,
      is_professional: roles.some((r) => r.role === 'professional'),
      published_projects: Number(published?.n ?? 0),
      has_verified_email: Boolean(user?.emailVerifiedAt),
    };
  }

  async request(
    caller: Caller,
    otpCode: string,
    idempotencyKey: string | undefined,
  ): Promise<{ status: number; body: DeletionRequest; replayed: boolean }> {
    // Checked before the code is spent, so a malformed or duplicate request does not burn it.
    if (!idempotencyKey || !UUID_PATTERN.test(idempotencyKey.trim()))
      throw new ApiError('IDEMPOTENCY_KEY_REQUIRED');
    // The content library holder (D-TC-52) owns every library file and is never erased.
    if (caller.userId === LIBRARY_HOLDER_USER_ID) throw new ApiError('FORBIDDEN');
    const open = await this.openRequest(caller.userId);
    if (open) throw this.alreadyPending(open.executeAfter);
    await this.otp.verifyStepUp(caller.userId, 'deletion_request', otpCode, caller.ip);
    const graceDays = await this.graceDays();

    try {
      return await this.db.db.transaction((tx) =>
        this.idempotency.run(
          tx,
          // The code is single use; it is left out of the stored request hash.
          {
            userId: caller.userId,
            scope: 'POST /me/deletion-request',
            key: idempotencyKey,
            body: {},
          },
          async () => {
            const [row] = await tx
              .insert(schema.dataRequests)
              .values({
                userId: caller.userId,
                kind: 'deletion',
                status: 'pending',
                executeAfter: sql`now() + make_interval(days => ${graceDays})`,
              })
              .returning();
            await tx
              .update(schema.users)
              .set({ status: 'deletion_pending' })
              .where(eq(schema.users.id, caller.userId));
            const revoked = await this.sessions.revokeAll(caller.userId, 'deletion', tx);
            // 13 §2.3.1: consultations are cut (MVP-D-119), so none are open.
            const roles = await tx
              .select({ role: schema.userRoles.role })
              .from(schema.userRoles)
              .where(eq(schema.userRoles.userId, caller.userId));
            const [who] = await tx
              .select({ activeRole: schema.users.activeRole })
              .from(schema.users)
              .where(eq(schema.users.id, caller.userId));
            await this.events.write(
              tx,
              { userId: caller.userId, role: who?.activeRole ?? null },
              'deletion_requested',
              {
                grace_days: graceDays,
                has_open_consultations: false,
                is_professional: roles.some((r) => r.role === 'professional'),
              },
            );
            await this.audit.write(tx, {
              actor: { actorType: 'user', actorId: caller.userId },
              action: 'deletion.requested',
              entityType: 'data_request',
              entityId: row!.id,
              after: { execute_after: row!.executeAfter!.toISOString(), grace_days: graceDays },
              ip: caller.ip,
              userAgent: caller.userAgent,
            });
            // NTF-37: read after signing in during grace (every session was just revoked).
            await this.notifications.emit(tx, {
              userId: caller.userId,
              copy: NTF.deletionRequested(row!.executeAfter!),
              entity: { type: 'data_request', id: row!.id },
              dedupeKey: `ntf37:${row!.id}`,
            });
            await this.audit.write(tx, {
              actor: { actorType: 'user', actorId: caller.userId },
              action: 'auth.sign_out_all',
              entityType: 'user',
              entityId: caller.userId,
              after: { reason: 'deletion', sessions_revoked: revoked },
            });
            return {
              status: 201,
              resourceType: 'data_request',
              resourceId: row!.id,
              body: toDeletionRequest(row!),
            };
          },
          async (_type, id) => {
            const [row] = await tx
              .select()
              .from(schema.dataRequests)
              .where(eq(schema.dataRequests.id, id));
            return toDeletionRequest(row!);
          },
        ),
      );
    } catch (err) {
      // A concurrent request won the partial unique index data_requests_open_uq.
      if (pgCode(err) === UNIQUE_VIOLATION) {
        const winner = await this.openRequest(caller.userId);
        throw this.alreadyPending(winner?.executeAfter ?? null);
      }
      throw err;
    }
  }

  /**
   * DELETE /me/deletion-request (REQ-DEL-004): cancels the pending request, restores the account
   * (still suspended if it was) and rotates the session. Cancelled consultations are not reinstated.
   */
  async restore(caller: Caller & { sessionId: string }): Promise<DeletionRestoreResult> {
    return this.db.db.transaction(async (tx) => {
      const [pending] = await tx
        .select()
        .from(schema.dataRequests)
        .where(
          and(
            eq(schema.dataRequests.userId, caller.userId),
            eq(schema.dataRequests.kind, 'deletion'),
            eq(schema.dataRequests.status, 'pending'),
          ),
        )
        .for('update');
      if (!pending) throw new ApiError('NOT_FOUND');
      await tx
        .update(schema.dataRequests)
        .set({ status: 'cancelled', cancelledAt: sql`now()` })
        .where(eq(schema.dataRequests.id, pending.id));
      const [user] = await tx
        .update(schema.users)
        .set({
          status: sql`CASE WHEN ${schema.users.suspendedAt} IS NOT NULL THEN 'suspended'::user_status ELSE 'active'::user_status END`,
        })
        .where(eq(schema.users.id, caller.userId))
        .returning({ status: schema.users.status });
      const session = await this.sessions.rotate(tx, caller.sessionId);
      const [who] = await tx
        .select({ activeRole: schema.users.activeRole })
        .from(schema.users)
        .where(eq(schema.users.id, caller.userId));
      await this.events.write(
        tx,
        { userId: caller.userId, role: who?.activeRole ?? null },
        'deletion_cancelled',
        { days_into_grace: Math.floor((Date.now() - pending.requestedAt.getTime()) / DAY_MS) },
      );
      await this.notifications.emit(tx, {
        userId: caller.userId,
        copy: NTF.deletionCancelled(),
        entity: { type: 'data_request', id: pending.id },
        dedupeKey: `ntf38:${pending.id}`,
      });
      await this.audit.write(tx, {
        actor: { actorType: 'user', actorId: caller.userId },
        action: 'deletion.cancelled',
        entityType: 'data_request',
        entityId: pending.id,
        after: {
          restored_status: user!.status,
          days_into_grace: Math.floor((Date.now() - pending.requestedAt.getTime()) / DAY_MS),
        },
        ip: caller.ip,
        userAgent: caller.userAgent,
      });
      return {
        user: await this.me.build(caller.userId, tx),
        session: { token: session.token, expires_at: session.expiresAt.toISOString() },
      };
    });
  }

  private async openRequest(userId: string) {
    const [row] = await this.db.db
      .select({ executeAfter: schema.dataRequests.executeAfter })
      .from(schema.dataRequests)
      .where(
        and(
          eq(schema.dataRequests.userId, userId),
          eq(schema.dataRequests.kind, 'deletion'),
          eq(schema.dataRequests.status, 'pending'),
        ),
      );
    return row ?? null;
  }

  private alreadyPending(executeAfter: Date | null): ApiError {
    return new ApiError('DELETION_ALREADY_PENDING', {
      execute_after: executeAfter?.toISOString() ?? null,
    });
  }
}

function toDeletionRequest(row: typeof schema.dataRequests.$inferSelect): DeletionRequest {
  return {
    request_id: row.id,
    status: 'pending',
    requested_at: row.requestedAt.toISOString(),
    execute_after: row.executeAfter!.toISOString(),
  };
}

function pgCode(err: unknown): string | undefined {
  let current: unknown = err;
  for (let depth = 0; depth < 3 && current; depth += 1) {
    const code = (current as { code?: unknown }).code;
    if (typeof code === 'string') return code;
    current = (current as { cause?: unknown }).cause;
  }
  return undefined;
}
