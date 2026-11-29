import { Inject, Injectable, Logger } from '@nestjs/common';
import { type OtpRequestAccepted, type StepUpAction } from '@tatva/contracts';
import { normalisePhone } from '@tatva/core';
import { type DbHandle, LIBRARY_HOLDER_PHONE, schema } from '@tatva/db';
import { and, desc, eq, gt, isNull, lt, sql } from 'drizzle-orm';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { AuditService } from '../../common/audit/audit.service';
import { equalHex, hmacHex, randomOtp } from '../../common/crypto';
import { ApiError } from '../../common/errors/api-error';
import { RateLimitService, type Bucket } from '../../common/rate-limit/rate-limit.service';
import { ENV, type Env, productionTestSignInProblem } from '../../config/env';
import { DB } from '../../infra/infra.module';
import { SettingsService } from '../settings/settings.service';
import { SMS_SENDER, type SmsSender } from './sms/sms-sender';

const OtpPolicy = z
  .object({
    ttl_s: z.number().int().positive(),
    resend_after_s: z.number().int().positive(),
    max_attempts: z.number().int().positive(),
    lock_min: z.number().int().positive(),
    per_phone_15min: z.number().int().positive(),
    per_ip_hour: z.number().int().positive(),
  })
  .passthrough();

const RateSettings = z
  .object({
    otp_per_phone_24h: z.number().int().positive(),
    otp_lock_24h_after_locks: z.number().int().positive(),
    otp_verify_fail_per_ip_hour: z.number().int().positive(),
  })
  .passthrough();

type Target =
  | { phone: string; purpose: 'sign_in' }
  | { phone: string; purpose: 'step_up'; userId: string; action: StepUpAction };

export interface VerifiedPhone {
  phone: string;
  challengeId: string;
}

/**
 * Phone one-time codes (08 §2.1, 10 §2.1). The phone is stored only as an HMAC; the code only as
 * HMAC(challenge id, code). New and existing numbers do identical work (REQ-AUTH-007). Every limit
 * on this path fails closed: if Valkey is down the API answers 503 instead of sending unlimited SMS.
 */
