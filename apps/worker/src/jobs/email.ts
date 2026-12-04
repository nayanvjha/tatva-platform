/**
 * Email notices (Scenario 2 W4.05, WP-44): `ntf-email` sends one delivery row, `ntf-email-sweep`
 * enqueues rows whose wait is over, and `ntf-email-verify` mails a verification code. Same shape as
 * push (one job per row, jobId = delivery id, the row locked for the send, four attempts, dead
 * letters to job_failures), and the same channel plumbing W4.06 uses for SMS.
 *
 * Logs, analytics and job_failures carry the code, delivery id or person id, outcome and attempt
 * only: never the address, a subject, a body or a verification code.
 */
import { createHash, randomInt } from 'node:crypto';
import {
  channelDecision,
  EMAIL_ADDRESS_FAILURES,
  EMAIL_CODES,
  EMAIL_DAILY_CAP_DEFAULT,
  EMAIL_TOKEN_ALPHABET,
  EMAIL_TOKEN_LENGTH,
  emailChannelSettings,
  emailNoticeCopy,
  emailVerificationCopy,
} from '@tatva/core';
import { SERVER_EVENT_PROPS } from '@tatva/contracts';
import {
  channelFacts,
  channelSentToday,
  type NoticeChannel,
  noticeChannelsSetting,
  noticeStillTrue,
  rateLimitValue,
} from '@tatva/db';
import type { EmailVerifyData } from '@tatva/storage';
import { UnrecoverableError, type Queue } from 'bullmq';
import type { Sql, TransactionSql } from 'postgres';
import { runnerOf } from '../media/portfolio-hook';
import { safeCode, type EmailSender } from '../notify/email/email-sender';

export const EMAIL_JOB = 'ntf-email';
export const EMAIL_SWEEP_JOB = 'ntf-email-sweep';
/** As push (11 §3.4, 0004:46): one attempt and three retries. */
export const EMAIL_ATTEMPTS = 4;
/** A minute between tries: providers ask for longer waits than Expo (estimate, D-S2-4505). */
export const EMAIL_BACKOFF_MS = 60_000;
export const EMAIL_JOB_OPTIONS = {
  attempts: EMAIL_ATTEMPTS,
  backoff: { type: 'fixed' as const, delay: EMAIL_BACKOFF_MS },
  removeOnComplete: { age: 3_600 },
  removeOnFail: { age: 14 * 86_400 },
};

export type EmailOutcome = 'sent' | 'failed' | 'suppressed' | 'retry' | 'skipped';

export interface EmailJobResult {
  outcome: EmailOutcome;
  /** The reason written on the row (suppression reason or provider code). */
  reason?: string;
  code?: string;
  attempt?: number;
}

interface EmailRow {
  id: string;
  status: string;
  attempts: number;
  notification_id: string;
  user_id: string | null;
  actor_user_id: string | null;
  event_code: string;
  title: string;
  deep_link: string | null;
  entity_type: string | null;
  entity_id: string | null;
  read: boolean;
  to: string | null;
}

/**
 * A provider failure that ends the job for good. The message and code name the provider word only
 * (never an address), since `onFinalFailure` hands the error to Sentry and job_failures keeps the
 * code. BullMQ stops retrying on this class.
 */
export function finalEmailError(reason: string): UnrecoverableError {
  const err = new UnrecoverableError(`email failed: ${reason}`);
  Object.assign(err, {
    code: `EMAIL_${reason.toUpperCase().replace(/[^A-Z0-9_]/g, '_')}`.slice(0, 60),
  });
  return err;
}

async function sentEvent(
  tx: TransactionSql,
  d: EmailRow,
  outcome: 'sent' | 'failed' | 'suppressed' | 'retry',
  attempt: number,
): Promise<void> {
  const props = SERVER_EVENT_PROPS.notification_sent.parse({
    notification_id: d.notification_id,
    notification_key: d.event_code,
    channel: 'email',
    outcome,
    attempt_number: attempt,
  });
  // A system event about the recipient's notice (13 line 337); never forwarded, never the address.
  await tx`
    INSERT INTO analytics_events (event_id, name, schema_version, source, actor_type, user_id,
                                  entity_id, props, occurred_at, forward_state)
    VALUES (gen_random_uuid(), 'notification_sent', 1, 'server', 'system', ${d.user_id},
            ${d.notification_id}, ${JSON.stringify(props)}::jsonb, now(), 'never')`;
}

