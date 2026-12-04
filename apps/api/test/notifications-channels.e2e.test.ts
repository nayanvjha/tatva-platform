import { createHash, randomUUID } from 'node:crypto';
import { ErrorEnvelope, NoticeEmail, NotificationPreferences } from '@tatva/contracts';
import { EMAIL_VERIFY_JOB } from '@tatva/storage';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { NOTIFICATION_JOBS } from '../src/infra/infra.module';
import { NTF } from '../src/modules/notifications/catalogue';
import { NotificationService } from '../src/modules/notifications/notification.service';
import { conversationKit } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * Scenario 2 W4.05: email rows on the existing outbox (AC-01, AC-02, AC-05, AC-06), the per-channel
 * preferences, and setting and verifying the address. EMAIL_PROVIDER is `fake` for this file only;
 * every other suite runs with the default `disabled` (no email rows at all). Addresses are made-up
 * `example.test` ones; nothing here sends mail (the API never does, the worker does).
 *
 * W4.06 adds SMS rows on the same outbox (AC-01, AC-02, AC-07) and the SMS preference rows, with
 * SMS_NOTICE_PROVIDER `fake` and a made-up template map that leaves NTF-93 out. The webhook is in
 * sms-status-webhook.e2e.test.ts; the disabled default in notifications-api.e2e.test.ts.
 */
let h: Harness;
let k: ReturnType<typeof conversationKit>;
let notifications: NotificationService;
const server = () => h.app.getHttpServer();
const errorCode = (body: unknown) => ErrorEnvelope.parse(body).error.code;
const API = '/api/v1';
const PREFS = `${API}/me/notification-preferences`;
const hash = (t: string) => createHash('sha256').update(t).digest('hex');
/** Made-up DLT template ids; NTF-93 has none on purpose (AC-02). */
const SMS_TEMPLATES = {
  'NTF-72': 'tmpl-estimate',
  'NTF-99': 'tmpl-handover',
  'NTF-41': 'tmpl-closed',
};

beforeAll(async () => {
  process.env.EMAIL_PROVIDER = 'fake';
  process.env.SMS_NOTICE_PROVIDER = 'fake';
  process.env.MSG91_NOTICE_TEMPLATES = JSON.stringify(SMS_TEMPLATES);
  h = await createHarness({ valkeyDb: 6 });
  k = conversationKit(h, '9781');
  notifications = h.app.get(NotificationService);
});
afterAll(async () => {
  delete process.env.EMAIL_PROVIDER;
  delete process.env.SMS_NOTICE_PROVIDER;
  delete process.env.MSG91_NOTICE_TEMPLATES;
  await h?.close();
});
beforeEach(async () => {
  await h.valkey.flushdb();
});

let n = 0;
/** A member whose address is verified (straight into the row; the route path is tested below). */
async function withVerifiedEmail(name = 'Priya Kapoor') {
  const m = await k.homeowner(name, 'homeowner');
  await h.db.sql`UPDATE users SET email = ${`member${n++}@example.test`}, email_verified_at = now()
                  WHERE id = ${m.userId}`;
  return m;
}

/** A project notice the way the project record writes it (`ProjectRecordService.notify`). */
async function emitEstimate(
  userId: string,
  actorUserId: string | null,
  dedupeKey: string = randomUUID(),
) {
  const projectId = randomUUID();
  return h.db.db.transaction((tx) =>
    notifications.emit(tx as never, {
      userId,
      copy: NTF.estimateToReview('Ankit Sharma', 'Kitchen and living room', projectId, false),
      entity: { type: 'project', id: projectId },
      dedupeKey,
      actorUserId: actorUserId ?? undefined,
    }),
  );
}

const emailRows = (notificationId: string) =>
  h.db.sql<
    {
      status: string;
      template_version: number;
      push_title: string | null;
      device_id: string | null;
      delay_min: number;
    }[]
  >`
    SELECT status::text AS status, template_version, push_title, device_id,
           round(extract(epoch FROM next_attempt_at - created_at) / 60)::int AS delay_min
      FROM notification_deliveries WHERE notification_id = ${notificationId} AND channel = 'email'`;

const prefs = async (token: string, query = '?channels=email') =>
  NotificationPreferences.parse(
    (await request(server()).get(`${PREFS}${query}`).set(bearer(token)).expect(200)).body,
  );

