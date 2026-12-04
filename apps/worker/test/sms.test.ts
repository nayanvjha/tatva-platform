import { createTempDatabase } from '@tatva/db/testing';
import { Queue, QueueEvents, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadWorkerEnv } from '../src/env';
import { dueChannelIds, enqueueDeliveries } from '../src/jobs/email';
import { notificationProcessor, onNotificationJobFailed } from '../src/jobs/notifications-worker';
import {
  runSmsDelivery,
  SMS_ATTEMPTS,
  SMS_JOB,
  SMS_JOB_OPTIONS,
  type SmsJobDeps,
} from '../src/jobs/sms';
import { DisabledEmailSender } from '../src/notify/email/email-sender';
import {
  DisabledNoticeSmsSender,
  FakeNoticeSmsSender,
  MSG91_FLOW_URL,
  Msg91NoticeSender,
  type NoticeSms,
  type NoticeSmsSender,
} from '../src/notify/sms/sms-sender';
import { emitMemberNotice } from '../src/push/member-notice';
import { DisabledPushProvider } from '../src/push/provider';

/**
 * SMS notices in the worker (Scenario 2 W4.06): the MSG91 adapter's request shape with a stubbed
 * fetch (never the network), the send-time checks and their suppression reasons, retries (AC-04),
 * a permanent failure through the real BullMQ failed handler into job_failures, the sweeper, the
 * worker writer and the env rule (AC-08). Phone numbers are made-up test numbers and the auth key a
 * plainly fake word; every path checks neither reaches a log line, a captured error or job_failures.
 */
type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
beforeAll(async () => {
  temp = await createTempDatabase();
});
afterAll(async () => {
  await temp?.drop();
});

const FAKE_KEY = 'not-a-real-msg91-key';
const TEMPLATES = { 'NTF-72': 'tmpl-estimate', 'NTF-99': 'tmpl-handover' };
const LINK = 'https://tatva.test';

let seq = 0;
async function member(opts: { status?: string } = {}) {
  seq += 1;
  const phone = `+9198773${String(seq).padStart(5, '0')}`;
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role)
    VALUES (${phone}, 'Asha Rao', ${opts.status ?? 'active'}::user_status, 'homeowner')
    RETURNING id`;
  const [notice] = await temp.sql<{ id: string }[]>`
    SELECT id FROM legal_notices WHERE 'notifications' = ANY (purposes) LIMIT 1`;
  await temp.sql`
    INSERT INTO consents (user_id, notice_id, purposes, action)
    VALUES (${u!.id}, ${notice!.id}, '{account,notifications}', 'given')`;
  return { id: u!.id, phone };
}

/** A project with a sent estimate; the professional's business name is what the SMS carries. */
async function project(homeownerId: string) {
  const pro = await member();
  const [category] = await temp.sql<{ id: string }[]>`SELECT id FROM categories LIMIT 1`;
  const [p] = await temp.sql<{ id: string }[]>`
    INSERT INTO professionals (user_id, slug, display_name, business_name, primary_category_id)
    VALUES (${pro.id}, ${`ankit-sms-${seq}`}, 'Ankit Sharma', 'Sharma Interiors', ${category!.id})
    RETURNING id`;
  const [c] = await temp.sql<{ id: string }[]>`
    INSERT INTO conversations (homeowner_user_id, professional_id, status, first_reply_at)
    VALUES (${homeownerId}, ${p!.id}, 'active', now()) RETURNING id`;
  const [row] = await temp.sql<{ id: string }[]>`
    INSERT INTO projects (conversation_id, homeowner_user_id, professional_id, title, created_by_user_id)
    VALUES (${c!.id}, ${homeownerId}, ${p!.id}, 'Kitchen and living room', ${pro.id}) RETURNING id`;
  await temp.sql`
    INSERT INTO project_estimates (project_id, version, status, sent_at)
    VALUES (${row!.id}, 1, 'sent', now())`;
  return { projectId: row!.id, proUserId: pro.id, proPhone: pro.phone };
}

/** An NTF-72 notice from the professional and its queued SMS row, due now. */
async function queued(userId: string, job: { projectId: string; proUserId: string }) {
  const [n] = await temp.sql<{ id: string }[]>`
    INSERT INTO notifications (user_id, actor_user_id, event_code, event_group, priority, title,
                               deep_link, entity_type, entity_id)
    VALUES (${userId}, ${job.proUserId}, 'NTF-72', 'messages', 'high',
            'Sharma Interiors sent a new estimate for Kitchen and living room',
            ${`/record/${job.projectId}`}, 'project', ${job.projectId})
    RETURNING id`;
  const [d] = await temp.sql<{ id: string }[]>`
    INSERT INTO notification_deliveries (notification_id, channel, template_version, status, next_attempt_at)
    VALUES (${n!.id}, 'sms', 1, 'queued', now())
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

