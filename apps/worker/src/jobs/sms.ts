/**
 * SMS notices (Scenario 2 W4.06, WP-44): `ntf-sms` sends one delivery row and `ntf-sms-sweep` enqueues
 * rows whose wait is over. The same shape as email (W4.05): one job per row, jobId = delivery id, the
 * row locked for the send, four attempts, dead letters to job_failures.
 *
 * Logs, analytics and job_failures carry the code, delivery id, outcome and attempt only: never the
 * number, the text, a name or a template id.
 */
import {
  channelDecision,
  SMS_CODES,
  SMS_DAILY_CAP_DEFAULT,
  SMS_JOB_DAILY_CAP_DEFAULT,
  smsChannelSettings,
  smsCodesNow,
  smsNoticeCopy,
} from '@tatva/core';
import { SERVER_EVENT_PROPS } from '@tatva/contracts';
import {
  channelFacts,
  channelSentForEntity,
  channelSentToday,
  noticeChannelsSetting,
  noticeStillTrue,
  rateLimitValue,
  smsActorName,
} from '@tatva/db';
import { UnrecoverableError } from 'bullmq';
import type { Sql, TransactionSql } from 'postgres';
import { runnerOf } from '../media/portfolio-hook';
import { safeCode } from '../notify/email/email-sender';
import type { NoticeSmsSender } from '../notify/sms/sms-sender';

export const SMS_JOB = 'ntf-sms';
export const SMS_SWEEP_JOB = 'ntf-sms-sweep';
/** As push and email (0004:46): one attempt and three retries. */
export const SMS_ATTEMPTS = 4;
/** A minute between tries, as email (estimate, D-S2-4605). */
export const SMS_BACKOFF_MS = 60_000;
export const SMS_JOB_OPTIONS = {
  attempts: SMS_ATTEMPTS,
  backoff: { type: 'fixed' as const, delay: SMS_BACKOFF_MS },
  removeOnComplete: { age: 3_600 },
  removeOnFail: { age: 14 * 86_400 },
};

/** The account phone shape SMS goes to (0001: +91 E.164); anything else is never sent to. */
const PHONE = /^\+91[6-9]\d{9}$/;

export type SmsOutcome = 'sent' | 'failed' | 'suppressed' | 'retry' | 'skipped';

export interface SmsJobResult {
  outcome: SmsOutcome;
  reason?: string;
  code?: string;
  attempt?: number;
}

export interface SmsJobDeps {
  sender: NoticeSmsSender;
  /** MSG91_NOTICE_TEMPLATES, parsed at boot. */
  templates: Readonly<Record<string, string>>;
  /** The app link the text carries: the origin of PUBLIC_WEB_URL (D-S2-4604). */
  appLink: string;
}

interface SmsRow {
  id: string;
  status: string;
  attempts: number;
  notification_id: string;
  user_id: string | null;
  actor_user_id: string | null;
  event_code: string;
  deep_link: string | null;
  entity_type: string | null;
  entity_id: string | null;
  read: boolean;
  to: string | null;
}

/** A provider failure that ends the job for good; the code names a provider word only. */
export function finalSmsError(reason: string): UnrecoverableError {
  const err = new UnrecoverableError(`sms failed: ${reason}`);
  Object.assign(err, {
    code: `SMS_${reason.toUpperCase().replace(/[^A-Z0-9_]/g, '_')}`.slice(0, 60),
  });
  return err;
}

async function sentEvent(
  tx: TransactionSql,
  d: SmsRow,
  outcome: 'sent' | 'failed' | 'suppressed' | 'retry',
  attempt: number,
): Promise<void> {
  const props = SERVER_EVENT_PROPS.notification_sent.parse({
    notification_id: d.notification_id,
    notification_key: d.event_code,
    channel: 'sms',
    outcome,
    attempt_number: attempt,
  });
  await tx`
    INSERT INTO analytics_events (event_id, name, schema_version, source, actor_type, user_id,
                                  entity_id, props, occurred_at, forward_state)
    VALUES (gen_random_uuid(), 'notification_sent', 1, 'server', 'system', ${d.user_id},
            ${d.notification_id}, ${JSON.stringify(props)}::jsonb, now(), 'never')`;
}

/**
 * Sends one SMS row. Every check is made again here (W4.06 section D): the code is still an SMS code
 * with a template id, the recipient is active, no block, the group's SMS preference and consent, the
 * account phone, the notice not yet read in the app, what it says still true, and the daily caps per
 * person and per job. Any miss ends the row `suppressed` with the reason. A retryable provider failure
 * throws after the row is updated, so BullMQ tries again; a permanent one (and the last retryable
 * one) ends it `failed` and throws UnrecoverableError, which lands a job_failures row.
 */
