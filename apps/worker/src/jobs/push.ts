/**
 * Push delivery (P11.2-2 to P11.2-8, P11-PLAN §6): `ntf-push` sends one delivery row, `ntf-receipts`
 * reads Expo receipts every 15 minutes, `ntf-sweep` re-enqueues rows a wake-up missed. Android and
 * iPhone take the same path; only the payload's transport fields differ (push/payload.ts).
 *
 * Logs carry the code, delivery id, platform, status, attempt and provider error code only: never
 * a title, body, token or name (P11.2-8).
 */
import { PUSH_CODES, pushCopy, pushDecision } from '@tatva/core';
import { SERVER_EVENT_PROPS } from '@tatva/contracts';
import { conversationRead, pushFacts } from '@tatva/db';
import { UnrecoverableError, type Queue } from 'bullmq';
import type { Sql, TransactionSql } from 'postgres';
import { runnerOf } from '../media/portfolio-hook';
import { buildPushMessage, type Priority } from '../push/payload';
import { RETRYABLE, type PushProvider, type PushTicket } from '../push/provider';

export const PUSH_JOB = 'ntf-push';
export const PUSH_RECEIPTS_JOB = 'ntf-receipts';
export const PUSH_SWEEP_JOB = 'ntf-sweep';
/** The Postgres channel the API notifies on commit (NotificationService.PUSH_CHANNEL). */
export const PUSH_CHANNEL = 'tatva_push';
/** R2 (11 §3.4): one attempt and three retries, 30 s apart. */
export const PUSH_ATTEMPTS = 4;
export const PUSH_BACKOFF_MS = 30_000;
/** Failed jobs stay 14 days in the queue's failed set: the dead letters (P11.2-4). */
export const PUSH_JOB_OPTIONS = {
  attempts: PUSH_ATTEMPTS,
  backoff: { type: 'fixed' as const, delay: PUSH_BACKOFF_MS },
  removeOnComplete: { age: 3_600 },
  removeOnFail: { age: 14 * 86_400 },
};

export type PushOutcome = 'sent' | 'failed' | 'suppressed' | 'retry' | 'skipped';

export interface PushResult {
  outcome: PushOutcome;
  /** The reason code written on the row (suppression reason or provider error). */
  reason?: string;
  code?: string;
  platform?: 'android' | 'ios';
  attempt?: number;
}

interface DeliveryRow {
  id: string;
  status: string;
  attempts: number;
  push_title: string;
  push_body: string;
  device_id: string;
  notification_id: string;
  user_id: string;
  actor_user_id: string | null;
  event_code: string;
  deep_link: string | null;
  priority: Priority;
  entity_type: string | null;
  entity_id: string | null;
  platform: 'android' | 'ios' | null;
  push_token: string | null;
  os_permission: string | null;
}

async function sentEvent(
  tx: TransactionSql,
  d: DeliveryRow,
  outcome: 'sent' | 'failed' | 'suppressed' | 'retry',
  attempt: number,
): Promise<void> {
  if (!d.platform) return;
  const props = SERVER_EVENT_PROPS.notification_sent.parse({
    notification_id: d.notification_id,
    notification_key: d.event_code,
    channel: 'push',
    platform: d.platform,
    outcome,
    attempt_number: attempt,
  });
  // A system event about the recipient's notice (13 line 337); never forwarded (contracts).
  await tx`
    INSERT INTO analytics_events (event_id, name, schema_version, source, actor_type, user_id,
                                  entity_id, props, occurred_at, forward_state)
    VALUES (gen_random_uuid(), 'notification_sent', 1, 'server', 'system', ${d.user_id},
            ${d.notification_id}, ${JSON.stringify(props)}::jsonb, now(), 'never')`;
}

/**
 * Sends one delivery row. The row is locked for the send, so a sweeper re-enqueue never sends
 * twice. Every check is made again here (11 §3.1 line 140): state, a block either way, the
 * preference, consent, the device and, for message codes, whether the thread is already read.
 * A retryable failure throws after the row is updated, so BullMQ retries 30 s later; the last one
 * throws UnrecoverableError, which lands the job in the failed set (the dead letters).
 */