const deps = (
  sender: NoticeSmsSender,
  templates: Readonly<Record<string, string>> = TEMPLATES,
): SmsJobDeps => ({
  sender,
  templates,
  appLink: LINK,
});

async function run(d: SmsJobDeps, deliveryId: string) {
  try {
    return await runSmsDelivery(temp.sql, d, deliveryId);
  } catch (err) {
    return { thrown: err as Error };
  }
}

const message: NoticeSms = {
  to: '+919877300001',
  templateId: 'tmpl-handover',
  vars: { name: 'Sharma Interiors', link: LINK },
  text: 'Sharma Interiors requested handover on Tatva. Open the app to check it: https://tatva.test',
};

describe('Msg91NoticeSender (stubbed fetch, never the network)', () => {
  it('posts the DLT template with the number in the body, never the URL, and reads the request id', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchStub = ((url: string, init: RequestInit) => {
      calls.push({ url, init });
      return Promise.resolve(
        new Response(JSON.stringify({ type: 'success', message: 'req0123456789abcdef' }), {
          status: 200,
        }),
      );
    }) as unknown as typeof fetch;
    const sender = new Msg91NoticeSender(FAKE_KEY, fetchStub);
    expect(await sender.send(message)).toEqual({ ok: true, providerRef: 'req0123456789abcdef' });
    expect(calls).toHaveLength(1);
    const { url, init } = calls[0]!;
    expect(url).toBe(MSG91_FLOW_URL);
    expect(url).not.toContain('9877300001');
    expect(init.method).toBe('POST');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect((init.headers as Record<string, string>).authkey).toBe(FAKE_KEY);
    expect(JSON.parse(init.body as string)).toEqual({
      template_id: 'tmpl-handover',
      short_url: '0',
      recipients: [{ mobiles: '919877300001', name: 'Sharma Interiors', link: LINK }],
    });
  });

  it('sorts answers into sent, retryable and permanent; an odd ref is stored as null', async () => {
    const answer = (status: number, body: unknown) =>
      new Msg91NoticeSender(FAKE_KEY, () =>
        Promise.resolve(new Response(JSON.stringify(body), { status })),
      );
    expect(await answer(500, {}).send(message)).toEqual({
      ok: false,
      kind: 'retryable',
      code: 'http_500',
    });
    expect(await answer(429, {}).send(message)).toMatchObject({ kind: 'retryable' });
    expect(await answer(400, {}).send(message)).toEqual({
      ok: false,
      kind: 'permanent',
      code: 'http_400',
    });
    expect(await answer(401, {}).send(message)).toMatchObject({ kind: 'permanent' });
    expect(await answer(200, { type: 'error', message: 'Invalid template' }).send(message)).toEqual(
      { ok: false, kind: 'permanent', code: 'provider_refused' },
    );
    expect(await answer(200, { request_id: 'x' }).send(message)).toEqual({
      ok: true,
      providerRef: null,
    });
    const network = new Msg91NoticeSender(FAKE_KEY, () =>
      Promise.reject(new Error('socket hang up')),
    );
    expect(await network.send(message)).toEqual({
      ok: false,
      kind: 'retryable',
      code: 'network_error',
    });
  });

  it('gives up after the timeout and answers retryable', async () => {
    const hang = ((_url: string, init: RequestInit) =>
      new Promise((_resolve, reject) => {
        init.signal!.addEventListener('abort', () =>
          reject(Object.assign(new Error('aborted'), { name: 'AbortError' })),
        );
      })) as unknown as typeof fetch;
    const sender = new Msg91NoticeSender(FAKE_KEY, hang, 20);
    expect(await sender.send(message)).toEqual({ ok: false, kind: 'retryable', code: 'timeout' });
  });
});