/**
 * Sends one email row. Every check is made again here (W4.05 section D): the code still goes by
 * email, the recipient is active, no block, the group's email preference and consent, a verified
 * address, the notice not yet read in the app, what it says still true, and the daily cap. Any miss
 * ends the row `suppressed` with the reason. A retryable provider failure throws after the row is
 * updated, so BullMQ tries again; a permanent one (and the last retryable one) ends it `failed` and
 * throws UnrecoverableError, which lands a job_failures row (AC-08). A bad or bouncing address also
 * goes back to unverified, so nothing more is mailed to it until it is verified again.
 */
export async function runEmailDelivery(
  sql: Sql,
  sender: EmailSender,
  deliveryId: string,
): Promise<EmailJobResult> {
  const result = await sql.begin(async (tx): Promise<EmailJobResult> => {
    const [d] = await tx<EmailRow[]>`
      SELECT d.id, d.status::text AS status, d.attempts, n.id AS notification_id, n.user_id,
             n.actor_user_id, n.event_code, n.title, n.deep_link, n.entity_type, n.entity_id,
             n.read_at IS NOT NULL AS read, u.email::text AS to
        FROM notification_deliveries d
        JOIN notifications n ON n.id = d.notification_id
        LEFT JOIN users u ON u.id = n.user_id
       WHERE d.id = ${deliveryId} AND d.channel = 'email'
         FOR UPDATE OF d SKIP LOCKED`;
    if (!d || d.status !== 'queued' || !d.user_id) return { outcome: 'skipped' };
    const attempt = d.attempts + 1;
    const base = { code: d.event_code, attempt };

    const end = async (
      status: 'sent' | 'failed' | 'suppressed',
      reason: string | null,
      ref: string | null = null,
    ) => {
      await tx`
        UPDATE notification_deliveries
           SET status = ${status}::delivery_status, attempts = ${attempt}, reason_code = ${reason},
               provider_ref = ${ref}, next_attempt_at = NULL,
               sent_at = CASE WHEN ${status} = 'sent' THEN now() ELSE sent_at END
         WHERE id = ${d.id}`;
      await sentEvent(tx, d, status, attempt);
    };

    const run = runnerOf(tx);
    const entry = EMAIL_CODES[d.event_code];
    const settings = emailChannelSettings(await noticeChannelsSetting(run));
    const facts = entry
      ? await channelFacts(run, 'email', d.user_id, d.actor_user_id, entry.group)
      : null;
    const decision = facts
      ? channelDecision({
          channel: 'email',
          code: d.event_code,
          codeAllowed: settings.codes.has(d.event_code),
          recipientState: facts.state,
          blocked: facts.blocked,
          groupEnabled: facts.groupEnabled,
          consented: facts.consented,
          addressReady: facts.addressReady && Boolean(d.to),
          read: d.read,
          stillTrue: await noticeStillTrue(run, {
            code: d.event_code,
            entityType: d.entity_type,
            entityId: d.entity_id,
            deepLink: d.deep_link,
          }),
          capReached:
            (await channelSentToday(run, 'email', d.user_id)) >=
            (await rateLimitValue(run, 'email_notice_per_day', EMAIL_DAILY_CAP_DEFAULT)),
        })
      : 'not_on_channel';
    if (decision !== 'send') {
      await end('suppressed', decision);
      return { ...base, outcome: 'suppressed', reason: decision };
    }
    if (sender.name === 'disabled') {
      await end('suppressed', 'provider_disabled');
      return { ...base, outcome: 'suppressed', reason: 'provider_disabled' };
    }
    const copy = emailNoticeCopy({ code: d.event_code, title: d.title, deepLink: d.deep_link });
    if (!copy) {
      await end('suppressed', 'not_on_channel');
      return { ...base, outcome: 'suppressed', reason: 'not_on_channel' };
    }

    let answer;
    try {
      answer = await sender.send({
        to: d.to!,
        subject: copy.subject,
        text: copy.text,
        idempotencyKey: `ntf-email:${d.id}`,
      });
    } catch {
      answer = { ok: false as const, kind: 'retryable' as const, code: 'network_error' };
    }
    if (answer.ok) {
      await end('sent', null, safeCode(answer.providerRef));
      return { ...base, outcome: 'sent' };
    }
    const reason = safeCode(answer.code);
    if (answer.kind === 'retryable' && attempt < EMAIL_ATTEMPTS) {
      await tx`
        UPDATE notification_deliveries
           SET attempts = ${attempt}, reason_code = ${reason},
               next_attempt_at = now() + make_interval(secs => ${EMAIL_BACKOFF_MS / 1000})
         WHERE id = ${d.id}`;
      await sentEvent(tx, d, 'retry', attempt);
      return { ...base, outcome: 'retry', reason };
    }
    await end('failed', reason);
    if (answer.kind === 'permanent' && EMAIL_ADDRESS_FAILURES.has(reason)) {
      // Stop further mail to this address until it is verified again (the address is compared in
      // SQL only, so a change since the send keeps the new one).
      await tx`
        UPDATE users SET email_verified_at = NULL
         WHERE id = ${d.user_id} AND email = ${d.to}::citext`;
    }
    return { ...base, outcome: 'failed', reason };
  });
  if (result.outcome === 'retry') throw new Error(`email retry: ${result.reason}`);
  if (result.outcome === 'failed') throw finalEmailError(result.reason ?? 'provider_error');
  return result;
}

