import { Inject, Injectable } from '@nestjs/common';
import type { AdminChallenge, AdminEnrolment, AdminMe } from '@tatva/contracts';
import { type DbHandle, schema } from '@tatva/db';
import * as argon2 from 'argon2';
import { eq, sql } from 'drizzle-orm';
import { ServerEventsService } from '../../common/analytics/server-events.service';
import { AuditService } from '../../common/audit/audit.service';
import { sha256Hex } from '../../common/crypto';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import { SecretBox } from '../../common/secret-box';
import { newTotpSecret, otpauthUri, base32Encode, verifyTotp } from '../../common/totp';
import { ENV, type Env } from '../../config/env';
import { DB } from '../../infra/infra.module';
import { violatesPasswordPolicy } from './password-policy';
import { MAX_MFA_ATTEMPTS, STAFF_IDLE_MS, StaffSessionService } from './staff-session.service';

const MAX_FAILURES = 5;
const LOCK_MIN = 15;
const ISSUER = 'Tatva';

type StaffRow = typeof schema.staff.$inferSelect;
type Outcome<T> = { ok: true; value: T } | { ok: false; error: ApiError };

/**
 * Staff sign-in (08 §4.2): password (Argon2id) → challenge → TOTP, or enrolment for a new
 * authenticator. Failures are committed before the error is returned, so counters and locks
 * survive the failed request. Audit rows for these endpoints carry fixed reasons (08 §4.1.6).
 */