describe('ntf-sms', () => {
  it('sends the fixed template with the business name and the app link, and records the ref', async () => {
    const fake = new FakeNoticeSmsSender();
    const u = await member();
    const { deliveryId, notificationId } = await queued(u.id, await project(u.id));
    expect(await runSmsDelivery(temp.sql, deps(fake), deliveryId)).toMatchObject({
      outcome: 'sent',
      code: 'NTF-72',
      attempt: 1,
    });
    expect(await row(deliveryId)).toMatchObject({
      status: 'sent',
      attempts: 1,
      provider_ref: 'fake-sms-1-ref',
    });
    expect(fake.sent).toEqual([
      {
        to: u.phone,
        templateId: 'tmpl-estimate',
        vars: { name: 'Sharma Interiors', link: LINK },
        text: 'Sharma Interiors sent an estimate to review on Tatva. Open the app to check it: https://tatva.test',
      },
    ]);
    // No amount, no project title, no number in the text.
    expect(fake.sent[0]!.text).not.toContain('Kitchen');
    // The analytics event names the channel and outcome, never the number.
    const [ev] = await temp.sql<{ props: Record<string, unknown> }[]>`
      SELECT props FROM analytics_events WHERE entity_id = ${notificationId}`;
    expect(ev?.props).toMatchObject({
      channel: 'sms',
      outcome: 'sent',
      notification_key: 'NTF-72',
    });
    expect(JSON.stringify(ev)).not.toContain(u.phone.slice(3));
    // A second run does nothing: the row is no longer queued.
    expect(await runSmsDelivery(temp.sql, deps(fake), deliveryId)).toEqual({ outcome: 'skipped' });
  });

  it('AC-04: times out twice, then sends with provider_ref set', async () => {
    const fake = new FakeNoticeSmsSender([
      { ok: false, kind: 'retryable', code: 'timeout' },
      { ok: false, kind: 'retryable', code: 'timeout' },
      { ok: true, providerRef: 'msg91-req-000abc' },
    ]);
    const u = await member();
    const { deliveryId } = await queued(u.id, await project(u.id));
    for (let i = 1; i <= 2; i++) {
      const r = await run(deps(fake), deliveryId);
      expect((r as { thrown: Error }).thrown.message).toBe('sms retry: timeout');
      expect(await row(deliveryId)).toMatchObject({
        status: 'queued',
        attempts: i,
        reason_code: 'timeout',
      });
    }
    expect(await runSmsDelivery(temp.sql, deps(fake), deliveryId)).toMatchObject({
      outcome: 'sent',
      attempt: 3,
    });
    expect(await row(deliveryId)).toMatchObject({
      status: 'sent',
      attempts: 3,
      provider_ref: 'msg91-req-000abc',
    });
  });

  it('a permanent error fails at once; the last retryable attempt fails too', async () => {
    const u = await member();
    const job = await project(u.id);
    const permanent = await queued(u.id, job);
    const r = await run(
      deps(new FakeNoticeSmsSender([{ ok: false, kind: 'permanent', code: 'http_400' }])),
      permanent.deliveryId,
    );
    expect((r as { thrown: Error }).thrown.name).toBe('UnrecoverableError');
    expect(await row(permanent.deliveryId)).toMatchObject({
      status: 'failed',
      attempts: 1,
      reason_code: 'http_400',
    });
    const last = await queued(u.id, job);
    await temp.sql`UPDATE notification_deliveries SET attempts = ${SMS_ATTEMPTS - 1}
                    WHERE id = ${last.deliveryId}`;
    await run(
      deps(new FakeNoticeSmsSender([{ ok: false, kind: 'retryable', code: 'http_503' }])),
      last.deliveryId,
    );
    expect(await row(last.deliveryId)).toMatchObject({
      status: 'failed',
      attempts: SMS_ATTEMPTS,
      reason_code: 'http_503',
    });
  });

  it('suppresses with the reason when something is no longer true at send time', async () => {
    const fake = new FakeNoticeSmsSender();
    const expectSuppressed = async (deliveryId: string, reason: string, d = deps(fake)) => {
      expect(await runSmsDelivery(temp.sql, d, deliveryId)).toMatchObject({
        outcome: 'suppressed',
        reason,
      });
      expect(await row(deliveryId)).toMatchObject({ status: 'suppressed', reason_code: reason });
    };

    // Read in the app first.
    const a = await member();
    const ja = await project(a.id);
    const read = await queued(a.id, ja);
    await temp.sql`UPDATE notifications SET read_at = now() WHERE id = ${read.notificationId}`;
    await expectSuppressed(read.deliveryId, 'read_in_app');

    // Stale: the estimate is no longer waiting.
    const stale = await queued(a.id, ja);
    await temp.sql`UPDATE project_estimates SET status = 'accepted', decided_at = now(),
                                                decided_by_user_id = ${a.id}
                    WHERE project_id = ${ja.projectId}`;
    await expectSuppressed(stale.deliveryId, 'stale');

    // SMS off for messages.
    const b = await member();
    const off = await queued(b.id, await project(b.id));
    await temp.sql`INSERT INTO notification_preferences (user_id, event_group, channel, enabled)
                   VALUES (${b.id}, 'messages', 'sms', false)`;
    await expectSuppressed(off.deliveryId, 'preference_off');

    // The person asked for deletion since.
    const c = await member();
    const gone = await queued(c.id, await project(c.id));
    await temp.sql`UPDATE users SET status = 'deletion_pending' WHERE id = ${c.id}`;
    await expectSuppressed(gone.deliveryId, 'recipient_inactive');

    // The template id was removed from the map since the row was written.
    const e = await member();
    const untemplated = await queued(e.id, await project(e.id));
    await expectSuppressed(
      untemplated.deliveryId,
      'not_on_channel',
      deps(fake, { 'NTF-99': 'tmpl-handover' }),
    );

    // No provider: nothing is sent.
    const f = await member();
    const disabled = await queued(f.id, await project(f.id));
    await expectSuppressed(
      disabled.deliveryId,
      'provider_disabled',
      deps(new DisabledNoticeSmsSender()),
    );
    expect(fake.sent).toHaveLength(0);
  });

  it('AC-03: the daily caps per person and per job suppress with cap_reached', async () => {
    const fake = new FakeNoticeSmsSender();
    await temp.sql`UPDATE settings SET value = value || '{"sms_notice_per_day":1,"sms_notice_per_job_day":10}'::jsonb
                    WHERE key = 'limits.rate'`;
    try {
      const u = await member();
      const job = await project(u.id);
      const first = await queued(u.id, job);
      expect(await runSmsDelivery(temp.sql, deps(fake), first.deliveryId)).toMatchObject({
        outcome: 'sent',
      });
      const second = await queued(u.id, job);
      expect(await runSmsDelivery(temp.sql, deps(fake), second.deliveryId)).toMatchObject({
        outcome: 'suppressed',
        reason: 'cap_reached',
      });
      // Per job: another person on the same job, with the job cap at 1.
      await temp.sql`UPDATE settings SET value = value || '{"sms_notice_per_day":10,"sms_notice_per_job_day":1}'::jsonb
                      WHERE key = 'limits.rate'`;
      const other = await member();
      const third = await queued(other.id, job);
      expect(await runSmsDelivery(temp.sql, deps(fake), third.deliveryId)).toMatchObject({
        outcome: 'suppressed',
        reason: 'cap_reached',
      });
    } finally {
      await temp.sql`UPDATE settings SET value = value || '{"sms_notice_per_day":3,"sms_notice_per_job_day":4}'::jsonb
                      WHERE key = 'limits.rate'`;
    }
  });
});