export async function runPushDelivery(
  sql: Sql,
  provider: PushProvider,
  deliveryId: string,
): Promise<PushResult> {
  const result = await sql.begin(async (tx): Promise<PushResult> => {
    const [d] = await tx<DeliveryRow[]>`
      SELECT d.id, d.status::text AS status, d.attempts, d.push_title, d.push_body, d.device_id,
             n.id AS notification_id, n.user_id, n.actor_user_id, n.event_code, n.deep_link,
             n.priority::text AS priority, n.entity_type, n.entity_id,
             dv.platform::text AS platform, dv.push_token, dv.os_permission::text AS os_permission
        FROM notification_deliveries d
        JOIN notifications n ON n.id = d.notification_id
        LEFT JOIN devices dv ON dv.id = d.device_id
       WHERE d.id = ${deliveryId} AND d.channel = 'push'
         FOR UPDATE OF d SKIP LOCKED`;
    if (!d || d.status !== 'queued' || !d.user_id) return { outcome: 'skipped' };
    const attempt = d.attempts + 1;
    const base = { code: d.event_code, platform: d.platform ?? undefined, attempt };

    const end = async (
      status: 'sent' | 'failed' | 'suppressed',
      reason: string | null,
      ticket: string | null = null,
    ) => {
      await tx`
        UPDATE notification_deliveries
           SET status = ${status}::delivery_status, attempts = ${attempt}, reason_code = ${reason},
               provider_ticket = ${ticket}, next_attempt_at = NULL,
               sent_at = CASE WHEN ${status} = 'sent' THEN now() ELSE sent_at END
         WHERE id = ${d.id}`;
      await sentEvent(tx, d, status, attempt);
    };

    const entry = PUSH_CODES[d.event_code];
    const run = runnerOf(tx);
    const facts = entry ? await pushFacts(run, d.user_id, d.actor_user_id, entry.group) : null;
    const messageCode = d.event_code === 'NTF-16' || d.event_code === 'NTF-17';
    const decision = facts
      ? pushDecision({
          code: d.event_code,
          recipientState: facts.state,
          blocked: facts.blocked,
          groupEnabled: facts.groupEnabled,
          consented: facts.consented,
          deviceReady:
            Boolean(d.push_token) &&
            (d.os_permission === 'granted' || d.os_permission === 'provisional'),
          recentlyRead:
            messageCode && d.entity_type === 'conversation' && d.entity_id
              ? await conversationRead(run, d.user_id, d.entity_id)
              : false,
        })
      : 'not_pushable';
    if (decision !== 'send') {
      await end('suppressed', decision);
      return { ...base, outcome: 'suppressed', reason: decision };
    }
    if (provider.name === 'disabled') {
      await end('suppressed', 'provider_disabled');
      return { ...base, outcome: 'suppressed', reason: 'provider_disabled' };
    }

    // NTF-17 counts what is still unread when it goes (C-7): "Sent you 3 new messages."
    let body = d.push_body;
    if (d.event_code === 'NTF-17' && d.entity_id && d.actor_user_id) {
      const [u] = await tx<{ n: number }[]>`
        SELECT count(*)::int AS n FROM conversations c
          JOIN messages m ON m.conversation_id = c.id
          LEFT JOIN messages mk ON mk.id = CASE WHEN c.homeowner_user_id = ${d.user_id}
                                                THEN c.homeowner_last_read_message_id
                                                ELSE c.professional_last_read_message_id END
         WHERE c.id = ${d.entity_id} AND m.sender_user_id = ${d.actor_user_id}
           AND m.moderation_hidden_at IS NULL
           AND (mk.id IS NULL OR (m.created_at, m.id) > (mk.created_at, mk.id))`;
      body = pushCopy({ code: 'NTF-17', senderLabel: d.push_title, unread: u?.n ?? 1 })!.body;
    }
    const message = buildPushMessage({
      token: d.push_token!,
      platform: d.platform!,
      code: d.event_code,
      notificationId: d.notification_id,
      title: d.push_title,
      body,
      link: d.deep_link,
      priority: d.priority,
    });
    let ticket: PushTicket;
    try {
      [ticket] = (await provider.send([message])) as [PushTicket];
    } catch (err) {
      const name =
        err instanceof Error && err.name === 'ProviderUnavailable' ? err.name : 'NetworkError';
      ticket = { ok: false, error: RETRYABLE.has(name) ? name : 'ProviderUnavailable' };
    }
    if (ticket.ok) {
      await end('sent', null, ticket.id);
      return { ...base, outcome: 'sent' };
    }
    if (ticket.error === 'DeviceNotRegistered') {
      // The app was removed or the token rotated: the row stays for version reach (D-P11-20).
      await tx`UPDATE devices SET push_token = NULL WHERE id = ${d.device_id}`;
    }
    if (RETRYABLE.has(ticket.error) && attempt < PUSH_ATTEMPTS) {
      await tx`
        UPDATE notification_deliveries
           SET attempts = ${attempt}, reason_code = ${ticket.error},
               next_attempt_at = now() + make_interval(secs => ${PUSH_BACKOFF_MS / 1000})
         WHERE id = ${d.id}`;
      await sentEvent(tx, d, 'retry', attempt);
      return { ...base, outcome: 'retry', reason: ticket.error };
    }
    await end('failed', ticket.error);
    return { ...base, outcome: 'failed', reason: ticket.error };
  });
  if (result.outcome === 'retry') throw new Error(`push retry: ${result.reason}`);
  if (result.outcome === 'failed' && RETRYABLE.has(result.reason ?? '')) {
    throw new UnrecoverableError(`push failed after ${PUSH_ATTEMPTS} attempts: ${result.reason}`);
  }
  return result;
}