@Injectable()
export class StaffAuthService {
  private readonly box: SecretBox;
  private dummyHash: Promise<string> | null = null;

  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(ENV) env: Env,
    private readonly sessions: StaffSessionService,
    private readonly audit: AuditService,
    private readonly events: ServerEventsService,
  ) {
    this.box = new SecretBox(
      Buffer.from(env.STAFF_SECRET_KEY, 'base64'),
      env.STAFF_SECRET_KEY_VERSION,
    );
  }

  async login(
    email: string,
    password: string,
    ip?: string,
    userAgent?: string,
  ): Promise<AdminChallenge> {
    const outcome = await this.db.db.transaction(async (tx): Promise<Outcome<AdminChallenge>> => {
      const [staff] = await tx
        .select()
        .from(schema.staff)
        .where(eq(schema.staff.email, email))
        .for('update');
      if (!staff || staff.status === 'disabled' || !staff.passwordHash) {
        // Same work and the same answer whether or not the account exists.
        await argon2.verify(await this.dummy(), password).catch(() => false);
        await this.audit.write(tx, {
          actor: { actorType: 'system' },
          action: 'staff.login_password_failed',
          entityType: 'staff',
          entityId: staff?.id ?? null,
          after: { outcome: staff ? 'not_allowed' : 'unknown_account' },
          ip,
          userAgent,
        });
        return {
          ok: false,
          error: new ApiError('INVALID_CREDENTIALS', {}, 'Email or password is incorrect.'),
        };
      }
      const locked = this.lockedFor(staff);
      if (locked) return { ok: false, error: locked };
      if (!(await argon2.verify(staff.passwordHash, password))) {
        return {
          ok: false,
          error: await this.recordFailure(tx, staff, 'staff.login_password_failed', ip, userAgent),
        };
      }
      await tx
        .update(schema.staff)
        .set({ failedLogins: 0, lockedUntil: null })
        .where(eq(schema.staff.id, staff.id));
      const challenge = await this.sessions.createChallenge(tx, staff.id, ip, userAgent);
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.id, reason: 'sign-in' },
        action: 'staff.login_password',
        entityType: 'staff',
        entityId: staff.id,
        after: { failed_logins: 0 },
        ip,
        userAgent,
      });
      return { ok: true, value: this.challengeBody(challenge, staff) };
    });
    if (!outcome.ok) throw outcome.error;
    return outcome.value;
  }

  async verifyCode(challengeId: string, code: string): Promise<{ token: string; me: AdminMe }> {
    return this.completeWithCode(challengeId, code, 'login');
  }

  async startEnrolment(challengeId: string): Promise<AdminEnrolment> {
    return this.db.db.transaction(async (tx) => {
      const challenge = await this.sessions.liveChallenge(tx, challengeId);
      const [staff] = await tx
        .select()
        .from(schema.staff)
        .where(eq(schema.staff.id, challenge.staffId))
        .for('update');
      if (!staff) throw new ApiError('CHALLENGE_EXPIRED');
      if (staff.totpEnrolledAt) throw new ApiError('INVALID_STATE', { reason: 'already_enrolled' });
      const secret = newTotpSecret();
      await tx
        .update(schema.staff)
        .set({
          totpSecretEncrypted: this.box.seal(secret),
          totpKeyVersion: this.box.version,
          totpLastStep: null,
        })
        .where(eq(schema.staff.id, staff.id));
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staff.id, reason: '2fa enrolment' },
        action: 'staff.2fa_setup_started',
        entityType: 'staff',
        entityId: staff.id,
        after: { enrolled: false },
      });
      return {
        otpauth_uri: otpauthUri(secret, ISSUER, staff.email),
        secret_base32: base32Encode(secret),
        issuer: ISSUER,
        account_label: staff.email,
      };
    });
  }

  async confirmEnrolment(
    challengeId: string,
    code: string,
  ): Promise<{ token: string; me: AdminMe }> {
    return this.completeWithCode(challengeId, code, 'enrol');
  }

  async setPassword(
    token: string,
    password: string,
    ip?: string,
    userAgent?: string,
  ): Promise<AdminChallenge> {
    return this.db.db.transaction(async (tx) => {
      const [staff] = await tx
        .select()
        .from(schema.staff)
        .where(eq(schema.staff.inviteTokenHash, sha256Hex(token)))
        .for('update');
      if (
        !staff ||
        staff.status === 'disabled' ||
        !staff.inviteExpiresAt ||
        staff.inviteExpiresAt.getTime() <= Date.now()
      ) {
        throw new ApiError('INVITE_INVALID');
      }
      if (violatesPasswordPolicy(password, staff.email)) {
        throw new ApiError('VALIDATION_FAILED', {
          fields: [{ path: 'password', rule: 'password_policy' }],
        });
      }
      const passwordHash = await argon2.hash(password, { type: argon2.argon2id });
      await tx
        .update(schema.staff)
        .set({
          passwordHash,
          inviteTokenHash: null,
          inviteExpiresAt: null,
          failedLogins: 0,
          lockedUntil: null,
        })
        .where(eq(schema.staff.id, staff.id));
      const reset = staff.status === 'active';
      await this.audit.write(tx, {
        actor: {
          actorType: 'staff',
          actorId: staff.id,
          reason: reset ? 'password reset' : 'invite acceptance',
        },
        action: reset ? 'staff.password_reset_completed' : 'staff.invite_accepted',
        entityType: 'staff',
        entityId: staff.id,
        after: { password_set: true },
        ip,
        userAgent,
      });
      await this.sessions.revokeAll(staff.id, tx);
      const challenge = await this.sessions.createChallenge(tx, staff.id, ip, userAgent);
      return this.challengeBody(challenge, staff);
    });
  }

  async me(staffId: string, session: { expiresAt: Date; idleExpiresAt: Date }): Promise<AdminMe> {
    const [staff] = await this.db.db
      .select()
      .from(schema.staff)
      .where(eq(schema.staff.id, staffId));
    if (!staff) throw new ApiError('SESSION_EXPIRED');
    return this.adminMe(staff, session.expiresAt, session.idleExpiresAt);
  }

  async logout(staffId: string, sessionId: string): Promise<void> {
    await this.db.db.transaction(async (tx) => {
      await this.sessions.revoke(sessionId, tx);
      await this.audit.write(tx, {
        actor: { actorType: 'staff', actorId: staffId, reason: 'sign-out' },
        action: 'staff.logout',
        entityType: 'staff_session',
        entityId: sessionId,
      });
    });
  }

  private async completeWithCode(
    challengeId: string,
    code: string,
    mode: 'login' | 'enrol',
  ): Promise<{ token: string; me: AdminMe }> {
    const outcome = await this.db.db.transaction(
      async (tx): Promise<Outcome<{ token: string; me: AdminMe }>> => {
        const challenge = await this.sessions.liveChallenge(tx, challengeId);
        const [staff] = await tx
          .select()
          .from(schema.staff)
          .where(eq(schema.staff.id, challenge.staffId))
          .for('update');
        if (!staff || staff.status === 'disabled')
          return { ok: false, error: new ApiError('CHALLENGE_EXPIRED') };
        const locked = this.lockedFor(staff);
        if (locked) return { ok: false, error: locked };
        if (mode === 'login' && !staff.totpEnrolledAt)
          return { ok: false, error: new ApiError('TOTP_ENROLMENT_REQUIRED') };
        if (mode === 'enrol' && staff.totpEnrolledAt)
          return {
            ok: false,
            error: new ApiError('INVALID_STATE', { reason: 'already_enrolled' }),
          };
        if (!staff.totpSecretEncrypted)
          return {
            ok: false,
            error: new ApiError('INVALID_STATE', { reason: 'no_pending_secret' }),
          };

        const secret = this.box.open(staff.totpSecretEncrypted);
        const step = verifyTotp(
          secret,
          code,
          staff.totpLastStep === null ? null : Number(staff.totpLastStep),
        );
        if (step === null) {
          const attempts = await this.sessions.countFailedCode(tx, challenge.id);
          const failure = await this.recordFailure(
            tx,
            staff,
            mode === 'login' ? 'staff.login_2fa_failed' : 'staff.2fa_enrol_failed',
          );
          if (failure.code === 'STAFF_LOCKED') return { ok: false, error: failure };
          return {
            ok: false,
            error: new ApiError('TOTP_INVALID', {
              attempts_left: Math.max(0, MAX_MFA_ATTEMPTS - attempts),
            }),
          };
        }

        const activate = mode === 'enrol' && staff.status === 'invited';
        await tx
          .update(schema.staff)
          .set({
            totpLastStep: step,
            lastLoginAt: sql`now()`,
            failedLogins: 0,
            lockedUntil: null,
            ...(mode === 'enrol'
              ? { totpEnrolledAt: sql`now()`, inviteTokenHash: null, inviteExpiresAt: null }
              : {}),
            ...(activate ? { status: 'active' as const } : {}),
          })
          .where(eq(schema.staff.id, staff.id));
        const session = await this.sessions.complete(tx, challenge.id);
        const reason = mode === 'enrol' ? '2fa enrolment' : 'sign-in';
        await this.audit.write(tx, {
          actor: { actorType: 'staff', actorId: staff.id, reason },
          action: mode === 'enrol' ? 'staff.2fa_enrolled' : 'staff.login_2fa',
          entityType: 'staff',
          entityId: staff.id,
          after: mode === 'enrol' ? { enrolled: true } : { session_id: challenge.id },
        });
        if (activate) {
          await this.audit.write(tx, {
            actor: { actorType: 'staff', actorId: staff.id, reason },
            action: 'staff.activate',
            entityType: 'staff',
            entityId: staff.id,
            before: { status: 'invited' },
            after: { status: 'active' },
          });
        }
        // 13 §2.3.10 (P15 7.8): every completed sign-in, staff actor, never forwarded.
        await this.events.write(tx, { staffId: staff.id }, 'admin_login', {
          is_first_2fa_enrolment: mode === 'enrol',
        });
        const [fresh] = await tx.select().from(schema.staff).where(eq(schema.staff.id, staff.id));
        const idle = new Date(Math.min(Date.now() + STAFF_IDLE_MS, session.expiresAt.getTime()));
        return {
          ok: true,
          value: { token: session.token, me: this.adminMe(fresh!, session.expiresAt, idle) },
        };
      },
    );
    if (!outcome.ok) throw outcome.error;
    return outcome.value;
  }

  /** Counts a failed password or code; the fifth in a row locks the account for 15 minutes (08 §4.1.4). */
  private async recordFailure(
    tx: Tx,
    staff: StaffRow,
    action: string,
    ip?: string,
    userAgent?: string,
  ): Promise<ApiError> {
    const failures = staff.failedLogins + 1;
    const lock = failures >= MAX_FAILURES;
    await tx
      .update(schema.staff)
      .set({
        failedLogins: lock ? 0 : failures,
        lockedUntil: lock ? sql`now() + make_interval(mins => ${LOCK_MIN})` : staff.lockedUntil,
      })
      .where(eq(schema.staff.id, staff.id));
    await this.audit.write(tx, {
      actor: { actorType: 'staff', actorId: staff.id, reason: 'sign-in' },
      action,
      entityType: 'staff',
      entityId: staff.id,
      before: { failed_logins: staff.failedLogins },
      after: lock ? { failed_logins: failures, locked_min: LOCK_MIN } : { failed_logins: failures },
      ip,
      userAgent,
    });
    return lock
      ? new ApiError('STAFF_LOCKED', { retry_after_s: LOCK_MIN * 60 })
      : new ApiError('INVALID_CREDENTIALS', {}, 'Email or password is incorrect.');
  }

  private lockedFor(staff: StaffRow): ApiError | null {
    if (staff.lockedUntil && staff.lockedUntil.getTime() > Date.now()) {
      return new ApiError('STAFF_LOCKED', {
        retry_after_s: Math.ceil((staff.lockedUntil.getTime() - Date.now()) / 1000),
      });
    }
    return null;
  }

  private challengeBody(
    challenge: { id: string; expiresAt: Date },
    staff: StaffRow,
  ): AdminChallenge {
    return {
      needs_2fa: true,
      challenge_id: challenge.id,
      enrolment_required: staff.totpEnrolledAt === null,
      challenge_expires_at: challenge.expiresAt.toISOString(),
    };
  }

  private adminMe(staff: StaffRow, expiresAt: Date, idleExpiresAt: Date): AdminMe {
    return {
      id: staff.id,
      name: staff.name,
      email: staff.email,
      role: staff.role,
      status: staff.status,
      totp_enrolled: staff.totpEnrolledAt !== null,
      session_expires_at: expiresAt.toISOString(),
      idle_expires_at: idleExpiresAt.toISOString(),
      // Break-glass grants (staff_access_grants) are deferred with MVP-D-119.
      active_grants: [],
    };
  }

  private dummy(): Promise<string> {
    this.dummyHash ??= argon2.hash('timing-equaliser-not-a-password', { type: argon2.argon2id });
    return this.dummyHash;
  }
}
