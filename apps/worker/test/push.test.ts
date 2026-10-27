import { createTempDatabase } from '@tatva/db/testing';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadWorkerEnv } from '../src/env';
import {
  duePushIds,
  enqueuePush,
  isDeadLetter,
  PUSH_ATTEMPTS,
  runPushDelivery,
  runPushReceipts,
} from '../src/jobs/push';
import { buildPushMessage } from '../src/push/payload';
import { DisabledPushProvider, FakePushProvider } from '../src/push/provider';

/**
 * The push worker (P11.2-2 to P11.2-8): Android and iPhone payloads, send-time checks, retries,
 * dead letters, receipts and the sweeper. Tokens are made-up test strings; the fake provider
 * answers DeviceNotRegistered for a token ending `-dead]` and MessageRateExceeded for `-busy]`.
 */
type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
beforeAll(async () => {
  temp = await createTempDatabase();
});
afterAll(async () => {
  await temp?.drop();
});

let seq = 0;
async function member(name = 'Asha Rao') {
  const phone = `+9198771${String(seq++).padStart(5, '0')}`;
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role) VALUES (${phone}, ${name}, 'active', 'homeowner')
    RETURNING id`;
  const [notice] = await temp.sql<{ id: string }[]>`
    SELECT id FROM legal_notices WHERE 'notifications' = ANY (purposes) LIMIT 1`;
  await temp.sql`
    INSERT INTO consents (user_id, notice_id, purposes, action)
    VALUES (${u!.id}, ${notice!.id}, '{account,notifications}', 'given')`;
  return u!.id;
}

async function device(userId: string, platform: 'android' | 'ios', token: string) {
  const [d] = await temp.sql<{ id: string }[]>`
    INSERT INTO devices (user_id, installation_id, platform, push_token, os_permission, app_version)
    VALUES (${userId}, ${`install-${seq++}-abcd`}, ${platform}, ${token}, 'granted', '0.2.0')
    RETURNING id`;
  return d!.id;
}

/** A notice and one queued push row for a device, as `emit` writes them. */
async function queued(
  userId: string,
  deviceId: string,
  opts: { code?: string; group?: string; actor?: string | null; entity?: [string, string] } = {},
) {
  const code = opts.code ?? 'NTF-10';
  const [n] = await temp.sql<{ id: string }[]>`
    INSERT INTO notifications (user_id, actor_user_id, event_code, event_group, priority, title, deep_link,
                               entity_type, entity_id)
    VALUES (${userId}, ${opts.actor ?? null}, ${code}, ${opts.group ?? 'verification'}, 'high', 'In-app title',
            '/professional/verification', ${opts.entity?.[0] ?? null}, ${opts.entity?.[1] ?? null})
    RETURNING id`;
  const [d] = await temp.sql<{ id: string }[]>`
    INSERT INTO notification_deliveries (notification_id, channel, template_version, status, next_attempt_at,
                                         device_id, push_title, push_body)
    VALUES (${n!.id}, 'push', 1, 'queued', now(), ${deviceId}, 'You are verified',
            'Your profile is now visible to homeowners in Gurugram.')
    RETURNING id`;
  return { notificationId: n!.id, deliveryId: d!.id };
}

const row = async (id: string) =>
  (
    await temp.sql<
      {
        status: string;
        attempts: number;
        reason_code: string | null;
        provider_ticket: string | null;
      }[]
    >`
      SELECT status::text AS status, attempts, reason_code, provider_ticket
        FROM notification_deliveries WHERE id = ${id}`
  )[0]!;

describe('payload (D-P11-24)', () => {
  const input = {
    token: 'ExponentPushToken[test-payload]',
    code: 'NTF-17',
    notificationId: '7f1c2b8e-6c1a-4c55-9a4b-0d7a1a2b3c4d',
    title: 'Meera Shah',
    body: 'Sent you a message.',
    link: '/messages/7f1c2b8e-6c1a-4c55-9a4b-0d7a1a2b3c4d',
    priority: 'normal' as const,
  };

  it('gives Android and iPhone the same copy and data, differing only in transport fields', () => {
    expect(buildPushMessage({ ...input, platform: 'android' })).toEqual({
      to: input.token,
      title: 'Meera Shah',
      body: 'Sent you a message.',
      data: { v: 1, n: input.notificationId, code: 'NTF-17', link: input.link },
      sound: 'default',
      ttl: 86_400,
      priority: 'high',
      channelId: 'messages',
    });
    expect(buildPushMessage({ ...input, platform: 'ios' })).toEqual({
      to: input.token,
      title: 'Meera Shah',
      body: 'Sent you a message.',
      data: { v: 1, n: input.notificationId, code: 'NTF-17', link: input.link },
      sound: 'default',
      ttl: 86_400,
      priority: 'high',
      interruptionLevel: 'active',
    });
  });

  it('puts account notices on the account channel at normal priority', () => {
    const m = buildPushMessage({ ...input, code: 'NTF-70', platform: 'android', priority: 'high' });
    expect(m).toMatchObject({ channelId: 'account', priority: 'normal', ttl: 7 * 86_400 });
    expect(() => buildPushMessage({ ...input, code: 'NTF-37', platform: 'ios' })).toThrow();
  });
});

describe('ntf-push', () => {
  it('sends to an Android and an iPhone device and records the ticket and event', async () => {
    const fake = new FakePushProvider();
    const u = await member();
    for (const platform of ['android', 'ios'] as const) {
      const dev = await device(u, platform, `ExponentPushToken[test-${platform}-${seq}]`);
      const { deliveryId, notificationId } = await queued(u, dev);
      const r = await runPushDelivery(temp.sql, fake, deliveryId);
      expect(r).toMatchObject({ outcome: 'sent', platform, attempt: 1 });
      expect(await row(deliveryId)).toMatchObject({ status: 'sent', attempts: 1 });
      expect((await row(deliveryId)).provider_ticket).toMatch(/^fake-ticket-/);
      const [ev] = await temp.sql<{ props: Record<string, unknown>; forward_state: string }[]>`
        SELECT props, forward_state FROM analytics_events
         WHERE name = 'notification_sent' AND entity_id = ${notificationId}`;
      expect(ev).toMatchObject({
        forward_state: 'never',
        props: { notification_key: 'NTF-10', platform, outcome: 'sent', attempt_number: 1 },
      });
      // Run again: the row is no longer queued, nothing is sent twice.
      expect((await runPushDelivery(temp.sql, fake, deliveryId)).outcome).toBe('skipped');
    }
    expect(fake.sent.map((m) => m.channelId ?? m.interruptionLevel)).toEqual(['account', 'active']);
  });

  it('a block added after the notice suppresses at send time (NQA-06)', async () => {
    const fake = new FakePushProvider();
    const pro = await member('Meera Shah');
    const ho = await member();
    const dev = await device(ho, 'android', `ExponentPushToken[test-block-${seq}]`);
    const { deliveryId } = await queued(ho, dev, { code: 'NTF-18', group: 'messages', actor: pro });
    await temp.sql`INSERT INTO blocks (blocker_user_id, blocked_user_id) VALUES (${ho}, ${pro})`;
    expect(await runPushDelivery(temp.sql, fake, deliveryId)).toMatchObject({
      outcome: 'suppressed',
      reason: 'blocked',
    });
    expect(await row(deliveryId)).toMatchObject({ status: 'suppressed', reason_code: 'blocked' });
    expect(fake.sent).toHaveLength(0);
  });

  it('messages off, consent withdrawn and an already-read thread suppress a message push', async () => {
    const fake = new FakePushProvider();
    const ho = await member();
    const proUser = await member('Meera Shah');
    const [cat] = await temp.sql<
      { id: string }[]
    >`SELECT id FROM categories WHERE slug = 'painters'`;
    const [pro] = await temp.sql<{ id: string }[]>`
      INSERT INTO professionals (user_id, slug, display_name, primary_category_id)
      VALUES (${proUser}, ${`push-pro-${seq++}`}, 'Meera Shah', ${cat!.id}) RETURNING id`;
    const [c] = await temp.sql<{ id: string }[]>`
      INSERT INTO conversations (homeowner_user_id, professional_id, status, first_reply_at, last_message_at)
      VALUES (${ho}, ${pro!.id}, 'active', now(), now()) RETURNING id`;
    await temp.sql`
      INSERT INTO messages (conversation_id, sender_user_id, kind, body, client_msg_id)
      VALUES (${c!.id}, ${proUser}, 'text', 'Thursday works.', gen_random_uuid())`;
    const dev = await device(ho, 'ios', `ExponentPushToken[test-read-${seq}]`);
    const push = () =>
      queued(ho, dev, {
        code: 'NTF-17',
        group: 'messages',
        actor: proUser,
        entity: ['conversation', c!.id],
      });

    // Unread: it sends. Two unread messages by send time: the body counts them (C-7).
    await temp.sql`
      INSERT INTO messages (conversation_id, sender_user_id, kind, body, client_msg_id, created_at)
      VALUES (${c!.id}, ${proUser}, 'text', 'And Friday.', gen_random_uuid(), clock_timestamp())`;
    let q = await push();
    expect((await runPushDelivery(temp.sql, fake, q.deliveryId)).outcome).toBe('sent');
    expect(fake.sent.at(-1)!.body).toBe('Sent you 2 new messages.');
    // Read up to the last message: suppressed.
    const [last] = await temp.sql<{ id: string }[]>`
      SELECT id FROM messages WHERE conversation_id = ${c!.id} ORDER BY created_at DESC, id DESC LIMIT 1`;
    await temp.sql`UPDATE conversations SET homeowner_last_read_message_id = ${last!.id} WHERE id = ${c!.id}`;
    q = await push();
    expect(await runPushDelivery(temp.sql, fake, q.deliveryId)).toMatchObject({
      outcome: 'suppressed',
      reason: 'recently_read',
    });
    await temp.sql`UPDATE conversations SET homeowner_last_read_message_id = NULL WHERE id = ${c!.id}`;
    // Messages turned off.
    await temp.sql`INSERT INTO notification_preferences (user_id, event_group, channel, enabled)
                   VALUES (${ho}, 'messages', 'push', false)`;
    q = await push();
    expect((await runPushDelivery(temp.sql, fake, q.deliveryId)).reason).toBe('preference_off');
    await temp.sql`DELETE FROM notification_preferences WHERE user_id = ${ho}`;
    // Consent to notifications withdrawn: off-able pushes stop, locked ones still go.
    const [notice] = await temp.sql<{ id: string }[]>`
      SELECT id FROM legal_notices WHERE 'notifications' = ANY (purposes) LIMIT 1`;
    await temp.sql`INSERT INTO consents (user_id, notice_id, purposes, action, created_at)
                   VALUES (${ho}, ${notice!.id}, '{notifications}', 'withdrawn', now() + interval '1 second')`;
    q = await push();
    expect((await runPushDelivery(temp.sql, fake, q.deliveryId)).reason).toBe('consent_withdrawn');
    const locked = await queued(ho, dev);
    expect((await runPushDelivery(temp.sql, fake, locked.deliveryId)).outcome).toBe('sent');
  });

  it('DeviceNotRegistered clears the token and fails the row; the device row stays', async () => {
    const u = await member();
    const dev = await device(u, 'android', `ExponentPushToken[test-${seq}-dead]`);
    const { deliveryId } = await queued(u, dev);
    expect(await runPushDelivery(temp.sql, new FakePushProvider(), deliveryId)).toMatchObject({
      outcome: 'failed',
      reason: 'DeviceNotRegistered',
    });
    const [d] = await temp.sql`SELECT push_token FROM devices WHERE id = ${dev}`;
    expect(d).toEqual({ push_token: null });
  });

  it('retries a rate limit or outage three times, then fails for good (the dead letter)', async () => {
    const fake = new FakePushProvider();
    const u = await member();
    const busy = await device(u, 'ios', `ExponentPushToken[test-${seq}-busy]`);
    const { deliveryId } = await queued(u, busy);
    for (let attempt = 1; attempt < PUSH_ATTEMPTS; attempt += 1) {
      await expect(runPushDelivery(temp.sql, fake, deliveryId)).rejects.toThrow(/push retry/);
      expect(await row(deliveryId)).toMatchObject({ status: 'queued', attempts: attempt });
    }
    await expect(runPushDelivery(temp.sql, fake, deliveryId)).rejects.toMatchObject({
      name: 'UnrecoverableError',
    });
    expect(await row(deliveryId)).toMatchObject({
      status: 'failed',
      attempts: 4,
      reason_code: 'MessageRateExceeded',
    });

    // An outage (the provider throws) retries the same way.
    const ok = await device(u, 'android', `ExponentPushToken[test-outage-${seq}]`);
    const second = await queued(u, ok);
    fake.failNext = 1;
    await expect(runPushDelivery(temp.sql, fake, second.deliveryId)).rejects.toThrow(/push retry/);
    expect((await row(second.deliveryId)).reason_code).toBe('ProviderUnavailable');
    expect((await runPushDelivery(temp.sql, fake, second.deliveryId)).outcome).toBe('sent');
  });

  it('the disabled provider sends nothing and ends the row suppressed', async () => {
    const u = await member();
    const dev = await device(u, 'android', `ExponentPushToken[test-off-${seq}]`);
    const { deliveryId } = await queued(u, dev);
    expect(await runPushDelivery(temp.sql, new DisabledPushProvider(), deliveryId)).toMatchObject({
      outcome: 'suppressed',
      reason: 'provider_disabled',
    });
  });
});

describe('ntf-receipts', () => {
  it('clears ok tickets, fails DeviceNotRegistered and drops tickets older than a day', async () => {
    const fake = new FakePushProvider();
    const u = await member();
    const a = await device(u, 'android', `ExponentPushToken[test-ra-${seq}]`);
    const b = await device(u, 'ios', `ExponentPushToken[test-rb-${seq}]`);
    const first = await queued(u, a);
    const second = await queued(u, b);
    await runPushDelivery(temp.sql, fake, first.deliveryId);
    await runPushDelivery(temp.sql, fake, second.deliveryId);
    await temp.sql`UPDATE notification_deliveries SET sent_at = now() - interval '20 minutes'
                    WHERE id IN (${first.deliveryId}, ${second.deliveryId})`;
    fake.receiptErrors.set((await row(second.deliveryId)).provider_ticket!, 'DeviceNotRegistered');

    const result = await runPushReceipts(temp.sql, fake);
    expect(result).toMatchObject({ failed: 1 });
    expect(await row(first.deliveryId)).toMatchObject({ status: 'sent', provider_ticket: null });
    expect(await row(second.deliveryId)).toMatchObject({
      status: 'failed',
      reason_code: 'DeviceNotRegistered',
      provider_ticket: null,
    });
    const [d] = await temp.sql`SELECT push_token FROM devices WHERE id = ${b}`;
    expect(d).toEqual({ push_token: null });
  });
});

describe('ntf-sweep', () => {
  it('finds rows past due by the lag and enqueues each once under its delivery id', async () => {
    const u = await member();
    const dev = await device(u, 'android', `ExponentPushToken[test-sweep-${seq}]`);
    const { deliveryId } = await queued(u, dev);
    expect(await duePushIds(temp.sql, 120)).not.toContain(deliveryId);
    await temp.sql`UPDATE notification_deliveries SET next_attempt_at = now() - interval '3 minutes'
                    WHERE id = ${deliveryId}`;
    expect(await duePushIds(temp.sql, 120)).toContain(deliveryId);

    const connection = new Redis(`${process.env.TEST_VALKEY_URL ?? 'redis://127.0.0.1:6380'}/12`, {
      maxRetriesPerRequest: null,
    });
    const queue = new Queue(`push-test-${Date.now()}`, { connection });
    try {
      expect(await enqueuePush(queue, [deliveryId])).toBe(1);
      expect(await enqueuePush(queue, [deliveryId])).toBe(0);
      const job = await queue.getJob(deliveryId);
      expect(job?.data).toEqual({ deliveryId });
      expect(job?.opts.attempts).toBe(PUSH_ATTEMPTS);
    } finally {
      await queue.obliterate({ force: true });
      await queue.close();
      await connection.quit();
    }
  });
});

describe('env', () => {
  const base = {
    DATABASE_URL: 'postgres://u@127.0.0.1:5433/x',
    VALKEY_URL: 'redis://127.0.0.1:6380',
    S3_PRIVATE_BUCKET: 'tatva-private',
    S3_MEDIA_BUCKET: 'tatva-media',
  };
  it('refuses the fake provider outside local and test, and defaults to disabled', () => {
    expect(() => loadWorkerEnv({ ...base, APP_ENV: 'production', PUSH_PROVIDER: 'fake' })).toThrow(
      /PUSH_PROVIDER/,
    );
    expect(loadWorkerEnv({ ...base, APP_ENV: 'test', PUSH_PROVIDER: 'fake' }).PUSH_PROVIDER).toBe(
      'fake',
    );
    expect(loadWorkerEnv({ ...base, APP_ENV: 'staging', S3_PROVIDER: 'aws' }).PUSH_PROVIDER).toBe(
      'disabled',
    );
  });
});

describe('dead-letter alarm (P11.9-3)', () => {
  it('fires on the last attempt or an unrecoverable failure, not on a retry', () => {
    expect(isDeadLetter(1, 'Error')).toBe(false);
    expect(isDeadLetter(3, 'Error')).toBe(false);
    expect(isDeadLetter(PUSH_ATTEMPTS, 'Error')).toBe(true);
    expect(isDeadLetter(1, 'UnrecoverableError')).toBe(true);
  });
});
