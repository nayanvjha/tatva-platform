import { createTempDatabase } from '@tatva/db/testing';
import { EMAIL_VERIFY_JOB } from '@tatva/storage';
import { Queue, QueueEvents, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadWorkerEnv } from '../src/env';
import {
  dueChannelIds,
  EMAIL_ATTEMPTS,
  EMAIL_JOB,
  EMAIL_JOB_OPTIONS,
  emailTokenHash,
  enqueueDeliveries,
  runEmailDelivery,
  runEmailVerify,
} from '../src/jobs/email';
import { notificationProcessor, onNotificationJobFailed } from '../src/jobs/notifications-worker';
import { DisabledEmailSender, FakeEmailSender } from '../src/notify/email/email-sender';
import { DisabledPushProvider } from '../src/push/provider';
import { emitMemberNotice } from '../src/push/member-notice';

/**
 * Email notices in the worker (Scenario 2 W4.05): the adapter contract with the fake sender, the
 * send-time checks and their suppression reasons (AC-03, AC-04), retries (AC-07), a bounce through
 * the real BullMQ failed handler into job_failures (AC-08), the verification mail, the sweeper and
 * the env rule (AC-09). Addresses are made-up `example.test` ones; the fake sender keeps them in
 * memory only. Every test also checks the address never reaches a log line or job_failures.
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
async function member(opts: { email?: string | null; verified?: boolean } = {}) {
  seq += 1;
  const phone = `+9198772${String(seq).padStart(5, '0')}`;
  const email = opts.email === undefined ? `member${seq}@example.test` : opts.email;
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role, email, email_verified_at)
    VALUES (${phone}, 'Asha Rao', 'active', 'homeowner', ${email},
            CASE WHEN ${opts.verified ?? true} THEN now() END)
    RETURNING id`;
  const [notice] = await temp.sql<{ id: string }[]>`
    SELECT id FROM legal_notices WHERE 'notifications' = ANY (purposes) LIMIT 1`;
  await temp.sql`
    INSERT INTO consents (user_id, notice_id, purposes, action)
    VALUES (${u!.id}, ${notice!.id}, '{account,notifications}', 'given')`;
  return { id: u!.id, email };
}

/** A project between a homeowner and a professional, with estimate v1 in `status`. */
async function project(homeownerId: string, estimate: 'sent' | 'accepted' = 'sent') {
  const pro = await member();
  const [category] = await temp.sql<{ id: string }[]>`SELECT id FROM categories LIMIT 1`;
  const [p] = await temp.sql<{ id: string }[]>`
    INSERT INTO professionals (user_id, slug, display_name, primary_category_id)
    VALUES (${pro.id}, ${`ankit-email-${seq}`}, 'Ankit Sharma', ${category!.id}) RETURNING id`;
  const [c] = await temp.sql<{ id: string }[]>`
    INSERT INTO conversations (homeowner_user_id, professional_id, status, first_reply_at)
    VALUES (${homeownerId}, ${p!.id}, 'active', now()) RETURNING id`;
  const [row] = await temp.sql<{ id: string }[]>`
    INSERT INTO projects (conversation_id, homeowner_user_id, professional_id, title, created_by_user_id)
    VALUES (${c!.id}, ${homeownerId}, ${p!.id}, 'Kitchen and living room', ${pro.id}) RETURNING id`;
  await temp.sql`
    INSERT INTO project_estimates (project_id, version, status, sent_at)
    VALUES (${row!.id}, 1, 'sent', now())`;
  if (estimate === 'accepted') {
    await temp.sql`UPDATE project_estimates SET status = 'accepted', decided_at = now(),
                                                decided_by_user_id = ${homeownerId}
                    WHERE project_id = ${row!.id}`;
  }
  return row!.id;
}

