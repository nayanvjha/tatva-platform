import { randomUUID } from 'node:crypto';
import {
  DeletionRestoreResult,
  ErrorEnvelope,
  EventsResult,
  LegalNoticeList,
  NotificationList,
  OtpVerifyResult,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { type DevLogSmsSender } from '../src/modules/auth/sms/dev-log.sender';
import { SMS_SENDER } from '../src/modules/auth/sms/sms-sender';
import { createHarness, type Harness } from './harness';

let h: Harness;
let sms: DevLogSmsSender;
const server = () => h.app.getHttpServer();

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 6 });
  sms = h.app.get(SMS_SENDER);
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.valkey.flushdb();
});

let phoneSeq = 100;
const newPhone = () => `98768${String(phoneSeq++).padStart(5, '0')}`;
const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
const errorCode = (body: unknown) => ErrorEnvelope.parse(body).error.code;

async function signIn(phone: string) {
  await request(server()).post('/api/v1/auth/otp/request').send({ phone }).expect(202);
  return OtpVerifyResult.parse(
    (
      await request(server())
        .post('/api/v1/auth/otp/verify')
        .send({ phone, code: sms.sent.at(-1)!.code })
        .expect(200)
    ).body,
  );
}

async function member(phone = newPhone()) {
  const first = await signIn(phone);
  const notices = LegalNoticeList.parse(
    (await request(server()).get('/api/v1/legal/notices/current').expect(200)).body,
  );
  await request(server())
    .post('/api/v1/me/consents')
    .set(bearer(first.session.token))
    .set('Idempotency-Key', randomUUID())
    .send({
      action: 'given',
      consents: notices.data.map((n) => ({ notice_id: n.id, purposes: n.purposes })),
    })
    .expect(201);
  return { phone, token: first.session.token, userId: first.user.id };
}

const list = async (token: string, query = '') =>
  NotificationList.parse(
    (await request(server()).get(`/api/v1/notifications${query}`).set(bearer(token)).expect(200))
      .body,
  );

describe('in-app notifications (08 §2.14)', () => {
  it('deletion writes NTF-37, restore writes NTF-38, and only the owner sees them', async () => {
    const m = await member();
    const stranger = await member();
    await request(server())
      .post('/api/v1/auth/otp/request')
      .set(bearer(m.token))
      .send({ purpose: 'step_up', step_up_action: 'deletion_request' })
      .expect(202);
    await request(server())
      .post('/api/v1/me/deletion-request')
      .set(bearer(m.token))
      .set('Idempotency-Key', randomUUID())
      .send({ otp_code: sms.sent.at(-1)!.code })
      .expect(201);

    await h.valkey.flushdb();
    const grace = await signIn(m.phone);
    const during = await list(grace.session.token);
    expect(during.unread_count).toBe(1);
    expect(during.data[0]).toMatchObject({
      event_code: 'NTF-37',
      event_group: 'security',
      deep_link: '/account/delete',
      entity_type: 'data_request',
      read_at: null,
      stale: false,
    });
    expect(during.data[0]!.title).toMatch(/^Your account will be deleted on \d{1,2} \w+ \d{4}\.$/);

    const restored = DeletionRestoreResult.parse(
      (
        await request(server())
          .delete('/api/v1/me/deletion-request')
          .set(bearer(grace.session.token))
          .expect(200)
      ).body,
    );
    const after = await list(restored.session.token);
    expect(after.data.map((n) => n.event_code)).toEqual(['NTF-38', 'NTF-37']);
    expect(after.unread_count).toBe(2);

    expect((await list(stranger.token)).data).toEqual([]);
    await request(server())
      .post('/api/v1/notifications/read')
      .set(bearer(stranger.token))
      .send({ ids: [after.data[0]!.id] })
      .expect(204);
    expect((await list(restored.session.token)).unread_count).toBe(2);

    await request(server())
      .post('/api/v1/notifications/read')
      .set(bearer(restored.session.token))
      .send({ ids: [after.data[0]!.id] })
      .expect(204);
    expect((await list(restored.session.token)).unread_count).toBe(1);
    await request(server())
      .post('/api/v1/notifications/read')
      .set(bearer(restored.session.token))
      .send({ all: true })
      .expect(204);
    const read = await list(restored.session.token);
    expect(read.unread_count).toBe(0);
    expect(read.data.every((n) => n.read_at !== null)).toBe(true);

    const page = await list(restored.session.token, '?limit=1');
    expect(page.data).toHaveLength(1);
    const next = await list(restored.session.token, `?limit=1&cursor=${page.next_cursor}`);
    expect(next.data[0]!.event_code).toBe('NTF-37');
    expect(next.next_cursor).toBeNull();
  });

  it('needs a session and refuses a body with both ids and all', async () => {
    await request(server()).get('/api/v1/notifications').expect(401);
    const m = await member();
    const res = await request(server())
      .post('/api/v1/notifications/read')
      .set(bearer(m.token))
      .send({ ids: [randomUUID()], all: true })
      .expect(400);
    expect(errorCode(res.body)).toBe('VALIDATION_FAILED');
  });
});