describe('a permanent failure through the real failed handler', () => {
  it('fails the row and writes job_failures with ids only: never the number or the key', async () => {
    const connection = new Redis(`${process.env.TEST_VALKEY_URL ?? 'redis://127.0.0.1:6380'}/12`, {
      maxRetriesPerRequest: null,
    });
    const queue = new Queue(`sms-test-${Date.now()}`, { connection });
    const events = new QueueEvents(queue.name, { connection: connection.duplicate() });
    const lines: string[] = [];
    const log = {
      info: (o: object, m: string) => lines.push(`${m} ${JSON.stringify(o)}`),
      warn: (o: object, m: string) => lines.push(`${m} ${JSON.stringify(o)}`),
      error: (o: object, m: string) => lines.push(`${m} ${JSON.stringify(o)}`),
    };
    const captured: string[] = [];
    // The real adapter with a stubbed fetch that refuses the number.
    const sender = new Msg91NoticeSender(FAKE_KEY, () =>
      Promise.resolve(
        new Response(JSON.stringify({ type: 'error', message: 'invalid mobile' }), { status: 400 }),
      ),
    );
    const u = await member();
    const { deliveryId } = await queued(u.id, await project(u.id));
    const handled = new Promise<void>((resolve) => {
      const worker = new Worker(
        queue.name,
        notificationProcessor({
          sql: temp.sql,
          queue,
          pushProvider: new DisabledPushProvider(),
          emailSender: new DisabledEmailSender(),
          sms: deps(sender),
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
      expect(await enqueueDeliveries(queue, SMS_JOB, [deliveryId], SMS_JOB_OPTIONS)).toBe(1);
      await handled;
      expect(await row(deliveryId)).toMatchObject({
        status: 'failed',
        attempts: 1,
        reason_code: 'http_400',
      });
      const failures = await temp.sql<
        { job_name: string; error_code: string | null; object_ref: unknown }[]
      >`SELECT job_name, error_code, object_ref FROM job_failures WHERE job_id = ${deliveryId}`;
      expect(failures).toEqual([
        { job_name: SMS_JOB, error_code: 'SMS_HTTP_400', object_ref: { deliveryId } },
      ]);
      const [all] = await temp.sql<{ text: string }[]>`
        SELECT coalesce(string_agg(row_to_json(f)::text, ' '), '') AS text FROM job_failures f`;
      const everything = [...lines, ...captured, JSON.stringify(failures), all!.text].join('\n');
      expect(everything).not.toContain(u.phone);
      expect(everything).not.toContain(u.phone.slice(3));
      expect(everything).not.toContain(FAKE_KEY);
      expect(everything).not.toContain('Sharma Interiors');
    } finally {
      await queue.obliterate({ force: true });
      await events.close();
      await queue.close();
      await connection.quit();
    }
  });
});

describe('ntf-sms-sweep, the worker writer and env', () => {
  it('finds due SMS rows and enqueues each once with the SMS job options', async () => {
    const u = await member();
    const { deliveryId } = await queued(u.id, await project(u.id));
    await temp.sql`UPDATE notification_deliveries SET next_attempt_at = now() + interval '1 hour'
                    WHERE id = ${deliveryId}`;
    expect(await dueChannelIds(temp.sql, 'sms')).not.toContain(deliveryId);
    await temp.sql`UPDATE notification_deliveries SET next_attempt_at = now() - interval '1 second'
                    WHERE id = ${deliveryId}`;
    expect(await dueChannelIds(temp.sql, 'sms')).toContain(deliveryId);
    expect(await dueChannelIds(temp.sql, 'email')).not.toContain(deliveryId);
    const connection = new Redis(`${process.env.TEST_VALKEY_URL ?? 'redis://127.0.0.1:6380'}/12`, {
      maxRetriesPerRequest: null,
    });
    const queue = new Queue(`sms-sweep-test-${Date.now()}`, { connection });
    try {
      expect(await enqueueDeliveries(queue, SMS_JOB, [deliveryId], SMS_JOB_OPTIONS)).toBe(1);
      expect(await enqueueDeliveries(queue, SMS_JOB, [deliveryId], SMS_JOB_OPTIONS)).toBe(0);
      const job = await queue.getJob(deliveryId);
      expect(job?.name).toBe(SMS_JOB);
      expect(job?.opts.attempts).toBe(SMS_ATTEMPTS);
    } finally {
      await queue.obliterate({ force: true });
      await queue.close();
      await connection.quit();
    }
  });

  it('emitMemberNotice queues an SMS row only with a template map, and only for an SMS code', async () => {
    const u = await member();
    const { projectId } = await project(u.id);
    const copy = (code: string) => ({
      code,
      group: 'messages' as const,
      priority: 'high' as const,
      title: 'Handover is ready for your review',
      body: null,
      deepLink: `/record/${projectId}/handover`,
    });
    const count = (key: string) => temp.sql<{ n: number }[]>`
      SELECT count(d.id)::int AS n FROM notifications n
        LEFT JOIN notification_deliveries d ON d.notification_id = n.id AND d.channel = 'sms'
       WHERE n.dedupe_key = ${key}`;
    const emit = (key: string, code: string, sms: Record<string, string> | null) =>
      temp.sql.begin((tx) =>
        emitMemberNotice(
          tx,
          {
            userId: u.id,
            copy: copy(code),
            entity: { type: 'project', id: projectId },
            dedupeKey: key,
          },
          { email: false, sms },
        ),
      );
    await emit('w406-off', 'NTF-99', null);
    expect((await count('w406-off'))[0]!.n).toBe(0);
    await emit('w406-on', 'NTF-99', TEMPLATES);
    expect((await count('w406-on'))[0]!.n).toBe(1);
    await emit('w406-ntf40', 'NTF-40', TEMPLATES);
    expect((await count('w406-ntf40'))[0]!.n).toBe(0);
  });

  const base = {
    DATABASE_URL: 'postgres://u@127.0.0.1:5433/x',
    VALKEY_URL: 'redis://127.0.0.1:6380',
    S3_PRIVATE_BUCKET: 'tatva-private',
    S3_MEDIA_BUCKET: 'tatva-media',
  };
  it('AC-08: SMS_NOTICE_PROVIDER fake is refused in staging and production; msg91 needs its key and templates', () => {
    for (const APP_ENV of ['staging', 'production']) {
      expect(() =>
        loadWorkerEnv({ ...base, APP_ENV, S3_PROVIDER: 'aws', SMS_NOTICE_PROVIDER: 'fake' }),
      ).toThrow(/SMS_NOTICE_PROVIDER/);
    }
    expect(
      loadWorkerEnv({ ...base, APP_ENV: 'staging', S3_PROVIDER: 'aws' }).SMS_NOTICE_PROVIDER,
    ).toBe('disabled');
    expect(
      loadWorkerEnv({ ...base, APP_ENV: 'test', SMS_NOTICE_PROVIDER: 'fake' }).SMS_NOTICE_PROVIDER,
    ).toBe('fake');
    expect(() => loadWorkerEnv({ ...base, APP_ENV: 'test', SMS_NOTICE_PROVIDER: 'msg91' })).toThrow(
      /SMS_NOTICE_PROVIDER/,
    );
    expect(() =>
      loadWorkerEnv({ ...base, APP_ENV: 'test', MSG91_NOTICE_TEMPLATES: '{"NTF-10":"tmpl-x"}' }),
    ).toThrow(/MSG91_NOTICE_TEMPLATES/);
    const ok = loadWorkerEnv({
      ...base,
      APP_ENV: 'test',
      SMS_NOTICE_PROVIDER: 'msg91',
      MSG91_AUTH_KEY: FAKE_KEY,
      MSG91_NOTICE_TEMPLATES: JSON.stringify(TEMPLATES),
    });
    expect(ok.SMS_NOTICE_PROVIDER).toBe('msg91');
  });
});