export async function runSmsDelivery(
  sql: Sql,
  deps: SmsJobDeps,
  deliveryId: string,
): Promise<SmsJobResult> {
  const result = await sql.begin(async (tx): Promise<SmsJobResult> => {
    const [d] = await tx<SmsRow[]>`
      SELECT d.id, d.status::text AS status, d.attempts, n.id AS notification_id, n.user_id,
             n.actor_user_id, n.event_code, n.deep_link, n.entity_type, n.entity_id,
             n.read_at IS NOT NULL AS read, u.phone AS to
        FROM notification_deliveries d
        JOIN notifications n ON n.id = d.notification_id
        LEFT JOIN users u ON u.id = n.user_id
       WHERE d.id = ${deliveryId} AND d.channel = 'sms'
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
    const entry = SMS_CODES[d.event_code];
    const codes = smsCodesNow(smsChannelSettings(await noticeChannelsSetting(run)), deps.templates);
    const facts = entry
      ? await channelFacts(run, 'sms', d.user_id, d.actor_user_id, entry.group)
      : null;
    let capReached = false;
    if (facts) {
      const perPerson = await rateLimitValue(run, 'sms_notice_per_day', SMS_DAILY_CAP_DEFAULT);
      capReached = (await channelSentToday(run, 'sms', d.user_id)) >= perPerson;
      if (!capReached && d.entity_type && d.entity_id) {
        const perJob = await rateLimitValue(
          run,
          'sms_notice_per_job_day',
          SMS_JOB_DAILY_CAP_DEFAULT,
        );
        capReached = (await channelSentForEntity(run, 'sms', d.entity_type, d.entity_id)) >= perJob;
      }
    }
    const decision = facts
      ? channelDecision({
          channel: 'sms',
          code: d.event_code,
          codeAllowed: codes.has(d.event_code),
          recipientState: facts.state,
          blocked: facts.blocked,
          groupEnabled: facts.groupEnabled,
          consented: facts.consented,
          addressReady: facts.addressReady && PHONE.test(d.to ?? ''),
          read: d.read,
          stillTrue: await noticeStillTrue(run, {
            code: d.event_code,
            entityType: d.entity_type,
            entityId: d.entity_id,
            deepLink: d.deep_link,
          }),
          capReached,
        })
      : 'not_on_channel';
    if (decision !== 'send') {
      await end('suppressed', decision);
      return { ...base, outcome: 'suppressed', reason: decision };
    }
    if (deps.sender.name === 'disabled') {
      await end('suppressed', 'provider_disabled');
      return { ...base, outcome: 'suppressed', reason: 'provider_disabled' };
    }
    const templateId = deps.templates[d.event_code];
    const copy = smsNoticeCopy({
      code: d.event_code,
      name: await smsActorName(run, d.event_code, d.actor_user_id),
      appLink: deps.appLink,
    });
    if (!copy || !templateId) {
      await end('suppressed', 'not_on_channel');
      return { ...base, outcome: 'suppressed', reason: 'not_on_channel' };
    }

    let answer;
    try {
      answer = await deps.sender.send({ to: d.to!, templateId, vars: copy.vars, text: copy.text });
    } catch {
      answer = { ok: false as const, kind: 'retryable' as const, code: 'network_error' };
    }
    if (answer.ok) {
      // A missing or odd request id is stored as null, never a shared placeholder: the delivery
      // report then simply finds no row (D-S2-4607).
      await end('sent', null, answer.providerRef);
      return { ...base, outcome: 'sent' };
    }
    const reason = safeCode(answer.code);
    if (answer.kind === 'retryable' && attempt < SMS_ATTEMPTS) {
      await tx`
        UPDATE notification_deliveries
           SET attempts = ${attempt}, reason_code = ${reason},
               next_attempt_at = now() + make_interval(secs => ${SMS_BACKOFF_MS / 1000})
         WHERE id = ${d.id}`;
      await sentEvent(tx, d, 'retry', attempt);
      return { ...base, outcome: 'retry', reason };
    }
    await end('failed', reason);
    return { ...base, outcome: 'failed', reason };
  });
  if (result.outcome === 'retry') throw new Error(`sms retry: ${result.reason}`);
  if (result.outcome === 'failed') throw finalSmsError(result.reason ?? 'provider_error');
  return result;
}