describe('the email outbox (W4.05)', () => {
  it('AC-01 through the real route: a sent estimate queues one email for the homeowner, none for the sender', async () => {
    await h.db.sql`
      INSERT INTO settings (key, value, description) VALUES ('features.project_record', '{"enabled":true}', 'test')
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
    await h.db
      .sql`UPDATE settings SET value = value || '{"project_create_per_day":100,"estimate_send_per_hour":100}'::jsonb
                    WHERE key = 'limits.rate'`;
    const ho = await withVerifiedEmail('Priya Kapoor');
    const pro = await k.verifiedPro('Ankit Sharma');
    await h.db
      .sql`UPDATE users SET email = 'ankit@example.test', email_verified_at = now() WHERE id = ${pro.userId}`;
    const conv = (await k.enquire(ho.token, pro.proId)).conversation.id;
    await request(server())
      .post(`${API}/conversations/${conv}/messages`)
      .set(bearer(pro.token))
      .send({ body: 'Happy to help with this.', client_msg_id: randomUUID() })
      .expect(201);
    const call = (method: 'post' | 'put', path: string, body: object) => {
      const agent = request(server());
      const r = method === 'post' ? agent.post(`${API}${path}`) : agent.put(`${API}${path}`);
      return r
        .set(bearer(pro.token))
        .set('X-Tatva-Message-Kinds', 'brief,document,project_event')
        .send(body);
    };
    const project = await call('post', `/conversations/${conv}/projects`, {
      title: 'Kitchen and living room',
    }).expect(201);
    await call('put', `/projects/${project.body.id}/estimates/draft`, {
      lines: [
        {
          room: 'Kitchen',
          kind: 'item',
          label: 'Base cabinets',
          quantity: 2,
          unit: 'running_ft',
          rate_paise: 50_000,
          spec: null,
          source: null,
        },
      ],
      payment_terms: 'Half before work starts, half at handover.',
      gst_mode: null,
      gst_rate_percent: null,
    }).expect(200);
    await call('post', `/projects/${project.body.id}/estimates/draft/send`, {}).expect(200);
    const rows = await h.db.sql<{ user_id: string; event_code: string; status: string }[]>`
      SELECT n.user_id, n.event_code, d.status::text AS status
        FROM notifications n JOIN notification_deliveries d ON d.notification_id = n.id AND d.channel = 'email'
       WHERE n.entity_id = ${project.body.id}`;
    expect(rows).toEqual([{ user_id: ho.userId, event_code: 'NTF-71', status: 'queued' }]);
  });

  it('AC-01: a verified address with email on gets exactly one queued email row, after the delay', async () => {
    const ho = await withVerifiedEmail();
    const id = await emitEstimate(ho.userId, null);
    const rows = await emailRows(id!);
    expect(rows).toEqual([
      { status: 'queued', template_version: 1, push_title: null, device_id: null, delay_min: 60 },
    ]);
  });

  it('AC-02: the same event emitted twice with one dedupe key is one notice and one email row', async () => {
    const ho = await withVerifiedEmail();
    const key = `ntf72:${randomUUID()}`;
    const first = await emitEstimate(ho.userId, null, key);
    const second = await emitEstimate(ho.userId, null, key);
    expect(second).toBeNull();
    const [count] = await h.db.sql<{ notices: number; emails: number }[]>`
      SELECT count(DISTINCT n.id)::int AS notices, count(d.id)::int AS emails
        FROM notifications n LEFT JOIN notification_deliveries d
          ON d.notification_id = n.id AND d.channel = 'email'
       WHERE n.user_id = ${ho.userId} AND n.dedupe_key = ${key}`;
    expect(count).toEqual({ notices: 1, emails: 1 });
    expect(first).toBeTruthy();
  });

  it('AC-05: email off for messages writes no email row; push stays on', async () => {
    const ho = await withVerifiedEmail();
    const res = await request(server())
      .put(`${PREFS}?channels=email`)
      .set(bearer(ho.token))
      .send({ groups: [{ group: 'messages', channel: 'email', enabled: false }] })
      .expect(200);
    const p = NotificationPreferences.parse(res.body);
    expect(p.groups.filter((g) => g.group === 'messages')).toEqual([
      { group: 'messages', channel: 'push', enabled: true, locked: false },
      { group: 'messages', channel: 'email', enabled: false, locked: false },
    ]);
    const id = await emitEstimate(ho.userId, null);
    expect(await emailRows(id!)).toEqual([]);
    const [ev] = await h.db.sql<{ props: Record<string, unknown> }[]>`
      SELECT props FROM analytics_events WHERE name = 'notification_pref_changed' AND user_id = ${ho.userId}`;
    expect(ev?.props).toEqual({ notification_key: 'messages', channel: 'email', enabled: false });
  });

  it('AC-06: an unverified address, or none, writes no email row', async () => {
    const pending = await k.homeowner('Rahul Verma', 'homeowner');
    await h.db.sql`UPDATE users SET email = 'pending@example.test' WHERE id = ${pending.userId}`;
    expect(await emailRows((await emitEstimate(pending.userId, null))!)).toEqual([]);
    const none = await k.homeowner('Sanjana Iyer', 'homeowner');
    expect(await emailRows((await emitEstimate(none.userId, null))!)).toEqual([]);
  });

  it('never for a locked group, a block, withdrawn consent, or a code staff switched off', async () => {
    const ho = await withVerifiedEmail('Neha Jain');
    // NTF-37 (security, locked) is not an email code.
    const locked = await h.db.db.transaction((tx) =>
      notifications.emit(tx as never, {
        userId: ho.userId,
        copy: NTF.deletionRequested(new Date(Date.now() + 14 * 86_400_000)),
        dedupeKey: randomUUID(),
      }),
    );
    expect(await emailRows(locked!)).toEqual([]);

    const other = await k.homeowner('Kavya Rao', 'homeowner');
    await h.db
      .sql`INSERT INTO blocks (blocker_user_id, blocked_user_id) VALUES (${ho.userId}, ${other.userId})`;
    expect(await emitEstimate(ho.userId, other.userId)).toBeNull();

    await h.db.sql`
      UPDATE settings SET value = '{"email":{"codes":["NTF-73"],"send_delay_min":60,"verify_token_hours":24}}'
       WHERE key = 'notifications.channels'`;
    try {
      expect(await emailRows((await emitEstimate(ho.userId, null))!)).toEqual([]);
    } finally {
      await h.db.sql`
        UPDATE settings SET value = '{"email":{"codes":null,"send_delay_min":60,"verify_token_hours":24}}'
         WHERE key = 'notifications.channels'`;
    }

    const [notice] = await h.db.sql<{ id: string }[]>`
      SELECT id FROM legal_notices WHERE 'notifications' = ANY (purposes) LIMIT 1`;
    await h.db.sql`INSERT INTO consents (user_id, notice_id, purposes, action)
                   VALUES (${ho.userId}, ${notice!.id}, '{notifications}', 'withdrawn')`;
    expect(await emailRows((await emitEstimate(ho.userId, null))!)).toEqual([]);
  });
});

describe('preferences with email (W4.05)', () => {
  it('a push-only request gets exactly the old answer; channels=email adds rows and the state', async () => {
    const ho = await k.homeowner('Asha Rao', 'homeowner');
    const old = (await request(server()).get(PREFS).set(bearer(ho.token)).expect(200)).body as {
      groups: { channel: string }[];
    };
    expect(Object.keys(old).sort()).toEqual(['device', 'groups', 'push_available']);
    expect(old.groups.every((g) => g.channel === 'push')).toBe(true);

    const p = await prefs(ho.token);
    // Email rows only for groups with an email code: the locked groups have none.
    expect(p.groups.filter((g) => g.channel === 'email')).toEqual([
      { group: 'messages', channel: 'email', enabled: true, locked: false },
    ]);
    expect(p).toMatchObject({ email_available: false, email: { address: null, status: 'none' } });
  });

  it('an email row for a locked group answers 422; an unknown channel answers 400', async () => {
    const ho = await k.homeowner('Asha Rao', 'homeowner');
    const res = await request(server())
      .put(PREFS)
      .set(bearer(ho.token))
      .send({ groups: [{ group: 'security', channel: 'email', enabled: false }] })
      .expect(422);
    expect(errorCode(res.body)).toBe('LOCKED_PREFERENCE');
    await request(server())
      .put(PREFS)
      .set(bearer(ho.token))
      .send({ groups: [{ group: 'messages', channel: 'fax', enabled: false }] })
      .expect(400);
  });
});

describe('setting and verifying the address (W4.05)', () => {
  it('PUT /me/email answers 202 pending and queues one job with ids only', async () => {
    const ho = await k.homeowner('Ishaan Mehta', 'homeowner');
    const res = await request(server())
      .put(`${API}/me/email`)
      .set(bearer(ho.token))
      .send({ email: '  Ishaan@Example.TEST ' })
      .expect(202);
    expect(NoticeEmail.parse(res.body)).toEqual({
      address: 'ishaan@example.test',
      status: 'pending',
    });
    const [u] = await h.db.sql<{ email: string; verified: boolean; hash: string | null }[]>`
      SELECT email::text AS email, email_verified_at IS NOT NULL AS verified,
             email_verification_token_hash AS hash FROM users WHERE id = ${ho.userId}`;
    expect(u).toMatchObject({ email: 'ishaan@example.test', verified: false });
    expect(u!.hash).toMatch(/^[0-9a-f]{64}$/);
    const queue = h.app.get<Queue>(NOTIFICATION_JOBS);
    const jobs = (await queue.getJobs(['waiting', 'delayed'])).filter(
      (j) => j.name === EMAIL_VERIFY_JOB && j.data.userId === ho.userId,
    );
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.data).toEqual({ userId: ho.userId, marker: u!.hash });
    expect(JSON.stringify(jobs[0]!.data)).not.toContain('example.test');
    expect((await prefs(ho.token)).email).toEqual({
      address: 'ishaan@example.test',
      status: 'pending',
    });
    // The address never reaches analytics.
    const leaked = await h.db.sql`
      SELECT 1 FROM analytics_events WHERE props::text ILIKE '%example.test%'`;
    expect(leaked).toHaveLength(0);
    await queue.obliterate({ force: true });
  });

  it('verifies with the right code only; wrong, malformed and expired codes are 400', async () => {
    const ho = await k.homeowner('Ira Sen', 'homeowner');
    await request(server())
      .put(`${API}/me/email`)
      .set(bearer(ho.token))
      .send({ email: 'ira@example.test' })
      .expect(202);
    // The worker mints the code; here it is written straight in, as its hash.
    await h.db.sql`UPDATE users SET email_verification_token_hash = ${hash('ABCD2345')}
                    WHERE id = ${ho.userId}`;
    const verify = (token: string) =>
      request(server()).post(`${API}/me/email/verify`).set(bearer(ho.token)).send({ token });
    expect(errorCode((await verify('WXYZ2345').expect(400)).body)).toBe('VALIDATION_FAILED');
    expect(errorCode((await verify('not-a-code!').expect(400)).body)).toBe('VALIDATION_FAILED');
    expect(NoticeEmail.parse((await verify('abcd-2345').expect(200)).body)).toEqual({
      address: 'ira@example.test',
      status: 'verified',
    });
    expect(await prefs(ho.token)).toMatchObject({ email_available: true });
    // Used once: the same code does not verify again.
    await verify('ABCD2345').expect(400);

    // A new address goes back to pending; an expired code is refused.
    await request(server())
      .put(`${API}/me/email`)
      .set(bearer(ho.token))
      .send({ email: 'ira.new@example.test' })
      .expect(202);
    await h.db.sql`UPDATE users SET email_verification_token_hash = ${hash('EFGH2345')},
                          email_verification_expires_at = now() - interval '1 minute'
                    WHERE id = ${ho.userId}`;
    await verify('EFGH2345').expect(400);
    expect((await prefs(ho.token)).email).toEqual({
      address: 'ira.new@example.test',
      status: 'expired',
    });
  });

  it('the same verified address is a no-op; bad addresses are 400; the daily mail cap answers 429', async () => {
    const ho = await withVerifiedEmail('Om Prakash');
    const [u] = await h.db.sql<
      { email: string }[]
    >`SELECT email::text AS email FROM users WHERE id = ${ho.userId}`;
    const same = await request(server())
      .put(`${API}/me/email`)
      .set(bearer(ho.token))
      .send({ email: u!.email })
      .expect(202);
    expect(same.body).toEqual({ address: u!.email, status: 'verified' });
    await request(server())
      .put(`${API}/me/email`)
      .set(bearer(ho.token))
      .send({ email: 'no address' })
      .expect(400);
    // The guard counts every call, the refused address too: 2 so far, 3 more reach the cap of 5.
    for (let i = 0; i < 3; i++) {
      await request(server())
        .put(`${API}/me/email`)
        .set(bearer(ho.token))
        .send({ email: `om${i}@example.test` })
        .expect(202);
    }
    const capped = await request(server())
      .put(`${API}/me/email`)
      .set(bearer(ho.token))
      .send({ email: 'om9@example.test' })
      .expect(429);
    expect(errorCode(capped.body)).toBe('RATE_LIMITED');
    await h.app.get<Queue>(NOTIFICATION_JOBS).obliterate({ force: true });
  });

  it('a bounce shows as a problem until the address is verified again', async () => {
    const ho = await withVerifiedEmail('Tara Das');
    const id = await emitEstimate(ho.userId, null);
    // What the worker does on a permanent bounce (apps/worker/src/jobs/email.ts).
    await h.db.sql`UPDATE notification_deliveries SET status = 'failed', reason_code = 'bounced'
                    WHERE notification_id = ${id} AND channel = 'email'`;
    await h.db.sql`UPDATE users SET email_verified_at = NULL WHERE id = ${ho.userId}`;
    expect((await prefs(ho.token)).email?.status).toBe('problem');
    expect(await emailRows((await emitEstimate(ho.userId, null))!)).toEqual([]);
  });
});

const smsRows = (notificationId: string) =>
  h.db.sql<
    { status: string; template_version: number; push_title: string | null; delay_min: number }[]
  >`
    SELECT status::text AS status, template_version, push_title,
           round(extract(epoch FROM next_attempt_at - created_at) / 60)::int AS delay_min
      FROM notification_deliveries WHERE notification_id = ${notificationId} AND channel = 'sms'`;

/** A notice of `code` the way its service writes it, to `userId`. */
function emitCode(userId: string, code: 'NTF-93' | 'NTF-99' | 'NTF-17', actorUserId?: string) {
  const projectId = randomUUID();
  const copy =
    code === 'NTF-93'
      ? NTF.milestoneSubmitted('Ankit Sharma', 'Shutters fitted', projectId, randomUUID())
      : code === 'NTF-99'
        ? NTF.handoverRequested('Ankit Sharma', 'Kitchen and living room', projectId)
        : { ...NTF.handoverRequested('Ankit Sharma', 'Kitchen', projectId), code: 'NTF-17' };
  return h.db.db.transaction((tx) =>
    notifications.emit(tx as never, {
      userId,
      copy,
      entity: { type: 'project', id: projectId },
      dedupeKey: randomUUID(),
      actorUserId,
    }),
  );
}

describe('the SMS outbox (W4.06)', () => {
  it('AC-01 through the real routes: a handover request queues exactly one SMS for the homeowner', async () => {
    await h.db.sql`
      INSERT INTO settings (key, value, description) VALUES ('features.project_record', '{"enabled":true}', 'test')
      ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
    await h.db
      .sql`UPDATE settings SET value = value || '{"project_create_per_day":100,"estimate_send_per_hour":100}'::jsonb
                    WHERE key = 'limits.rate'`;
    const ho = await k.homeowner('Meera Joshi', 'homeowner');
    const pro = await k.verifiedPro('Rohan Verma');
    const conv = (await k.enquire(ho.token, pro.proId)).conversation.id;
    await request(server())
      .post(`${API}/conversations/${conv}/messages`)
      .set(bearer(pro.token))
      .send({ body: 'Happy to help with this.', client_msg_id: randomUUID() })
      .expect(201);
    const call = (token: string, method: 'post' | 'put', path: string, body: object) => {
      const agent = request(server());
      const r = method === 'post' ? agent.post(`${API}${path}`) : agent.put(`${API}${path}`);
      return r
        .set(bearer(token))
        .set('X-Tatva-Message-Kinds', 'brief,document,project_event')
        .send(body);
    };
    const project = await call(pro.token, 'post', `/conversations/${conv}/projects`, {
      title: 'Kitchen and living room',
    }).expect(201);
    const pid = project.body.id as string;
    await call(pro.token, 'put', `/projects/${pid}/estimates/draft`, {
      lines: [
        {
          room: 'Kitchen',
          kind: 'item',
          label: 'Base cabinets',
          quantity: 2,
          unit: 'running_ft',
          rate_paise: 50_000,
          spec: null,
          source: null,
        },
      ],
      payment_terms: 'Half before work starts, half at handover.',
      gst_mode: null,
      gst_rate_percent: null,
    }).expect(200);
    const sent = await call(pro.token, 'post', `/projects/${pid}/estimates/draft/send`, {}).expect(
      200,
    );
    await call(ho.token, 'post', `/projects/${pid}/estimates/1/accept`, {
      version: 1,
      total_paise: sent.body.total_paise,
    }).expect(200);
    const asked = await call(pro.token, 'post', `/projects/${pid}/handover/request`, {});
    expect(asked.status, JSON.stringify(asked.body)).toBe(200);
    const rows = await h.db.sql<
      { user_id: string; event_code: string; status: string; delay_min: number }[]
    >`
      SELECT n.user_id, n.event_code, d.status::text AS status,
             round(extract(epoch FROM d.next_attempt_at - d.created_at) / 60)::int AS delay_min
        FROM notifications n JOIN notification_deliveries d ON d.notification_id = n.id AND d.channel = 'sms'
       WHERE n.entity_id = ${pid}`;
    // NTF-71 (first estimate) and NTF-73 (accepted) are not SMS codes: only the handover request.
    expect(rows).toEqual([
      { user_id: ho.userId, event_code: 'NTF-99', status: 'queued', delay_min: 15 },
    ]);
  });

  it('one SMS row per notice: no push copy, template version 1; a repeated dedupe key is a no-op', async () => {
    const ho = await k.homeowner('Kavya Nair', 'homeowner');
    const key = randomUUID();
    const id = await emitEstimate(ho.userId, null, key);
    expect(await smsRows(id!)).toEqual([
      { status: 'queued', template_version: 1, push_title: null, delay_min: 15 },
    ]);
    expect(await emitEstimate(ho.userId, null, key)).toBeNull();
    expect(await smsRows(id!)).toHaveLength(1);
  });

  it('AC-02: a code without a template id, and a code that is not an SMS code, write no SMS row', async () => {
    const ho = await k.homeowner('Kabir Das', 'homeowner');
    expect(await smsRows((await emitCode(ho.userId, 'NTF-93'))!)).toEqual([]);
    expect(await smsRows((await emitCode(ho.userId, 'NTF-17'))!)).toEqual([]);
    expect(await smsRows((await emitCode(ho.userId, 'NTF-99'))!)).toHaveLength(1);
  });

  it('AC-07: SMS off for messages writes no SMS row; push and email choices are separate', async () => {
    const ho = await withVerifiedEmail('Tara Menon');
    const p = NotificationPreferences.parse(
      (
        await request(server())
          .put(`${PREFS}?channels=email,sms`)
          .set(bearer(ho.token))
          .send({ groups: [{ group: 'messages', channel: 'sms', enabled: false }] })
          .expect(200)
      ).body,
    );
    expect(p.groups.find((g) => g.channel === 'sms')).toMatchObject({ enabled: false });
    expect(p.groups.find((g) => g.channel === 'email')).toMatchObject({ enabled: true });
    expect(p.groups.find((g) => g.channel === 'push' && g.group === 'messages')).toMatchObject({
      enabled: true,
    });
    const id = await emitEstimate(ho.userId, null);
    expect(await smsRows(id!)).toEqual([]);
    expect(await emailRows(id!)).toHaveLength(1);
    const [ev] = await h.db.sql<{ props: Record<string, unknown> }[]>`
      SELECT props FROM analytics_events WHERE name = 'notification_pref_changed' AND user_id = ${ho.userId}`;
    expect(ev?.props).toEqual({ notification_key: 'messages', channel: 'sms', enabled: false });
  });

  it('no SMS row without notification consent, or to a suspended member', async () => {
    const ho = await k.homeowner('Ira Sen', 'homeowner');
    await h.db.sql`
      INSERT INTO consents (user_id, notice_id, purposes, action)
      SELECT ${ho.userId}, id, '{notifications}', 'withdrawn' FROM legal_notices
       WHERE 'notifications' = ANY (purposes) LIMIT 1`;
    expect(await smsRows((await emitEstimate(ho.userId, null))!)).toEqual([]);
    const other = await k.homeowner('Dev Malhotra', 'homeowner');
    await h.db.sql`UPDATE users SET status = 'suspended', suspended_at = now(),
                                    suspension_reason_code = 'other' WHERE id = ${other.userId}`;
    expect(await smsRows((await emitEstimate(other.userId, null))!)).toEqual([]);
  });
});

