import { Device, ErrorEnvelope } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { SMS_SENDER } from '../src/modules/auth/sms/sms-sender';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * Devices (P11-PLAN §4 and §5, D-P11-22, D-P11-28): Android and iPhone register the same way, with
 * or without a token, and every sign-out removes them. The tokens here are made-up test strings.
 */
let h: Harness;
let makeMember: ReturnType<typeof memberFactory>;
const server = () => h.app.getHttpServer();
const errorCode = (body: unknown) => ErrorEnvelope.parse(body).error.code;
const DEVICES = '/api/v1/me/devices';

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 6 });
  makeMember = memberFactory(h, '97710');
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.valkey.flushdb();
});

let seq = 0;
const installation = () => `install-${String(seq++).padStart(4, '0')}-abcd`;
const token = (n: string) => `ExponentPushToken[test-${n}]`;

const body = (overrides: Partial<Record<string, unknown>> = {}) => ({
  installation_id: installation(),
  platform: 'android',
  push_token: null,
  os_permission: 'undetermined',
  app_version: '0.2.0',
  build_number: '6',
  os_version: '14',
  locale: 'en-IN',
  ...overrides,
});

const register = (bearerToken: string, b: object, platformHeader?: string) => {
  const r = request(server()).post(DEVICES).set(bearer(bearerToken));
  if (platformHeader) r.set('x-tatva-platform', platformHeader);
  return r.send(b);
};

const rowsOf = (userId: string) =>
  h.db.sql<
    { id: string; installation_id: string; push_token: string | null; session_id: string | null }[]
  >`
    SELECT id, installation_id, push_token, session_id FROM devices WHERE user_id = ${userId}
    ORDER BY created_at`;

describe('POST /me/devices', () => {
  it('registers an Android and an iPhone install without a token, then refreshes with one', async () => {
    const m = await makeMember('Asha Rao', 'homeowner');
    for (const platform of ['android', 'ios'] as const) {
      const b = body({ platform });
      const first = await register(m.token, b, platform).expect(201);
      const d = Device.parse(first.body);
      expect(d).toMatchObject({ platform, has_push_token: false, os_permission: 'undetermined' });
      expect(JSON.stringify(first.body)).not.toContain('ExponentPushToken');

      const again = await register(m.token, {
        ...b,
        push_token: token(`${platform}-1`),
        os_permission: 'granted',
        app_version: '0.2.1',
      }).expect(200);
      const d2 = Device.parse(again.body);
      expect(d2.id).toBe(d.id);
      expect(d2).toMatchObject({
        has_push_token: true,
        os_permission: 'granted',
        app_version: '0.2.1',
      });
      expect(JSON.stringify(again.body)).not.toContain('ExponentPushToken');
    }
    expect(await rowsOf(m.userId)).toHaveLength(2);
  });

  it('a token moving to another installation or another member leaves its old row', async () => {
    const a = await makeMember('Asha Rao', 'homeowner');
    const b = await makeMember('Bala Iyer', 'professional');
    const t = token('moving');
    const first = body({ push_token: t, os_permission: 'granted' });
    await register(a.token, first).expect(201);
    // Reinstall on the same phone: a new installation id, the same token.
    await register(a.token, body({ push_token: t, os_permission: 'granted' })).expect(201);
    let rows = await rowsOf(a.userId);
    expect(rows.map((r) => r.push_token)).toEqual([null, t]);
    // Another member signs in on that phone without the first signing out.
    await register(b.token, body({ push_token: t, os_permission: 'granted' })).expect(201);
    rows = await rowsOf(a.userId);
    expect(rows.every((r) => r.push_token === null)).toBe(true);
    expect((await rowsOf(b.userId))[0]!.push_token).toBe(t);
  });

  it('refuses web, a bad token, a bad version and a header that disagrees', async () => {
    const m = await makeMember('Asha Rao', 'homeowner');
    for (const bad of [
      body({ platform: 'web' }),
      body({ push_token: 'not-a-token' }),
      body({ app_version: 'v1' }),
      body({ installation_id: 'short' }),
      { ...body(), extra: true },
    ]) {
      const res = await register(m.token, bad).expect(400);
      expect(errorCode(res.body)).toBe('VALIDATION_FAILED');
    }
    await register(m.token, body({ platform: 'ios' }), 'android').expect(400);
  });

  it('access: signed out 401, staff 401, suspended and deletion pending may register', async () => {
    await request(server()).post(DEVICES).send(body()).expect(401);
    const cookie = await staffSession(h, 'p11-ops@tatva.test', 'ops');
    const staff = await request(server())
      .post(DEVICES)
      .set('Cookie', cookie)
      .set('Origin', ADMIN_ORIGIN)
      .send(body())
      .expect(401);
    expect(errorCode(staff.body)).toBe('UNAUTHENTICATED');

    const s = await makeMember('Chitra Nair', 'homeowner');
    await h.db.sql`UPDATE users SET status = 'suspended', suspended_at = now(),
                   suspension_reason_code = 'other' WHERE id = ${s.userId}`;
    await register(s.token, body()).expect(201);
    await h.db.sql`UPDATE users SET status = 'deletion_pending' WHERE id = ${s.userId}`;
    await register(s.token, body()).expect(201);
  });
});

