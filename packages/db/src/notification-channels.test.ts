import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  channelFacts,
  channelSentForEntity,
  linkId,
  noticeStillTrue,
  queueSmsDelivery,
  rateLimitValue,
  smsActorName,
} from './notice-channels';
import type { SqlRunner } from './portfolio-hold';
import { seed } from './migrator';
import { createTempDatabase } from './testing/temp-database';

/**
 * Migration 0124 and seed 115 (Scenario 2 W4.05, shared with W4.06): email rows on the existing
 * outbox, the delivery tracking columns, and the channel facts the API and worker read.
 */
type Temp = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: Temp;
let run: SqlRunner;

beforeAll(async () => {
  temp = await createTempDatabase();
  run = (text, params) => temp.sql.unsafe(text, params as never[]);
});
afterAll(async () => {
  await temp?.drop();
});

let n = 0;
async function member(email: string | null = null, verified = false): Promise<string> {
  n += 1;
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, email, email_verified_at)
    VALUES (${`+9190450${String(n).padStart(5, '0')}`}, 'Neha Jain', 'active', ${email},
            CASE WHEN ${verified} THEN now() END)
    RETURNING id`;
  return u!.id;
}

async function notice(userId: string): Promise<string> {
  const [row] = await temp.sql<{ id: string }[]>`
    INSERT INTO notifications (user_id, event_code, event_group, title)
    VALUES (${userId}, 'NTF-72', 'messages', 'Ankit sent a new estimate for Kitchen') RETURNING id`;
  return row!.id;
}

describe('0124 email rows on notification_deliveries', () => {
  it('takes an email row with no device and no push copy; the new columns start null', async () => {
    const id = await notice(await member('asha@example.test', true));
    const [d] = await temp.sql<{ delivered_at: Date | null; provider_status: string | null }[]>`
      INSERT INTO notification_deliveries (notification_id, channel, template_version, status, next_attempt_at)
      VALUES (${id}, 'email', 1, 'queued', now()) RETURNING delivered_at, provider_status`;
    expect(d).toEqual({ delivered_at: null, provider_status: null });
    // deliveries_copy_ck (0012): push copy on an email row is refused.
    await expect(
      temp.sql`INSERT INTO notification_deliveries (notification_id, channel, status, push_title, push_body)
               VALUES (${id}, 'sms', 'queued', 'x', 'y')`,
    ).rejects.toThrow(/deliveries_copy_ck|deliveries_device_ck/);
    // deliveries_channel_uq (0004): one email row per notice.
    await expect(
      temp.sql`INSERT INTO notification_deliveries (notification_id, channel, status)
               VALUES (${id}, 'email', 'queued')`,
    ).rejects.toThrow(/deliveries_channel_uq/);
  });

  it('delivered_at only on a sent row; provider_status is a short word', async () => {
    const id = await notice(await member());
    const [d] = await temp.sql<{ id: string }[]>`
      INSERT INTO notification_deliveries (notification_id, channel, status) VALUES (${id}, 'email', 'queued')
      RETURNING id`;
    await expect(
      temp.sql`UPDATE notification_deliveries SET delivered_at = now() WHERE id = ${d!.id}`,
    ).rejects.toThrow(/deliveries_delivered_ck/);
    await temp.sql`UPDATE notification_deliveries
                      SET status = 'sent', sent_at = now(), delivered_at = now(), provider_status = 'delivered'
                    WHERE id = ${d!.id}`;
    await expect(
      temp.sql`UPDATE notification_deliveries SET provider_status = 'asha@example.test' WHERE id = ${d!.id}`,
    ).rejects.toThrow(/deliveries_provider_status_ck/);
  });
});

describe('channel facts', () => {
  it('email is ready only with a verified address; the email preference is its own row', async () => {
    const none = await member();
    const pending = await member('pending@example.test', false);
    const verified = await member('ok@example.test', true);
    expect((await channelFacts(run, 'email', none, null, 'messages'))?.addressReady).toBe(false);
    expect((await channelFacts(run, 'email', pending, null, 'messages'))?.addressReady).toBe(false);
    expect(await channelFacts(run, 'email', verified, null, 'messages')).toMatchObject({
      state: 'active',
      blocked: false,
      groupEnabled: true,
      addressReady: true,
    });
    await temp.sql`INSERT INTO notification_preferences (user_id, event_group, channel, enabled)
                   VALUES (${verified}, 'messages', 'push', false)`;
    expect((await channelFacts(run, 'email', verified, null, 'messages'))?.groupEnabled).toBe(true);
    await temp.sql`INSERT INTO notification_preferences (user_id, event_group, channel, enabled)
                   VALUES (${verified}, 'messages', 'email', false)`;
    expect((await channelFacts(run, 'email', verified, null, 'messages'))?.groupEnabled).toBe(
      false,
    );
    expect((await channelFacts(run, 'sms', verified, null, 'messages'))?.addressReady).toBe(true);
  });

  it('seeds 115 and 116: the channel setting and the estimate limits, once', async () => {
    await seed(temp.sql);
    const [s] = await temp.sql<{ value: unknown }[]>`
      SELECT value FROM settings WHERE key = 'notifications.channels'`;
    expect(s?.value).toEqual({
      email: { codes: null, send_delay_min: 60, verify_token_hours: 24 },
      sms: { codes: null, send_delay_min: 15 },
    });
    expect(await rateLimitValue(run, 'sms_notice_per_day', 99)).toBe(3);
    expect(await rateLimitValue(run, 'sms_notice_per_job_day', 99)).toBe(4);
    expect(await rateLimitValue(run, 'sms_status_webhook_per_ip_min', 99)).toBe(600);
    expect(await rateLimitValue(run, 'email_notice_per_day', 99)).toBe(10);
    expect(await rateLimitValue(run, 'email_verify_per_hour', 99)).toBe(10);
    expect(await rateLimitValue(run, 'no_such_key', 7)).toBe(7);
  });

  it('a notice about a gone project is no longer true; others pass', async () => {
    expect(linkId('/record/x/milestones/7f1c2b8e-6c1a-4c55-9a4b-0d7a1a2b3c4d', 'milestones')).toBe(
      '7f1c2b8e-6c1a-4c55-9a4b-0d7a1a2b3c4d',
    );
    expect(linkId('/record/x/milestones/nope', 'milestones')).toBeNull();
    const gone = '7f1c2b8e-6c1a-4c55-9a4b-0d7a1a2b3c4d';
    expect(
      await noticeStillTrue(run, {
        code: 'NTF-73',
        entityType: 'project',
        entityId: gone,
        deepLink: null,
      }),
    ).toBe(false);
    expect(
      await noticeStillTrue(run, {
        code: 'NTF-10',
        entityType: null,
        entityId: null,
        deepLink: null,
      }),
    ).toBe(true);
  });
});

/** Migration 0125 and seed 116 (Scenario 2 W4.06): SMS rows on the same outbox. */
describe('W4.06 SMS rows', () => {
  const templates = { 'NTF-99': 'tmpl-handover' };

  async function consent(userId: string) {
    await temp.sql`INSERT INTO consents (user_id, notice_id, action, purposes)
                   SELECT ${userId}, id, 'given', ARRAY['notifications'] FROM legal_notices LIMIT 1`;
  }

  async function ntf(userId: string, code: string): Promise<string> {
    const [row] = await temp.sql<{ id: string }[]>`
      INSERT INTO notifications (user_id, event_code, event_group, title)
      VALUES (${userId}, ${code}, 'messages', 'Ankit requested handover for Kitchen') RETURNING id`;
    return row!.id;
  }

  it('an SMS row is valid with no device and no push copy; the ref index exists (0125)', async () => {
    const id = await ntf(await member(), 'NTF-99');
    const [d] = await temp.sql<{ id: string }[]>`
      INSERT INTO notification_deliveries (notification_id, channel, template_version, status, next_attempt_at)
      VALUES (${id}, 'sms', 1, 'queued', now()) RETURNING id`;
    expect(d?.id).toBeDefined();
    const [ix] = await temp.sql<{ def: string }[]>`
      SELECT indexdef AS def FROM pg_indexes WHERE indexname = 'deliveries_sms_ref_idx'`;
    expect(ix?.def).toMatch(/provider_ref/);
    expect(ix?.def).toMatch(/channel = 'sms'/);
  });

  it('queues one SMS row only for a templated code, with consent and the preference on (AC-01, AC-02, AC-07)', async () => {
    const u = await member();
    await consent(u);
    const id = await ntf(u, 'NTF-99');
    const input = { notificationId: id, userId: u, actorUserId: null, code: 'NTF-99' };
    expect(await queueSmsDelivery(run, input, templates)).toBe(true);
    // A repeat is a no-op (deliveries_channel_uq).
    expect(await queueSmsDelivery(run, input, templates)).toBe(false);
    const rows = await temp.sql`
      SELECT 1 FROM notification_deliveries WHERE notification_id = ${id} AND channel = 'sms'`;
    expect(rows).toHaveLength(1);
    // No template id for the code: nothing.
    const other = await ntf(u, 'NTF-93');
    expect(
      await queueSmsDelivery(
        run,
        { notificationId: other, userId: u, actorUserId: null, code: 'NTF-93' },
        templates,
      ),
    ).toBe(false);
    // Not an SMS code at all, even with a template entry.
    const chat = await ntf(u, 'NTF-17');
    expect(
      await queueSmsDelivery(
        run,
        { notificationId: chat, userId: u, actorUserId: null, code: 'NTF-17' },
        { 'NTF-17': 'tmpl-chat' },
      ),
    ).toBe(false);
    // SMS off for messages.
    await temp.sql`INSERT INTO notification_preferences (user_id, event_group, channel, enabled)
                   VALUES (${u}, 'messages', 'sms', false)`;
    const off = await ntf(u, 'NTF-99');
    expect(
      await queueSmsDelivery(
        run,
        { notificationId: off, userId: u, actorUserId: null, code: 'NTF-99' },
        templates,
      ),
    ).toBe(false);
  });

  it('counts SMS per job, and reads the name by side', async () => {
    const pro = await member();
    await temp.sql`INSERT INTO professionals (user_id, slug, display_name, business_name, primary_category_id)
                   SELECT ${pro}, ${`rao-${pro.slice(0, 8)}`}, 'Ankit Rao', 'Rao Interiors', id
                     FROM categories LIMIT 1`;
    expect(await smsActorName(run, 'NTF-99', pro)).toBe('Rao Interiors');
    await temp.sql`UPDATE professionals SET business_name = NULL WHERE user_id = ${pro}`;
    expect(await smsActorName(run, 'NTF-99', pro)).toBe('Ankit Rao');
    const owner = await member();
    expect(await smsActorName(run, 'NTF-41', owner)).toBe('Neha');
    expect(await smsActorName(run, 'NTF-41', null)).toBeNull();
    expect(await smsActorName(run, 'NTF-17', owner)).toBeNull();
    const project = '7f1c2b8e-6c1a-4c55-9a4b-0d7a1a2b3c4e';
    expect(await channelSentForEntity(run, 'sms', 'project', project)).toBe(0);
    const [n] = await temp.sql<{ id: string }[]>`
      INSERT INTO notifications (user_id, event_code, event_group, title, entity_type, entity_id)
      VALUES (${owner}, 'NTF-99', 'messages', 'x', 'project', ${project}) RETURNING id`;
    await temp.sql`INSERT INTO notification_deliveries (notification_id, channel, status, sent_at)
                   VALUES (${n!.id}, 'sms', 'sent', now())`;
    expect(await channelSentForEntity(run, 'sms', 'project', project)).toBe(1);
    expect(await channelSentForEntity(run, 'email', 'project', project)).toBe(0);
  });
});