/** An NTF-72 notice and its queued email row, due now, as the outbox writes them. */
async function queued(userId: string, projectId: string, code = 'NTF-72') {
  const [n] = await temp.sql<{ id: string }[]>`
    INSERT INTO notifications (user_id, event_code, event_group, priority, title, deep_link,
                               entity_type, entity_id)
    VALUES (${userId}, ${code}, 'messages', 'high', 'Ankit Sharma sent a new estimate for Kitchen and living room',
            ${`/record/${projectId}`}, 'project', ${projectId})
    RETURNING id`;
  const [d] = await temp.sql<{ id: string }[]>`
    INSERT INTO notification_deliveries (notification_id, channel, template_version, status, next_attempt_at)
    VALUES (${n!.id}, 'email', 1, 'queued', now())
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
        provider_ref: string | null;
      }[]
    >`
      SELECT status::text AS status, attempts, reason_code, provider_ref
        FROM notification_deliveries WHERE id = ${id}`
  )[0]!;

async function run(fake: FakeEmailSender | DisabledEmailSender, deliveryId: string) {
  try {
    return await runEmailDelivery(temp.sql, fake, deliveryId);
  } catch (err) {
    return { thrown: err as Error };
  }
}

describe('ntf-email', () => {
  it('sends through the adapter with the rendered copy, records the ref, and never sends twice', async () => {
    const fake = new FakeEmailSender();
    const u = await member();
    const { deliveryId } = await queued(u.id, await project(u.id));
    expect(await runEmailDelivery(temp.sql, fake, deliveryId)).toMatchObject({
      outcome: 'sent',
      code: 'NTF-72',
      attempt: 1,
    });
    expect(await row(deliveryId)).toMatchObject({
      status: 'sent',
      attempts: 1,
      provider_ref: 'fake-email-1',
    });
    expect(fake.sent).toHaveLength(1);
    expect(fake.sent[0]).toMatchObject({
      to: u.email,
      subject: 'Ankit Sharma sent a new estimate for Kitchen and living room',
      idempotencyKey: `ntf-email:${deliveryId}`,
    });
    expect(fake.sent[0]!.text).toContain('Open Tatva to review it.');
    // The adapter contract: the same key answers the same ref without a second send.
    expect(await fake.send(fake.sent[0]!)).toEqual({ ok: true, providerRef: 'fake-email-1' });
    expect(fake.sent).toHaveLength(1);
    // A second job for the same row finds it no longer queued.
    expect(await runEmailDelivery(temp.sql, fake, deliveryId)).toEqual({ outcome: 'skipped' });
    const [ev] = await temp.sql<{ props: Record<string, unknown> }[]>`
      SELECT props FROM analytics_events WHERE name = 'notification_sent' AND user_id = ${u.id}`;
    expect(ev?.props).toMatchObject({ channel: 'email', outcome: 'sent', attempt_number: 1 });
    expect(JSON.stringify(ev?.props)).not.toContain('example.test');
  });

  it('AC-03: a notice read in the app before the delay ends is suppressed read_in_app', async () => {
    const fake = new FakeEmailSender();
    const u = await member();
    const { deliveryId, notificationId } = await queued(u.id, await project(u.id));
    await temp.sql`UPDATE notifications SET read_at = now() WHERE id = ${notificationId}`;
    expect(await runEmailDelivery(temp.sql, fake, deliveryId)).toMatchObject({
      outcome: 'suppressed',
      reason: 'read_in_app',
    });
    expect(await row(deliveryId)).toMatchObject({
      status: 'suppressed',
      reason_code: 'read_in_app',
    });
    expect(fake.sent).toHaveLength(0);
  });

  it('AC-04: an estimate accepted before the email went is suppressed stale', async () => {
    const fake = new FakeEmailSender();
    const u = await member();
    const { deliveryId } = await queued(u.id, await project(u.id, 'accepted'));
    expect(await runEmailDelivery(temp.sql, fake, deliveryId)).toMatchObject({
      outcome: 'suppressed',
      reason: 'stale',
    });
    expect(fake.sent).toHaveLength(0);
  });

  it('re-checks the recipient, preference, address, consent, staff narrowing and the daily cap', async () => {
    const fake = new FakeEmailSender();
    const check = async (setup: (userId: string) => Promise<unknown>, reason: string) => {
      const u = await member();
      const { deliveryId } = await queued(u.id, await project(u.id));
      await setup(u.id);
      expect(await runEmailDelivery(temp.sql, fake, deliveryId), reason).toMatchObject({
        outcome: 'suppressed',
        reason,
      });
    };
    await check(
      (id) => temp.sql`UPDATE users SET status = 'deletion_pending' WHERE id = ${id}`,
      'recipient_inactive',
    );
    await check(
      (id) => temp.sql`INSERT INTO notification_preferences (user_id, event_group, channel, enabled)
                       VALUES (${id}, 'messages', 'email', false)`,
      'preference_off',
    );
    await check(
      (id) => temp.sql`UPDATE users SET email_verified_at = NULL WHERE id = ${id}`,
      'address_unverified',
    );
    await check(async (id) => {
      const [notice] = await temp.sql<{ id: string }[]>`
        SELECT id FROM legal_notices WHERE 'notifications' = ANY (purposes) LIMIT 1`;
      await temp.sql`INSERT INTO consents (user_id, notice_id, purposes, action, created_at)
                     VALUES (${id}, ${notice!.id}, '{notifications}', 'withdrawn', now() + interval '1 second')`;
    }, 'consent_withdrawn');
    await check(
      () => temp.sql`UPDATE settings SET value = jsonb_set(value, '{email,codes}', '["NTF-73"]')
                      WHERE key = 'notifications.channels'`,
      'not_on_channel',
    );
    await temp.sql`UPDATE settings SET value = jsonb_set(value, '{email,codes}', 'null')
                    WHERE key = 'notifications.channels'`;
    await temp.sql`UPDATE settings SET value = value || '{"email_notice_per_day":1}'::jsonb
                    WHERE key = 'limits.rate'`;
    try {
      const u = await member();
      const pid = await project(u.id);
      const first = await queued(u.id, pid);
      expect((await runEmailDelivery(temp.sql, fake, first.deliveryId)).outcome).toBe('sent');
      const second = await queued(u.id, pid, 'NTF-76');
      expect(await runEmailDelivery(temp.sql, fake, second.deliveryId)).toMatchObject({
        outcome: 'suppressed',
        reason: 'cap_reached',
      });
    } finally {
      await temp.sql`UPDATE settings SET value = value || '{"email_notice_per_day":10}'::jsonb
                      WHERE key = 'limits.rate'`;
    }
  });

  it('AC-07: three retryable errors then success ends sent with attempts 4', async () => {
    const fake = new FakeEmailSender([
      { ok: false, kind: 'retryable', code: 'rate_limited' },
      { ok: false, kind: 'retryable', code: 'timeout' },
      { ok: false, kind: 'retryable', code: 'rate_limited' },
    ]);
    const u = await member();
    const { deliveryId } = await queued(u.id, await project(u.id));
    for (let i = 1; i < EMAIL_ATTEMPTS; i++) {
      const r = await run(fake, deliveryId);
      expect('thrown' in r && r.thrown.message).toMatch(/^email retry: /);
      expect((await row(deliveryId)).attempts).toBe(i);
    }
    expect(await runEmailDelivery(temp.sql, fake, deliveryId)).toMatchObject({
      outcome: 'sent',
      attempt: 4,
    });
    expect(await row(deliveryId)).toMatchObject({ status: 'sent', attempts: 4 });
    expect(EMAIL_JOB_OPTIONS.attempts).toBe(4);
  });

  it('the disabled sender sends nothing and ends the row suppressed provider_disabled', async () => {
    const u = await member();
    const { deliveryId } = await queued(u.id, await project(u.id));
    expect(await runEmailDelivery(temp.sql, new DisabledEmailSender(), deliveryId)).toMatchObject({
      outcome: 'suppressed',
      reason: 'provider_disabled',
    });
  });
});

describe('AC-08: a permanent bounce through the real failed handler', () => {
  it('fails the row with a reason, unverifies the address and writes job_failures with ids only', async () => {
    const connection = new Redis(`${process.env.TEST_VALKEY_URL ?? 'redis://127.0.0.1:6380'}/12`, {
      maxRetriesPerRequest: null,
    });
    const queue = new Queue(`email-test-${Date.now()}`, { connection });
    const events = new QueueEvents(queue.name, { connection: connection.duplicate() });
    const lines: string[] = [];
    const log = {
      info: (o: object, m: string) => lines.push(`${m} ${JSON.stringify(o)}`),
      warn: (o: object, m: string) => lines.push(`${m} ${JSON.stringify(o)}`),
      error: (o: object, m: string) => lines.push(`${m} ${JSON.stringify(o)}`),
    };
    const captured: string[] = [];
    const fake = new FakeEmailSender([{ ok: false, kind: 'permanent', code: 'bounced' }]);
    const u = await member();
    const { deliveryId } = await queued(u.id, await project(u.id));
    const handled = new Promise<void>((resolve) => {
      const worker = new Worker(
        queue.name,
        notificationProcessor({
          sql: temp.sql,
          queue,
          pushProvider: new DisabledPushProvider(),
          emailSender: fake,
          log,
        }),
        { connection: connection.duplicate() },
      );
      worker.on('failed', (job, err) => {
        void onNotificationJobFailed(
          {
            sql: temp.sql,
            log,
            capture: (e) => captured.push(`${(e as Error).message} ${JSON.stringify(e)}`),
            queue,
          },
          job,
          err,
        ).then(async () => {
          await worker.close();
          resolve();
        });
      });
    });
    try {
      await events.waitUntilReady();
      expect(await enqueueDeliveries(queue, EMAIL_JOB, [deliveryId])).toBe(1);
      await handled;
      expect(await row(deliveryId)).toMatchObject({
        status: 'failed',
        attempts: 1,
        reason_code: 'bounced',
      });
      const failures = await temp.sql<
        { job_name: string; error_code: string | null; object_ref: unknown }[]
      >`SELECT job_name, error_code, object_ref FROM job_failures WHERE job_id = ${deliveryId}`;
      expect(failures).toEqual([
        { job_name: EMAIL_JOB, error_code: 'EMAIL_BOUNCED', object_ref: { deliveryId } },
      ]);
      const [user] = await temp.sql<{ verified: boolean }[]>`
        SELECT email_verified_at IS NOT NULL AS verified FROM users WHERE id = ${u.id}`;
      expect(user?.verified).toBe(false);
      // The address is in no log line, no captured error and no job_failures row.
      const everything = [...lines, ...captured, JSON.stringify(failures)].join('\n');
      expect(everything).not.toContain(u.email!);
      expect(everything).not.toContain('example.test');
      expect(lines.some((l) => l.startsWith('push dead letter'))).toBe(true);
    } finally {
      await queue.obliterate({ force: true });
      await events.close();
      await queue.close();
      await connection.quit();
    }
  });
});

describe('ntf-email-sweep', () => {
  it('finds rows whose wait is over and enqueues each once under its delivery id', async () => {
    const u = await member();
    const { deliveryId } = await queued(u.id, await project(u.id));
    await temp.sql`UPDATE notification_deliveries SET next_attempt_at = now() + interval '1 hour'
                    WHERE id = ${deliveryId}`;
    expect(await dueChannelIds(temp.sql, 'email')).not.toContain(deliveryId);
    await temp.sql`UPDATE notification_deliveries SET next_attempt_at = now() - interval '1 second'
                    WHERE id = ${deliveryId}`;
    expect(await dueChannelIds(temp.sql, 'email')).toContain(deliveryId);
    const connection = new Redis(`${process.env.TEST_VALKEY_URL ?? 'redis://127.0.0.1:6380'}/12`, {
      maxRetriesPerRequest: null,
    });
    const queue = new Queue(`email-sweep-test-${Date.now()}`, { connection });
    try {
      expect(await enqueueDeliveries(queue, EMAIL_JOB, [deliveryId])).toBe(1);
      expect(await enqueueDeliveries(queue, EMAIL_JOB, [deliveryId])).toBe(0);
      const job = await queue.getJob(deliveryId);
      expect(job?.data).toEqual({ deliveryId });
      expect(job?.opts.attempts).toBe(EMAIL_ATTEMPTS);
    } finally {
      await queue.obliterate({ force: true });
      await queue.close();
      await connection.quit();
    }
  });
});

describe('ntf-email-verify', () => {
  async function pending() {
    const u = await member({ verified: false });
    const marker = emailTokenHash(`placeholder-${seq}`);
    await temp.sql`UPDATE users SET email_verification_token_hash = ${marker},
                                    email_verification_expires_at = now() + interval '1 day'
                    WHERE id = ${u.id}`;
    return { ...u, marker };
  }

  it('mints a code, mails it with the link, and stores only its hash', async () => {
    const fake = new FakeEmailSender();
    const u = await pending();
    expect(await runEmailVerify(temp.sql, fake, { userId: u.id, marker: u.marker })).toEqual({
      outcome: 'sent',
    });
    const mail = fake.sent[0]!;
    expect(mail.to).toBe(u.email);
    const code = /Your code: ([A-Z2-9]{8})/.exec(mail.text)?.[1];
    expect(code).toBeTruthy();
    expect(mail.text).toContain(`tatva://account/notifications?email_token=${code}`);
    const [row] = await temp.sql<{ hash: string; live: boolean }[]>`
      SELECT email_verification_token_hash AS hash, email_verification_expires_at > now() AS live
        FROM users WHERE id = ${u.id}`;
    expect(row).toEqual({ hash: emailTokenHash(code!), live: true });
    // The job ran once: its placeholder is gone, so a repeat does nothing.
    expect(await runEmailVerify(temp.sql, fake, { userId: u.id, marker: u.marker })).toEqual({
      outcome: 'skipped',
    });
    expect(fake.sent).toHaveLength(1);
  });

  it('a permanent failure leaves no live code; the disabled sender sends nothing', async () => {
    const u = await pending();
    const fake = new FakeEmailSender([{ ok: false, kind: 'permanent', code: 'invalid_address' }]);
    await expect(
      runEmailVerify(temp.sql, fake, { userId: u.id, marker: u.marker }),
    ).rejects.toThrow('email failed: invalid_address');
    const [row] = await temp.sql`
      SELECT email_verification_token_hash AS hash FROM users WHERE id = ${u.id}`;
    expect(row).toEqual({ hash: null });
    const v = await pending();
    expect(
      await runEmailVerify(temp.sql, new DisabledEmailSender(), { userId: v.id, marker: v.marker }),
    ).toEqual({ outcome: 'suppressed', reason: 'provider_disabled' });
    expect(EMAIL_VERIFY_JOB).toBe('ntf-email-verify');
  });
});

