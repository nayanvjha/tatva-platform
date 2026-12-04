import { isPushCode, pushCopy, pushDecision, type SharedInAppCopy } from '@tatva/core';
import { pushFacts, queueEmailDelivery, queueSmsDelivery, readyDevices } from '@tatva/db';
import type { TransactionSql } from 'postgres';
import { runnerOf } from '../media/portfolio-hook';

/** As the API's `PUSH_TEMPLATE_VERSION` and `PUSH_CHANNEL` (notification.service.ts). */
const PUSH_TEMPLATE_VERSION = 1;
const PUSH_CHANNEL = 'tatva_push';

/**
 * Scenario 2 W4.02: a system notice to a member written by the worker, the way `NotificationService.emit`
 * writes it in the API: the in-app row (a repeat dedupe key is a no-op), then one queued push row per
 * ready device when the shared push rule says send, and a wake-up for the push worker on commit. With
 * `email` on (EMAIL_PROVIDER not disabled, W4.05) also the one queued email row the shared email rule
 * allows, and with `sms` (the template map while SMS_NOTICE_PROVIDER is not disabled, W4.06) the one
 * queued SMS row the shared SMS rule allows. No actor, so no block check. Returns whether a new in-app row was written.
 */
export async function emitMemberNotice(
  tx: TransactionSql,
  input: {
    userId: string;
    copy: SharedInAppCopy;
    entity: { type: string; id: string };
    dedupeKey: string;
  },
  channels: { email: boolean; sms?: Readonly<Record<string, string>> | null } = { email: false },
): Promise<boolean> {
  const { copy } = input;
  const [row] = await tx<{ id: string }[]>`
    INSERT INTO notifications (user_id, event_code, event_group, priority, title, body, deep_link,
                               entity_type, entity_id, dedupe_key)
    VALUES (${input.userId}, ${copy.code}, ${copy.group}::notification_group,
            ${copy.priority}::notification_priority, ${copy.title}, ${copy.body}, ${copy.deepLink},
            ${input.entity.type}, ${input.entity.id}, ${input.dedupeKey})
    ON CONFLICT DO NOTHING
    RETURNING id`;
  if (!row) return false;
  if (channels.email) {
    await queueEmailDelivery(runnerOf(tx), {
      notificationId: row.id,
      userId: input.userId,
      actorUserId: null,
      code: copy.code,
    });
  }
  if (channels.sms) {
    await queueSmsDelivery(
      runnerOf(tx),
      { notificationId: row.id, userId: input.userId, actorUserId: null, code: copy.code },
      channels.sms,
    );
  }
  if (!isPushCode(copy.code)) return true;
  const push = pushCopy({ code: copy.code });
  if (!push) return true;
  const run = runnerOf(tx);
  const facts = await pushFacts(run, input.userId, null, copy.group);
  if (!facts) return true;
  const devices = await readyDevices(run, input.userId);
  const decision = pushDecision({
    code: copy.code,
    recipientState: facts.state,
    blocked: facts.blocked,
    groupEnabled: facts.groupEnabled,
    consented: facts.consented,
    deviceReady: devices.length > 0,
  });
  if (decision !== 'send') return true;
  for (const d of devices) {
    await tx`
      INSERT INTO notification_deliveries (notification_id, channel, template_version, status,
                                           next_attempt_at, device_id, push_title, push_body)
      VALUES (${row.id}, 'push', ${PUSH_TEMPLATE_VERSION}, 'queued', now(), ${d.id}, ${push.title},
              ${push.body})`;
  }
  await tx`SELECT pg_notify(${PUSH_CHANNEL}, '')`;
  return true;
}