describe('DELETE /me/devices/{id}', () => {
  it('removes the own row; another member gets 404', async () => {
    const a = await makeMember('Asha Rao', 'homeowner');
    const b = await makeMember('Bala Iyer', 'homeowner');
    const d = Device.parse((await register(a.token, body()).expect(201)).body);
    await request(server()).delete(`${DEVICES}/${d.id}`).set(bearer(b.token)).expect(404);
    await request(server()).delete(`${DEVICES}/not-a-uuid`).set(bearer(a.token)).expect(404);
    await request(server()).delete(`${DEVICES}/${d.id}`).set(bearer(a.token)).expect(204);
    await request(server()).delete(`${DEVICES}/${d.id}`).set(bearer(a.token)).expect(404);
  });
});

describe('sign-out removes devices', () => {
  it('logout removes the session devices only; logout-all removes the rest', async () => {
    const m = await makeMember('Asha Rao', 'homeowner');
    await register(m.token, body({ push_token: token('one'), os_permission: 'granted' })).expect(
      201,
    );
    // A second phone: its own session.
    const second = await makeMemberSignIn(m.userId);
    await register(second, body({ platform: 'ios' })).expect(201);
    expect(await rowsOf(m.userId)).toHaveLength(2);

    await request(server()).post('/api/v1/auth/logout').set(bearer(m.token)).expect(204);
    expect(await rowsOf(m.userId)).toHaveLength(1);
    await request(server()).post('/api/v1/auth/logout-all').set(bearer(second)).expect(204);
    expect(await rowsOf(m.userId)).toHaveLength(0);
  });

  it('a role change keeps the device on the new session, so logout still removes it', async () => {
    const m = await makeMember('Asha Rao', 'homeowner');
    await register(m.token, body()).expect(201);
    const added = await request(server())
      .patch('/api/v1/me/roles')
      .set(bearer(m.token))
      .send({ add: 'professional' })
      .expect(200);
    const next = (added.body as { session: { token: string } }).session.token;
    const [row] = await rowsOf(m.userId);
    expect(row!.session_id).not.toBeNull();
    await request(server()).post('/api/v1/auth/logout').set(bearer(next)).expect(204);
    expect(await rowsOf(m.userId)).toHaveLength(0);
  });
});

/** Signs the same member in again (a second phone) and returns its bearer token. */
async function makeMemberSignIn(userId: string): Promise<string> {
  const [u] = await h.db.sql<{ phone: string }[]>`SELECT phone FROM users WHERE id = ${userId}`;
  const phone = u!.phone.replace(/^\+91/, '');
  const sms = h.app.get<{ sent: { code: string }[] }>(SMS_SENDER);
  await h.valkey.flushdb();
  // The resend cooldown is kept on the open challenge: let it lapse as a later sign-in would.
  await h.db.sql`UPDATE otp_challenges SET created_at = created_at - interval '1 hour'`;
  await request(server()).post('/api/v1/auth/otp/request').send({ phone }).expect(202);
  const res = await request(server())
    .post('/api/v1/auth/otp/verify')
    .send({ phone, code: sms.sent.at(-1)!.code })
    .expect(200);
  return (res.body as { session: { token: string } }).session.token;
}
