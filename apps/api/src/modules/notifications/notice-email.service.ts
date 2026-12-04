import { createHash, randomBytes } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { NoticeEmail } from '@tatva/contracts';
import { EMAIL_ADDRESS_FAILURES, emailChannelSettings, normalizeEmailToken } from '@tatva/core';
import type { DbHandle } from '@tatva/db';
import { EMAIL_VERIFY_JOB, emailVerifyJobId, type EmailVerifyData } from '@tatva/storage';
import type { Queue } from 'bullmq';
import { sql } from 'drizzle-orm';
import { ApiError } from '../../common/errors/api-error';
import { ENV, type Env } from '../../config/env';
import { DB, NOTIFICATION_JOBS } from '../../infra/infra.module';

/** The stored form of a verification code: its SHA-256 (0001 `users_email_token_ck`). */
export const emailTokenHash = (token: string) => createHash('sha256').update(token).digest('hex');

const ADDRESS_FAILURES = sql`(${sql.join(
  [...EMAIL_ADDRESS_FAILURES].map((r) => sql`${r}`),
  sql`, `,
)})`;

/**
 * The member's own email for notices (Scenario 2 W4.05): set it, verify it with the mailed code, and
 * read its state for A-19. The address is only ever returned to its owner and is never written to a
 * log, an analytics event or a job (the verification job carries the person's id only; the worker
 * mints the code and mails it, D-S2-4506).
 */
@Injectable()
export class NoticeEmailService {
  /** D-S2-4502: the same EMAIL_PROVIDER as the worker; `disabled` hides email everywhere. */
  readonly on: boolean;

  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(ENV) env: Env,
    @Inject(NOTIFICATION_JOBS) private readonly jobs: Queue<EmailVerifyData>,
  ) {
    this.on = env.EMAIL_PROVIDER !== 'disabled';
  }

  /**
   * `pending` while a code is live, `problem` when the last notice email bounced (the worker cleared
   * the verification), `expired` when nothing is live, `verified`, or `none`.
   */
  async state(userId: string): Promise<NoticeEmail> {
    const [row] = (await this.db.db.execute(sql`
      SELECT u.email::text AS email, u.email_verified_at IS NOT NULL AS verified,
             coalesce(u.email_verification_expires_at > now(), false) AS live,
             coalesce((SELECT d.status = 'failed' AND d.reason_code IN ${ADDRESS_FAILURES}
                         FROM notification_deliveries d JOIN notifications n ON n.id = d.notification_id
                        WHERE n.user_id = u.id AND d.channel = 'email' AND d.status <> 'queued'
                        ORDER BY d.updated_at DESC, d.id DESC LIMIT 1), false) AS bounced
        FROM users u WHERE u.id = ${userId}`)) as unknown as {
      email: string | null;
      verified: boolean;
      live: boolean;
      bounced: boolean;
    }[];
    if (!row?.email) return { address: null, status: 'none' };
    const status = row.verified
      ? 'verified'
      : row.live
        ? 'pending'
        : row.bounced
          ? 'problem'
          : 'expired';
    return { address: row.email, status };
  }

  /**
   * `PUT /me/email`. A new address replaces the old one and is unverified until its code comes
   * back; the same verified address is a no-op. Any earlier code stops working at once: a hash of a
   * value nobody holds marks the address pending until the worker mints and mails the real code;
   * the job names that hash, so a job overtaken by a newer request does nothing (D-S2-4506).
   */
  async set(userId: string, email: string): Promise<NoticeEmail> {
    if (!this.on) throw new ApiError('NOT_FOUND');
    const hours = await this.tokenHours();
    const placeholder = emailTokenHash(randomBytes(32).toString('hex'));
    const [row] = (await this.db.db.execute(sql`
      UPDATE users
         SET email_verified_at = CASE WHEN email = ${email}::citext THEN email_verified_at END,
             email = ${email}::citext,
             email_verification_token_hash =
               CASE WHEN email = ${email}::citext AND email_verified_at IS NOT NULL THEN NULL
                    ELSE ${placeholder} END,
             email_verification_expires_at =
               CASE WHEN email = ${email}::citext AND email_verified_at IS NOT NULL THEN NULL
                    ELSE now() + make_interval(hours => ${hours}) END
       WHERE id = ${userId}
       RETURNING email_verified_at IS NOT NULL AS verified`)) as unknown as {
      verified: boolean;
    }[];
    if (!row) throw new ApiError('NOT_FOUND');
    if (!row.verified) await this.enqueue(userId, placeholder);
    return { address: email, status: row.verified ? 'verified' : 'pending' };
  }

  /** `POST /me/email/verify`: the code as typed or from the link; wrong and expired read the same. */
  async verify(userId: string, token: string): Promise<NoticeEmail> {
    if (!this.on) throw new ApiError('NOT_FOUND');
    const code = normalizeEmailToken(token);
    if (!code) throw new ApiError('VALIDATION_FAILED', { field: 'token' });
    const [row] = (await this.db.db.execute(sql`
      UPDATE users
         SET email_verified_at = now(), email_verification_token_hash = NULL,
             email_verification_expires_at = NULL
       WHERE id = ${userId} AND email IS NOT NULL
         AND email_verification_token_hash = ${emailTokenHash(code)}
         AND email_verification_expires_at > now()
       RETURNING email::text AS email`)) as unknown as { email: string }[];
    if (!row) throw new ApiError('VALIDATION_FAILED', { field: 'token' });
    return { address: row.email, status: 'verified' };
  }

  private async tokenHours(): Promise<number> {
    return (await this.settings()).verifyTokenHours;
  }

  /** `notifications.channels` read fresh (staff may narrow the codes at any time). */
  async settings() {
    const [row] = (await this.db.db.execute(sql`
      SELECT value FROM settings WHERE key = 'notifications.channels'`)) as unknown as {
      value: unknown;
    }[];
    return emailChannelSettings(row?.value ?? null);
  }

  /**
   * One job per placeholder (jobId): a repeat of the same request never mails twice, and a newer
   * request gets its own job while the older one finds its placeholder gone and does nothing.
   */
  private async enqueue(userId: string, marker: string): Promise<void> {
    await this.jobs.add(
      EMAIL_VERIFY_JOB,
      { userId, marker },
      { jobId: emailVerifyJobId(userId, marker) },
    );
  }
}
