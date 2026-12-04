import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { channelFacts, linkId, noticeStillTrue, rateLimitValue } from './notice-channels';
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
  run = (text, params) =>
    temp.sql.unsafe(text, params as never[]) as unknown as Promise<Record<string, unknown>[]>;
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

  it('seed 115: the channel setting and two estimate limits, once', async () => {
    await seed(temp.sql);
    const [s] = await temp.sql<{ value: unknown }[]>`
      SELECT value FROM settings WHERE key = 'notifications.channels'`;
    expect(s?.value).toEqual({
      email: { codes: null, send_delay_min: 60, verify_token_hours: 24 },
    });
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