describe('POST /events (08 §2.15)', () => {
  const event = (name: string, props: Record<string, unknown>, extra: object = {}) => ({
    event_id: randomUUID(),
    name,
    schema_version: 1,
    occurred_at: new Date().toISOString(),
    props,
    ...extra,
  });
  const send = (body: object, token?: string) => {
    const req = request(server()).post('/api/v1/events');
    if (token) req.set(bearer(token));
    return req.send(body);
  };

  it('stores catalogue events with per-event results and rejects the rest', async () => {
    const anonymous = randomUUID();
    const ok = event(
      'otp_requested',
      { is_resend: false, attempt_number: 1 },
      { screen_id: 'A-03', platform: 'ios' },
    );
    const dup = { ...ok };
    const serverOnly = event('otp_verified', { is_new_account: true });
    const freeText = event('otp_requested', {
      is_resend: false,
      attempt_number: 1,
      phone: '9876543210',
    });
    const noScreen = event('screen_viewed', {});
    const res = EventsResult.parse(
      (
        await send({
          anonymous_id: anonymous,
          events: [ok, dup, serverOnly, freeText, noScreen],
        }).expect(200)
      ).body,
    );
    expect(res.results.map((r) => r.error_code)).toEqual([
      null,
      'EVENT_DUPLICATE',
      'EVENT_NOT_ALLOWED',
      'EVENT_INVALID',
      'EVENT_INVALID',
    ]);
    const rows = await h.db.sql<
      {
        name: string;
        actor_type: string;
        user_id: string | null;
        forward_state: string;
        props: Record<string, unknown>;
      }[]
    >`SELECT name, actor_type, user_id, forward_state, props FROM analytics_events WHERE anonymous_id = ${anonymous}`;
    expect(rows).toEqual([
      {
        name: 'otp_requested',
        actor_type: 'guest',
        user_id: null,
        forward_state: 'held',
        props: { is_resend: false, attempt_number: 1, screen_id: 'A-03', platform: 'ios' },
      },
    ]);
    expect(JSON.stringify(rows)).not.toContain('9876543210');
  });

  it('links signed-in events to the user and active role, keeps the entity id and clamps time', async () => {
    const m = await member();
    const anonymous = randomUUID();
    const professional = randomUUID();
    const future = event(
      'profile_viewed',
      { professional_id: professional, source_screen_id: null, viewer_role: null },
      { occurred_at: new Date(Date.now() + 3 * 86_400_000).toISOString() },
    );
    const res = EventsResult.parse(
      (await send({ anonymous_id: anonymous, events: [future] }, m.token).expect(200)).body,
    );
    expect(res.results[0]!.status).toBe('accepted');
    const [row] = await h.db.sql<
      {
        actor_type: string;
        user_id: string;
        entity_id: string;
        forward_state: string;
        occurred_at: string;
      }[]
    >`SELECT actor_type, user_id, entity_id, forward_state, occurred_at FROM analytics_events
      WHERE anonymous_id = ${anonymous}`;
    expect(row).toMatchObject({
      actor_type: 'user',
      user_id: m.userId,
      entity_id: professional,
      forward_state: 'pending',
    });
    expect(Date.parse(row!.occurred_at)).toBeLessThanOrEqual(Date.now());
  });

  it('refuses more than 20 events in one call and more than 120 events a minute', async () => {
    const anonymous = randomUUID();
    const many = Array.from({ length: 21 }, () =>
      event('updates_viewed', { item_count: 0, has_new_items: false }),
    );
    expect(
      errorCode((await send({ anonymous_id: anonymous, events: many }).expect(400)).body),
    ).toBe('VALIDATION_FAILED');
    const heavy = Array.from({ length: 20 }, () =>
      event('filter_applied', {
        filter_keys: ['category', 'locality', 'years_min', 'availability'],
        category_id: randomUUID(),
        locality_id: randomUUID(),
        years_min: 10,
        result_count: 5,
      }),
    );
    for (let i = 0; i < 6; i += 1) {
      await send({
        anonymous_id: anonymous,
        events: heavy.map((e) => ({ ...e, event_id: randomUUID() })),
      }).expect(200);
    }
    const res = await send({
      anonymous_id: anonymous,
      events: [event('updates_viewed', { item_count: 0, has_new_items: false })],
    }).expect(429);
    expect(errorCode(res.body)).toBe('RATE_LIMITED');
  });

  it('ignores a stale bearer token and records the event as a guest', async () => {
    const anonymous = randomUUID();
    await send(
      {
        anonymous_id: anonymous,
        events: [event('updates_viewed', { item_count: 2, has_new_items: true })],
      },
      'x'.repeat(43),
    ).expect(200);
    const [row] = await h.db.sql<{ actor_type: string }[]>`
      SELECT actor_type FROM analytics_events WHERE anonymous_id = ${anonymous}`;
    expect(row!.actor_type).toBe('guest');
  });
});