@Injectable()
export class OtpService {
  private readonly logger = new Logger(OtpService.name);

  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(ENV) private readonly env: Env,
    @Inject(SMS_SENDER) private readonly sms: SmsSender,
    private readonly limits: RateLimitService,
    private readonly settings: SettingsService,
    private readonly audit: AuditService,
  ) {}

  /** The fixed code for an allow-listed test number (D-P0-01), else null. */
  private testCodeFor(e164: string): string | null {
    const { OTP_TEST_NUMBERS: numbers, OTP_TEST_CODE: code } = this.env;
    if (!code) return null;
    // C-1: production only for allow-listed numbers until the switch's date; it stops by itself.
    if (
      this.env.APP_ENV === 'production' &&
      productionTestSignInProblem(this.env.OTP_TEST_PRODUCTION_UNTIL, Date.now()) !== null
    ) {
      return null;
    }
    return numbers.some((n) => normalisePhone(n) === e164) ? code : null;
  }

  phoneHash(e164: string): string {
    return hmacHex(this.env.OTP_HMAC_KEY, `phone:${e164}`);
  }

  private codeHash(challengeId: string, code: string): string {
    return hmacHex(this.env.OTP_HMAC_KEY, `otp:${challengeId}:${code}`);
  }

  normalise(raw: string): string {
    const phone = normalisePhone(raw);
    if (!phone)
      throw new ApiError('VALIDATION_FAILED', {
        fields: [{ path: 'phone', rule: 'invalid_phone' }],
      });
    return phone;
  }

  async request(rawPhone: string, ip: string | undefined): Promise<OtpRequestAccepted> {
    const phone = this.normalise(rawPhone);
    // The content library holder (D-TC-52) never signs in; its number answers as not a mobile number.
    if (phone === LIBRARY_HOLDER_PHONE) {
      throw new ApiError('VALIDATION_FAILED', {
        fields: [{ path: 'phone', rule: 'invalid_phone' }],
      });
    }
    return this.issue({ phone, purpose: 'sign_in' }, ip);
  }

  /**
   * Step-up code (08 §1.4): sent to the account's own number for one protected action. It lives in
   * the same table with `purpose = step_up`, so it can never sign anyone in, and a sign-in code can
   * never confirm the action. Phone limits (L-1 to L-3, locks) are shared with sign-in.
   */
  async requestStepUp(
    userId: string,
    action: StepUpAction,
    ip: string | undefined,
  ): Promise<OtpRequestAccepted> {
    const [user] = await this.db.db
      .select({ phone: schema.users.phone })
      .from(schema.users)
      .where(eq(schema.users.id, userId));
    if (!user?.phone) throw new ApiError('UNAUTHENTICATED');
    return this.issue({ phone: user.phone, purpose: 'step_up', userId, action }, ip);
  }

  private async issue(target: Target, ip: string | undefined): Promise<OtpRequestAccepted> {
    const { phone } = target;
    const phoneHash = this.phoneHash(phone);
    const policy = await this.settings.get('auth.otp', OtpPolicy);
    const rate = await this.settings.get('limits.rate', RateSettings);

    await this.assertNotLocked(phoneHash);
    await this.strict(
      { id: 'L-1a', limit: 1, windowS: policy.resend_after_s },
      target.purpose === 'sign_in' ? `p:${phoneHash}` : `p:${phoneHash}:${target.action}`,
      'OTP_COOLDOWN',
    );
    await this.strict({ id: 'L-1', limit: policy.per_phone_15min, windowS: 900 }, `p:${phoneHash}`);
    await this.strict(
      { id: 'L-2', limit: policy.per_ip_hour, windowS: 3600 },
      `ip:${ip ?? 'unknown'}`,
    );
    await this.strict(
      { id: 'L-3', limit: rate.otp_per_phone_24h, windowS: 86_400 },
      `p:${phoneHash}`,
    );

    // Test numbers get the fixed test code and no SMS (D-P0-01); it is stored and checked like any code.
    const testCode = this.testCodeFor(phone);
    const code = testCode ?? randomOtp();
    const id = randomUUID();
    await this.db.db.transaction(async (tx) => {
      // A new request supersedes any open challenge for the same phone and purpose (and action).
      await tx
        .update(schema.otpChallenges)
        .set({ consumedAt: sql`now()` })
        .where(and(this.openFor(phoneHash, target), isNull(schema.otpChallenges.consumedAt)));
      await tx.insert(schema.otpChallenges).values({
        id,
        phoneHash,
        purpose: target.purpose,
        userId: target.purpose === 'step_up' ? target.userId : null,
        stepUpAction: target.purpose === 'step_up' ? target.action : null,
        codeHash: this.codeHash(id, code),
        ip: ip ?? null,
        expiresAt: sql`now() + make_interval(secs => ${policy.ttl_s})`,
      });
    });

    if (testCode) {
      await this.db.db
        .update(schema.otpChallenges)
        .set({ smsStatus: 'suppressed' })
        .where(eq(schema.otpChallenges.id, id));
      this.logger.log({ phone_last2: phone.slice(-2) }, 'test number: code issued without SMS');
      if (this.env.APP_ENV === 'production') {
        // C-1: every production use of the test code is on the audit record (no phone, no code).
        await this.db.db.transaction((tx) =>
          this.audit.write(tx, {
            actor: {
              actorType: 'system',
              reason: 'internal test number (OTP_TEST_PRODUCTION_UNTIL)',
            },
            action: 'auth.test_code_issued',
            entityType: 'otp_challenge',
            entityId: id,
            after: { purpose: target.purpose, until: this.env.OTP_TEST_PRODUCTION_UNTIL },
            ip: ip ?? null,
          }),
        );
        this.logger.warn({ phone_last2: phone.slice(-2) }, 'production test sign-in code issued');
      }
      return { resend_after_s: policy.resend_after_s, expires_in_s: policy.ttl_s };
    }
    try {
      const { providerRef } = await this.sms.sendOtp(phone, code, target.purpose);
      await this.db.db
        .update(schema.otpChallenges)
        .set({ smsStatus: 'sent', providerRef })
        .where(eq(schema.otpChallenges.id, id));
    } catch (err) {
      // The answer stays identical (no enumeration); the person can resend after the cooldown.
      this.logger.error(
        { err: err instanceof Error ? err.message : 'unknown' },
        'OTP SMS send failed',
      );
      await this.db.db
        .update(schema.otpChallenges)
        .set({ smsStatus: 'failed' })
        .where(eq(schema.otpChallenges.id, id));
    }
    return { resend_after_s: policy.resend_after_s, expires_in_s: policy.ttl_s };
  }

  /** Verifies and consumes the latest open sign-in code. Throws OTP_* errors on failure. */
  async verify(rawPhone: string, code: string, ip: string | undefined): Promise<VerifiedPhone> {
    const phone = this.normalise(rawPhone);
    const challengeId = await this.consume({ phone, purpose: 'sign_in' }, code, ip);
    return { phone, challengeId };
  }

  /**
   * Verifies and consumes the caller's latest open step-up code for `action` (08 §1.4): same
   * attempt cap, single use, 5-minute expiry and phone lock as sign-in.
   */
  async verifyStepUp(
    userId: string,
    action: StepUpAction,
    code: string,
    ip: string | undefined,
  ): Promise<void> {
    const [user] = await this.db.db
      .select({ phone: schema.users.phone })
      .from(schema.users)
      .where(eq(schema.users.id, userId));
    if (!user?.phone) throw new ApiError('UNAUTHENTICATED');
    await this.consume({ phone: user.phone, purpose: 'step_up', userId, action }, code, ip);
  }

  private openFor(phoneHash: string, target: Target) {
    return target.purpose === 'sign_in'
      ? and(
          eq(schema.otpChallenges.phoneHash, phoneHash),
          eq(schema.otpChallenges.purpose, 'sign_in'),
        )
      : and(
          eq(schema.otpChallenges.userId, target.userId),
          eq(schema.otpChallenges.purpose, 'step_up'),
          eq(schema.otpChallenges.stepUpAction, target.action),
        );
  }

  private async consume(target: Target, code: string, ip: string | undefined): Promise<string> {
    const phoneHash = this.phoneHash(target.phone);
    const policy = await this.settings.get('auth.otp', OtpPolicy);
    const rate = await this.settings.get('limits.rate', RateSettings);

    const ipKey = `otp-verify-fail:${ip ?? 'unknown'}`;
    if ((await this.guarded(() => this.limits.count(ipKey))) >= rate.otp_verify_fail_per_ip_hour) {
      throw new ApiError('RATE_LIMITED', { retry_after_s: 3600 }, undefined, {
        'Retry-After': '3600',
      });
    }
    await this.assertNotLocked(phoneHash);

    const [challenge] = await this.db.db
      .select()
      .from(schema.otpChallenges)
      .where(and(this.openFor(phoneHash, target), isNull(schema.otpChallenges.consumedAt)))
      .orderBy(desc(schema.otpChallenges.createdAt))
      .limit(1);
    if (!challenge || challenge.expiresAt.getTime() <= Date.now())
      throw new ApiError('OTP_EXPIRED');

    // Atomic attempt count before the comparison (fixes D-1): concurrent guesses cannot exceed the cap.
    const [counted] = await this.db.db
      .update(schema.otpChallenges)
      .set({ attempts: sql`${schema.otpChallenges.attempts} + 1` })
      .where(
        and(
          eq(schema.otpChallenges.id, challenge.id),
          lt(schema.otpChallenges.attempts, policy.max_attempts),
          isNull(schema.otpChallenges.consumedAt),
        ),
      )
      .returning({ attempts: schema.otpChallenges.attempts });
    if (!counted) throw new ApiError('OTP_EXPIRED');

    if (!equalHex(this.codeHash(challenge.id, code), challenge.codeHash)) {
      await this.recordFailure(phoneHash, challenge.id, ipKey, policy, rate);
      throw new ApiError('OTP_INVALID', {
        attempts_left: Math.max(0, policy.max_attempts - counted.attempts),
      });
    }

    // Single use (fixes D-5): only one concurrent verify can consume the code.
    const [consumed] = await this.db.db
      .update(schema.otpChallenges)
      .set({ consumedAt: sql`now()` })
      .where(
        and(eq(schema.otpChallenges.id, challenge.id), isNull(schema.otpChallenges.consumedAt)),
      )
      .returning({ id: schema.otpChallenges.id });
    if (!consumed) throw new ApiError('OTP_EXPIRED');
    await this.guarded(() => this.limits.reset(`otp-wrong:${phoneHash}`));
    return challenge.id;
  }

  private async recordFailure(
    phoneHash: string,
    challengeId: string,
    ipKey: string,
    policy: z.infer<typeof OtpPolicy>,
    rate: z.infer<typeof RateSettings>,
  ): Promise<void> {
    await this.guarded(() => this.limits.increment(ipKey, 3600));
    const wrong = await this.guarded(() => this.limits.increment(`otp-wrong:${phoneHash}`, 900));
    if (wrong < policy.max_attempts) return;
    // L-5: lock the phone after 5 wrong codes across challenges in 15 minutes; L-6: 24 h after 3 locks a day.
    const locks = await this.guarded(() => this.limits.increment(`otp-locks:${phoneHash}`, 86_400));
    const minutes = locks >= rate.otp_lock_24h_after_locks ? 24 * 60 : policy.lock_min;
    await this.db.db.transaction(async (tx) => {
      await tx
        .update(schema.otpChallenges)
        .set({
          lockedUntil: sql`now() + make_interval(mins => ${minutes})`,
          consumedAt: sql`coalesce(consumed_at, now())`,
        })
        .where(eq(schema.otpChallenges.id, challengeId));
      await this.audit.write(tx, {
        actor: { actorType: 'system' },
        action: 'auth.otp_locked',
        entityType: 'otp_challenge',
        entityId: challengeId,
        after: { lock_min: minutes },
      });
    });
    await this.guarded(() => this.limits.reset(`otp-wrong:${phoneHash}`));
  }

  private async assertNotLocked(phoneHash: string): Promise<void> {
    const [locked] = await this.db.db
      .select({ until: schema.otpChallenges.lockedUntil })
      .from(schema.otpChallenges)
      .where(
        and(
          eq(schema.otpChallenges.phoneHash, phoneHash),
          gt(schema.otpChallenges.lockedUntil, sql`now()`),
        ),
      )
      .orderBy(desc(schema.otpChallenges.lockedUntil))
      .limit(1);
    if (locked?.until) {
      const retry = Math.max(1, Math.ceil((locked.until.getTime() - Date.now()) / 1000));
      throw new ApiError('OTP_LOCKED', { retry_after_s: retry });
    }
  }

  private async strict(
    bucket: Bucket,
    subject: string,
    code: 'RATE_LIMITED' | 'OTP_COOLDOWN' = 'RATE_LIMITED',
  ) {
    const result = await this.guarded(() => this.limits.consumeStrict(bucket, subject));
    if (!result.allowed) {
      throw new ApiError(code, { retry_after_s: result.retryAfterS }, undefined, {
        'Retry-After': String(result.retryAfterS),
      });
    }
  }

  /** REQ-AUTH-004: when the limits store is down, OTP fails closed. */
  private async guarded<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof ApiError) throw err;
      this.logger.error(
        { err: err instanceof Error ? err.message : 'unknown' },
        'OTP limits store unavailable',
      );
      throw new ApiError('SERVICE_UNAVAILABLE');
    }
  }
}
