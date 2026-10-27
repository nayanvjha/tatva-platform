import { DeviceList, OtpVerifyResult } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SMS_SENDER } from '../src/modules/auth/sms/sms-sender';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * Access sweep over every Part 6 route (P11 6.8, P11-PLAN §5) for every state: signed out and staff
 * sessions get 401; pending consent is refused; active reads and writes; suspended and deletion
 * pending as the plan says (devices and badges stay open so they can be told about the account).
 */
let h: Harness;
let makeMember: ReturnType<typeof memberFactory>;
const server = () => h.app.getHttpServer();

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 10 });
  makeMember = memberFactory(h, '97750');
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.valkey.flushdb();
});

let seq = 0;
const device = () => ({
  installation_id: `install-sweep-${seq++}`,
  platform: 'android',
  push_token: null,
  os_permission: 'undetermined',
  app_version: '0.2.0',
  build_number: null,
  os_version: null,
  locale: null,
});

type State = 'active' | 'suspended' | 'deletion_pending' | 'pending_consent';
const ROUTES: {
  name: string;
  call: (t: (r: request.Test) => request.Test) => request.Test;
  ok: number;
  states: State[];
}[] = [
  {
    name: 'GET /notifications',
    call: (t) => t(request(server()).get('/api/v1/notifications')),
    ok: 200,
    states: ['active', 'suspended', 'deletion_pending'],
  },
  {
    name: 'POST /notifications/read',
    call: (t) => t(request(server()).post('/api/v1/notifications/read')).send({ all: true }),
    ok: 204,
    states: ['active', 'suspended', 'deletion_pending'],
  },
  {
    name: 'GET /me/devices',
    call: (t) => t(request(server()).get('/api/v1/me/devices')),
    ok: 200,
    states: ['active', 'suspended', 'deletion_pending'],
  },
  {
    name: 'POST /me/devices',
    call: (t) => t(request(server()).post('/api/v1/me/devices')).send(device()),
    ok: 201,
    states: ['active', 'suspended', 'deletion_pending'],
  },
  {
    name: 'GET /me/notification-preferences',
    call: (t) => t(request(server()).get('/api/v1/me/notification-preferences')),
    ok: 200,
    states: ['active', 'suspended'],
  },
  {
    name: 'PUT /me/notification-preferences',
    call: (t) =>
      t(request(server()).put('/api/v1/me/notification-preferences')).send({
        groups: [{ group: 'messages', enabled: true }],
      }),
    ok: 200,
    states: ['active'],
  },
  {
    name: 'GET /me/badges',
    call: (t) => t(request(server()).get('/api/v1/me/badges')),
    ok: 200,
    states: ['active', 'suspended', 'deletion_pending'],
  },
];

let phones = 0;
/** A member signed in by code who has not consented yet: status pending_consent. */
async function unconsented() {
  const phone = `977519${String(phones++).padStart(4, '0')}`;
  const sms = h.app.get<{ sent: { code: string }[] }>(SMS_SENDER);
  await request(server()).post('/api/v1/auth/otp/request').send({ phone }).expect(202);
  const res = await request(server())
    .post('/api/v1/auth/otp/verify')
    .send({ phone, code: sms.sent.at(-1)!.code })
    .expect(200);
  const body = OtpVerifyResult.parse(res.body);
  return { token: body.session.token, userId: body.user.id };
}

async function memberIn(state: State) {
  if (state === 'pending_consent') return unconsented();
  const m = await makeMember(
    `Sweep ${state.replace(/_/g, ' ')}`.replace(/[^A-Za-z ]/g, ''),
    'homeowner',
  );
  if (state === 'suspended') {
    await h.db.sql`UPDATE users SET status = 'suspended', suspended_at = now(),
                   suspension_reason_code = 'other' WHERE id = ${m.userId}`;
  } else if (state !== 'active') {
    await h.db.sql`UPDATE users SET status = ${state} WHERE id = ${m.userId}`;
  }
  return m;
}

describe('P11 access sweep', () => {
  it('signed out and staff sessions get 401 on every route', async () => {
    const cookie = await staffSession(h, 'p11-sweep@tatva.test', 'ops');
    for (const r of ROUTES) {
      await r.call((x) => x).expect(401);
      await r.call((x) => x.set('Cookie', cookie).set('Origin', ADMIN_ORIGIN)).expect(401);
    }
  });

  it.each(['active', 'suspended', 'deletion_pending', 'pending_consent'] as const)(
    '%s: allowed routes answer, the rest are refused with 403',
    async (state) => {
      const m = await memberIn(state);
      for (const r of ROUTES) {
        await h.valkey.flushdb();
        const res = await r.call((x) => x.set(bearer(m.token)));
        expect({ route: r.name, status: res.status }).toEqual({
          route: r.name,
          status: r.states.includes(state) ? r.ok : 403,
        });
      }
    },
  );

  it("GET /me/devices lists only the caller's devices and never a token", async () => {
    const a = await memberIn('active');
    const b = await memberIn('active');
    await request(server())
      .post('/api/v1/me/devices')
      .set(bearer(a.token))
      .send({
        ...device(),
        push_token: 'ExponentPushToken[test-sweep-a]',
        os_permission: 'granted',
      })
      .expect(201);
    await request(server())
      .post('/api/v1/me/devices')
      .set(bearer(b.token))
      .send(device())
      .expect(201);
    const res = await request(server()).get('/api/v1/me/devices').set(bearer(a.token)).expect(200);
    const list = DeviceList.parse(res.body);
    expect(list.data).toHaveLength(1);
    expect(list.data[0]).toMatchObject({
      platform: 'android',
      has_push_token: true,
      app_version: '0.2.0',
    });
    expect(JSON.stringify(res.body)).not.toContain('ExponentPushToken');
  });
});