describe('preferences with SMS (W4.06)', () => {
  it('channels=email alone (installed W4.05 builds) gets no SMS row or field', async () => {
    const ho = await k.homeowner('Nisha Paul', 'homeowner');
    const body = (
      await request(server()).get(`${PREFS}?channels=email`).set(bearer(ho.token)).expect(200)
    ).body as Record<string, unknown> & { groups: { channel: string }[] };
    expect(Object.keys(body).sort()).toEqual([
      'device',
      'email',
      'email_available',
      'groups',
      'push_available',
    ]);
    expect(body.groups.some((g) => g.channel === 'sms')).toBe(false);
  });

  it('channels=sms adds the messages SMS row and the last four digits only', async () => {
    const ho = await k.homeowner('Rhea Kapoor', 'homeowner');
    const [u] = await h.db.sql<
      { phone: string }[]
    >`SELECT phone FROM users WHERE id = ${ho.userId}`;
    const p = await prefs(ho.token, '?channels=sms');
    expect(p.groups.filter((g) => g.channel === 'sms')).toEqual([
      { group: 'messages', channel: 'sms', enabled: true, locked: false },
    ]);
    expect(p.sms).toEqual({ phone_last4: u!.phone.slice(-4) });
    expect(p.sms_available).toBe(true);
    expect(p.email).toBeUndefined();
    expect(JSON.stringify(p)).not.toContain(u!.phone.slice(-8));
    const both = await prefs(ho.token, '?channels=email,sms');
    expect(both.groups.map((g) => g.channel).sort()).toEqual(
      expect.arrayContaining(['email', 'push', 'sms']),
    );
    expect(both.email).toBeDefined();
    await request(server()).get(`${PREFS}?channels=sms,email`).set(bearer(ho.token)).expect(400);
  });

  it('an SMS row for a locked group answers 422; a person changes only their own', async () => {
    const ho = await k.homeowner('Aarav Shah', 'homeowner');
    const other = await k.homeowner('Zoya Khan', 'homeowner');
    const res = await request(server())
      .put(PREFS)
      .set(bearer(ho.token))
      .send({ groups: [{ group: 'security', channel: 'sms', enabled: false }] })
      .expect(422);
    expect(errorCode(res.body)).toBe('LOCKED_PREFERENCE');
    await request(server())
      .put(PREFS)
      .set(bearer(ho.token))
      .send({ groups: [{ group: 'messages', channel: 'sms', enabled: false }] })
      .expect(200);
    const theirs = await prefs(other.token, '?channels=sms');
    expect(theirs.groups.find((g) => g.channel === 'sms')?.enabled).toBe(true);
    await request(server())
      .put(PREFS)
      .send({ groups: [{ group: 'messages', channel: 'sms', enabled: false }] })
      .expect(401);
  });

  it('staff narrowing that leaves no templated code hides the SMS rows and refuses an SMS change', async () => {
    const ho = await k.homeowner('Om Prakash', 'homeowner');
    await h.db
      .sql`UPDATE settings SET value = value || '{"sms":{"codes":["NTF-93"],"send_delay_min":15}}'
                    WHERE key = 'notifications.channels'`;
    try {
      const p = await prefs(ho.token, '?channels=sms');
      expect(p.groups.some((g) => g.channel === 'sms')).toBe(false);
      expect(p.sms_available).toBe(false);
      await request(server())
        .put(PREFS)
        .set(bearer(ho.token))
        .send({ groups: [{ group: 'messages', channel: 'sms', enabled: false }] })
        .expect(400);
      expect(await smsRows((await emitEstimate(ho.userId, null))!)).toEqual([]);
    } finally {
      await h.db
        .sql`UPDATE settings SET value = value || '{"sms":{"codes":null,"send_delay_min":15}}'
                        WHERE key = 'notifications.channels'`;
    }
  });
});