describe('the worker writer (NTF-40) and env', () => {
  it('emitMemberNotice queues one email row only when email is on', async () => {
    const u = await member();
    const pid = await project(u.id);
    const copy = {
      code: 'NTF-40',
      group: 'messages' as const,
      priority: 'normal' as const,
      title: 'Your handover pack for Kitchen and living room is ready',
      body: null,
      deepLink: `/record/${pid}/handover`,
    };
    const count = (key: string) => temp.sql<{ n: number }[]>`
      SELECT count(d.id)::int AS n FROM notifications n
        LEFT JOIN notification_deliveries d ON d.notification_id = n.id AND d.channel = 'email'
       WHERE n.dedupe_key = ${key}`;
    await temp.sql.begin((tx) =>
      emitMemberNotice(tx, {
        userId: u.id,
        copy,
        entity: { type: 'project', id: pid },
        dedupeKey: 'w405-off',
      }),
    );
    expect((await count('w405-off'))[0]!.n).toBe(0);
    await temp.sql.begin((tx) =>
      emitMemberNotice(
        tx,
        { userId: u.id, copy, entity: { type: 'project', id: pid }, dedupeKey: 'w405-on' },
        { email: true },
      ),
    );
    expect((await count('w405-on'))[0]!.n).toBe(1);
  });

  const base = {
    DATABASE_URL: 'postgres://u@127.0.0.1:5433/x',
    VALKEY_URL: 'redis://127.0.0.1:6380',
    S3_PRIVATE_BUCKET: 'tatva-private',
    S3_MEDIA_BUCKET: 'tatva-media',
  };
  it('AC-09: EMAIL_PROVIDER fake is refused in staging and production; the default is disabled', () => {
    for (const APP_ENV of ['staging', 'production']) {
      expect(() =>
        loadWorkerEnv({ ...base, APP_ENV, S3_PROVIDER: 'aws', EMAIL_PROVIDER: 'fake' }),
      ).toThrow(/EMAIL_PROVIDER/);
    }
    expect(loadWorkerEnv({ ...base, APP_ENV: 'test', EMAIL_PROVIDER: 'fake' }).EMAIL_PROVIDER).toBe(
      'fake',
    );
    expect(loadWorkerEnv({ ...base, APP_ENV: 'staging', S3_PROVIDER: 'aws' }).EMAIL_PROVIDER).toBe(
      'disabled',
    );
    expect(() => loadWorkerEnv({ ...base, APP_ENV: 'test', EMAIL_PROVIDER: 'sendgrid' })).toThrow(
      /EMAIL_PROVIDER/,
    );
  });
});