/** Queued rows of an address-based channel whose wait is over (the sweeper). */
export async function dueChannelIds(
  sql: Sql,
  channel: NoticeChannel,
  limit = 500,
): Promise<string[]> {
  const rows = await sql<{ id: string }[]>`
    SELECT id FROM notification_deliveries
     WHERE status = 'queued' AND channel = ${channel}::notification_channel
       AND next_attempt_at <= now()
     ORDER BY next_attempt_at LIMIT ${limit}`;
  return rows.map((r) => r.id);
}

/**
 * One job per row, jobId = delivery id, as `enqueuePush`: a sweep never queues a row twice, and a
 * finished job left under that id is removed first so a row still queued can go again.
 */
export async function enqueueDeliveries(
  queue: Queue,
  name: string,
  ids: string[],
  options: object = EMAIL_JOB_OPTIONS,
): Promise<number> {
  let added = 0;
  for (const id of ids) {
    const existing = await queue.getJob(id);
    if (existing) {
      const state = await existing.getState();
      if (state !== 'completed' && state !== 'failed') continue;
      await existing.remove();
    }
    await queue.add(name, { deliveryId: id }, { ...options, jobId: id });
    added += 1;
  }
  return added;
}

/** A code from the unambiguous alphabet (no 0, O, 1, I), uniform per character. */
export function mintEmailToken(): string {
  let out = '';
  for (let i = 0; i < EMAIL_TOKEN_LENGTH; i++) {
    out += EMAIL_TOKEN_ALPHABET[randomInt(EMAIL_TOKEN_ALPHABET.length)];
  }
  return out;
}

export const emailTokenHash = (token: string) => createHash('sha256').update(token).digest('hex');

/**
 * The verification mail (W4.05, D-S2-4506). The API set the address and a placeholder hash, and
 * queued this job with the person's id and that placeholder. Here the code is minted, mailed, and
 * only after the provider takes it is its hash stored (a retry mints a new code; the old one was
 * never delivered). A job whose placeholder is gone (a newer request, or already verified) does
 * nothing. The code and address never leave this function except in the mail itself.
 */
export async function runEmailVerify(
  sql: Sql,
  sender: EmailSender,
  data: EmailVerifyData,
): Promise<EmailJobResult> {
  const result = await sql.begin(async (tx): Promise<EmailJobResult> => {
    const [u] = await tx<{ to: string | null; verified: boolean; hash: string | null }[]>`
      SELECT email::text AS to, email_verified_at IS NOT NULL AS verified,
             email_verification_token_hash AS hash
        FROM users WHERE id = ${data.userId} FOR UPDATE`;
    if (!u?.to || u.verified || u.hash !== data.marker) return { outcome: 'skipped' };
    if (sender.name === 'disabled') return { outcome: 'suppressed', reason: 'provider_disabled' };
    const hours = emailChannelSettings(await noticeChannelsSetting(runnerOf(tx))).verifyTokenHours;
    const token = mintEmailToken();
    const copy = emailVerificationCopy(token, hours);
    let answer;
    try {
      answer = await sender.send({
        to: u.to,
        subject: copy.subject,
        text: copy.text,
        idempotencyKey: `email-verify:${data.userId}:${data.marker.slice(0, 16)}`,
      });
    } catch {
      answer = { ok: false as const, kind: 'retryable' as const, code: 'network_error' };
    }
    if (answer.ok) {
      await tx`
        UPDATE users SET email_verification_token_hash = ${emailTokenHash(token)},
                         email_verification_expires_at = now() + make_interval(hours => ${hours})
         WHERE id = ${data.userId}`;
      return { outcome: 'sent' };
    }
    const reason = safeCode(answer.code);
    if (answer.kind === 'retryable') return { outcome: 'retry', reason };
    // A permanent failure: no live code, so A-19 offers a new one (the address may be wrong).
    await tx`
      UPDATE users SET email_verification_token_hash = NULL, email_verification_expires_at = NULL
       WHERE id = ${data.userId}`;
    return { outcome: 'failed', reason };
  });
  if (result.outcome === 'retry') throw new Error(`email retry: ${result.reason}`);
  if (result.outcome === 'failed') throw finalEmailError(result.reason ?? 'provider_error');
  return result;
}