/**
 * Receipts (P11.2-5): tickets older than 15 minutes. `ok` clears the ticket; DeviceNotRegistered
 * clears the device's token and fails the row; a ticket with no receipt after a day is dropped
 * (Expo keeps receipts for 24 hours).
 */
export async function runPushReceipts(
  sql: Sql,
  provider: PushProvider,
): Promise<{ checked: number; failed: number; expired: number }> {
  const rows = await sql<
    { id: string; provider_ticket: string; device_id: string; old: boolean }[]
  >`
    SELECT id, provider_ticket, device_id, sent_at < now() - interval '24 hours' AS old
      FROM notification_deliveries
     WHERE provider_ticket IS NOT NULL AND sent_at < now() - interval '15 minutes'
     ORDER BY sent_at LIMIT 1000`;
  if (rows.length === 0 || provider.name === 'disabled')
    return { checked: 0, failed: 0, expired: 0 };
  const receipts = await provider.receipts(rows.map((r) => r.provider_ticket));
  let failed = 0;
  let expired = 0;
  for (const r of rows) {
    const receipt = receipts[r.provider_ticket];
    if (!receipt) {
      if (r.old) {
        await sql`UPDATE notification_deliveries SET provider_ticket = NULL WHERE id = ${r.id}`;
        expired += 1;
      }
      continue;
    }
    if (receipt.ok) {
      await sql`UPDATE notification_deliveries SET provider_ticket = NULL WHERE id = ${r.id}`;
      continue;
    }
    failed += 1;
    await sql.begin(async (tx) => {
      if (receipt.error === 'DeviceNotRegistered') {
        await tx`UPDATE devices SET push_token = NULL WHERE id = ${r.device_id}`;
      }
      await tx`
        UPDATE notification_deliveries
           SET status = 'failed', reason_code = ${receipt.error}, provider_ticket = NULL
         WHERE id = ${r.id}`;
    });
  }
  return { checked: rows.length, failed, expired };
}

/** Queued push rows due for a send; `lagSeconds` past due for the sweeper (P11.2-6). */
export async function duePushIds(sql: Sql, lagSeconds: number, limit = 500): Promise<string[]> {
  const rows = await sql<{ id: string }[]>`
    SELECT id FROM notification_deliveries
     WHERE status = 'queued' AND channel = 'push'
       AND next_attempt_at <= now() - make_interval(secs => ${lagSeconds})
     ORDER BY next_attempt_at LIMIT ${limit}`;
  return rows.map((r) => r.id);
}

/**
 * One job per row, jobId = delivery id (P11.2-2), so a wake-up and the sweeper never queue the same
 * row twice. A finished job left in the queue under that id is removed first, or `add` would be a
 * no-op for a row that is still queued.
 */
export async function enqueuePush(queue: Queue, ids: string[]): Promise<number> {
  let added = 0;
  for (const id of ids) {
    const existing = await queue.getJob(id);
    if (existing) {
      const state = await existing.getState();
      if (state !== 'completed' && state !== 'failed') continue;
      await existing.remove();
    }
    await queue.add(PUSH_JOB, { deliveryId: id }, { ...PUSH_JOB_OPTIONS, jobId: id });
    added += 1;
  }
  return added;
}

/**
 * The dead-letter alarm (P11.9-3): a push job is dead when BullMQ has spent its attempts or the job
 * threw UnrecoverableError (the final provider failure). main.ts logs "push dead letter" with the
 * failed-set count, which the log alert counts.
 */
export function isDeadLetter(attemptsMade: number, errorName: string): boolean {
  return attemptsMade >= PUSH_ATTEMPTS || errorName === 'UnrecoverableError';
}
