import { randomUUID } from 'node:crypto';
import {
  ConsentResult,
  ErrorEnvelope,
  LegalNoticeList,
  Me,
  OtpVerifyResult,
  RoleAddResult,
} from '@tatva/contracts';
import type { Redis } from 'ioredis';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { VALKEY } from '../src/infra/infra.module';
import { type DevLogSmsSender } from '../src/modules/auth/sms/dev-log.sender';
import { SMS_SENDER } from '../src/modules/auth/sms/sms-sender';
import { GateTestController } from './fixtures';
import { createHarness, type Harness } from './harness';

let h: Harness;
let sms: DevLogSmsSender;
const server = () => h.app.getHttpServer();

beforeAll(async () => {
  h = await createHarness({ controllers: [GateTestController], valkeyDb: 14 });
  sms = h.app.get(SMS_SENDER);
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.valkey.flushdb();
});

let phoneSeq = 100;
const newPhone = () => `98765${String(phoneSeq++).padStart(5, '0')}`;
const lastCode = () => sms.sent.at(-1)!.code;

function requestCode(phone: string) {
  return request(server()).post('/api/v1/auth/otp/request').send({ phone });
}

async function signIn(phone = newPhone()) {
  await requestCode(phone).expect(202);
  const res = await request(server())
    .post('/api/v1/auth/otp/verify')
    .send({ phone, code: lastCode(), client: { platform: 'android', app_version: '0.1.0' } })
    .expect(200);
  return { phone, result: OtpVerifyResult.parse(res.body) };
}

async function giveConsent(token: string) {
  const notices = LegalNoticeList.parse(
    (await request(server()).get('/api/v1/legal/notices/current').expect(200)).body,
  );
  return request(server())
    .post('/api/v1/me/consents')
    .set('Authorization', `Bearer ${token}`)
    .set('Idempotency-Key', randomUUID())
    .send({
      action: 'given',
      consents: notices.data.map((n) => ({ notice_id: n.id, purposes: n.purposes })),
    });
}

describe('POST /auth/otp/request', () => {
  it('accepts any valid Indian mobile with the same answer and sends one code', async () => {
    const before = sms.sent.length;
    const res = await requestCode('+91 98765 00001').expect(202);
    expect(res.body).toEqual({ resend_after_s: 30, expires_in_s: 300 });
    expect(sms.sent.length).toBe(before + 1);
    expect(sms.sent.at(-1)!.phone).toBe('+919876500001');
    expect(lastCode()).toMatch(/^\d{6}$/);
  });

  it('never stores the phone or the code in clear text', async () => {
    await requestCode('9876500002').expect(202);
    const rows = await h.db.sql`SELECT phone_hash, code_hash FROM otp_challenges`;
    const text = JSON.stringify(rows);
    expect(text).not.toContain('9876500002');
    expect(text).not.toContain(lastCode());
  });

  it('rejects an invalid number with a rule name only', async () => {
    const res = await requestCode('12345').expect(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('enforces the 30 s resend cooldown (L-1a)', async () => {
    const phone = newPhone();
    await requestCode(phone).expect(202);
    const res = await requestCode(phone).expect(429);
    expect(res.body.error.code).toBe('OTP_COOLDOWN');
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('fails closed with 503 when the limits store is down (REQ-AUTH-004)', async () => {
    const valkey = h.app.get<Redis>(VALKEY);
    valkey.disconnect();
    try {
      const res = await requestCode(newPhone()).expect(503);
      expect(res.body.error.code).toBe('SERVICE_UNAVAILABLE');
    } finally {
      if (valkey.status === 'end' || valkey.status === 'close') await valkey.connect();
    }
  });
});

describe('POST /auth/otp/verify', () => {
  it('creates a pending_consent account, returns a bearer session and routes to consent', async () => {
    const { result } = await signIn();
    expect(result.is_new).toBe(true);
    expect(result.next).toBe('consent');
    expect(result.user.status).toBe('pending_consent');
    expect(result.user.consent).toMatchObject({ required: true, reason: 'first_consent' });
    expect(result.session.token.length).toBeGreaterThanOrEqual(40);
    const [session] = await h.db.sql`SELECT token_hash, platform FROM sessions`;
    expect(session!.token_hash).not.toBe(result.session.token);
    expect(session!.platform).toBe('android');
  });

  it('signs an existing number into the same account', async () => {
    const { phone, result } = await signIn();
    await h.valkey.flushdb();
    const again = await signIn(phone);
    expect(again.result.is_new).toBe(false);
    expect(again.result.user.id).toBe(result.user.id);
  });

  it('answers a wrong code with OTP_INVALID and the attempts left', async () => {
    const phone = newPhone();
    await requestCode(phone).expect(202);
    const wrong = lastCode() === '000000' ? '111111' : '000000';
    const first = await request(server())
      .post('/api/v1/auth/otp/verify')
      .send({ phone, code: wrong })
      .expect(401);
    expect(first.body.error).toMatchObject({ code: 'OTP_INVALID', details: { attempts_left: 4 } });
  });

  it('locks the phone after five wrong codes (L-5) and refuses even the right code', async () => {
    const phone = newPhone();
    await requestCode(phone).expect(202);
    const right = lastCode();
    const wrong = right === '000000' ? '111111' : '000000';
    for (let i = 0; i < 4; i += 1) {
      await request(server())
        .post('/api/v1/auth/otp/verify')
        .send({ phone, code: wrong })
        .expect(401);
    }
    await request(server())
      .post('/api/v1/auth/otp/verify')
      .send({ phone, code: wrong })
      .expect(401);
    const locked = await request(server())
      .post('/api/v1/auth/otp/verify')
      .send({ phone, code: right })
      .expect(423);
    expect(locked.body.error.code).toBe('OTP_LOCKED');
    expect(locked.body.error.details.retry_after_s).toBeGreaterThan(0);
    const audits = await h.db.sql`SELECT 1 FROM audit_log WHERE action = 'auth.otp_locked'`;
    expect(audits.length).toBeGreaterThanOrEqual(1);
  });

  it('accepts a code once only', async () => {
    const phone = newPhone();
    await requestCode(phone).expect(202);
    const code = lastCode();
    await request(server()).post('/api/v1/auth/otp/verify').send({ phone, code }).expect(200);
    const again = await request(server())
      .post('/api/v1/auth/otp/verify')
      .send({ phone, code })
      .expect(401);
    expect(again.body.error.code).toBe('OTP_EXPIRED');
  });

  it('accepts only the newest code (a new request supersedes the old one)', async () => {
    const phone = newPhone();
    await requestCode(phone).expect(202);
    const old = lastCode();
    await h.valkey.flushdb();
    await requestCode(phone).expect(202);
    if (old !== lastCode()) {
      const res = await request(server())
        .post('/api/v1/auth/otp/verify')
        .send({ phone, code: old })
        .expect(401);
      expect(res.body.error.code).toBe('OTP_INVALID');
    }
    await request(server())
      .post('/api/v1/auth/otp/verify')
      .send({ phone, code: lastCode() })
      .expect(200);
  });
});

describe('sessions and the account-state gate', () => {
  it('GET /me needs a bearer token and returns the Me contract with only the last two digits', async () => {
    await request(server()).get('/api/v1/me').expect(401);
    const { phone, result } = await signIn();
    const res = await request(server())
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${result.session.token}`)
      .expect(200);
    const me = Me.parse(res.body);
    expect(me.phone_last2).toBe(phone.slice(-2));
    expect(JSON.stringify(res.body)).not.toContain(phone);
  });

  it('rejects an unknown token with SESSION_EXPIRED', async () => {
    const res = await request(server())
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${'x'.repeat(43)}`)
      .expect(401);
    expect(res.body.error.code).toBe('SESSION_EXPIRED');
  });

  it('logout revokes only the current session; logout-all revokes every session', async () => {
    const { phone, result: a } = await signIn();
    await h.valkey.flushdb();
    const { result: b } = await signIn(phone);
    const auth = (t: string) => ({ Authorization: `Bearer ${t}` });
    await request(server()).get('/api/v1/me').set(auth(a.session.token)).expect(200); // cached now
    await request(server()).post('/api/v1/auth/logout').set(auth(a.session.token)).expect(204);
    await request(server()).get('/api/v1/me').set(auth(a.session.token)).expect(401);
    await request(server()).get('/api/v1/me').set(auth(b.session.token)).expect(200);
    await request(server()).post('/api/v1/auth/logout-all').set(auth(b.session.token)).expect(204);
    await request(server()).get('/api/v1/me').set(auth(b.session.token)).expect(401);
  });
});

describe('consent (A-18, MVP-D-050)', () => {
  it('lists the current placeholder notices', async () => {
    const res = await request(server()).get('/api/v1/legal/notices/current').expect(200);
    const list = LegalNoticeList.parse(res.body);
    expect(list.data.map((n) => n.kind).sort()).toEqual(['privacy', 'terms']);
    expect(res.headers['cache-control']).toBe('public, max-age=60');
  });

  it('requires both notices for the first consent', async () => {
    const { result } = await signIn();
    const notices = LegalNoticeList.parse(
      (await request(server()).get('/api/v1/legal/notices/current')).body,
    );
    const privacy = notices.data.find((n) => n.kind === 'privacy')!;
    const res = await request(server())
      .post('/api/v1/me/consents')
      .set('Authorization', `Bearer ${result.session.token}`)
      .set('Idempotency-Key', randomUUID())
      .send({ action: 'given', consents: [{ notice_id: privacy.id, purposes: privacy.purposes }] })
      .expect(422);
    expect(ErrorEnvelope.parse(res.body).error).toMatchObject({
      code: 'CONSENT_INCOMPLETE',
      details: { missing: ['terms'] },
    });
  });

  it('activates the account on consent and routes to the name step; a replay changes nothing', async () => {
    const { result } = await signIn();
    const key = randomUUID();
    const notices = LegalNoticeList.parse(
      (await request(server()).get('/api/v1/legal/notices/current')).body,
    );
    const body = {
      action: 'given',
      consents: notices.data.map((n) => ({ notice_id: n.id, purposes: n.purposes })),
    };
    const send = () =>
      request(server())
        .post('/api/v1/me/consents')
        .set('Authorization', `Bearer ${result.session.token}`)
        .set('Idempotency-Key', key)
        .send(body);
    const first = ConsentResult.parse((await send().expect(201)).body);
    expect(first.me.status).toBe('active');
    expect(first.next).toBe('name');
    const replay = await send().expect(201);
    expect(replay.headers['idempotent-replayed']).toBe('true');
    const rows = await h.db
      .sql`SELECT count(*)::int AS n FROM consents WHERE user_id = ${result.user.id}`;
    expect(rows[0]!.n).toBe(2);
  });

  it('gates by account state, then by active role (08 §1.5)', async () => {
    const { result } = await signIn();
    const auth = { Authorization: `Bearer ${result.session.token}` };
    const before = await request(server()).get('/api/v1/test/homeowner-only').set(auth).expect(403);
    expect(before.body.error.code).toBe('CONSENT_REQUIRED');
    await giveConsent(result.session.token).then((r) => expect(r.status).toBe(201));
    const noRole = await request(server()).get('/api/v1/test/homeowner-only').set(auth).expect(403);
    expect(noRole.body.error).toMatchObject({
      code: 'ROLE_REQUIRED',
      details: { required_role: 'homeowner' },
    });
  });

  it('declining removes the account entirely and ends the session', async () => {
    const { result } = await signIn();
    await request(server())
      .post('/api/v1/me/consents')
      .set('Authorization', `Bearer ${result.session.token}`)
      .set('Idempotency-Key', randomUUID())
      .send({ action: 'declined' })
      .expect(204);
    const users = await h.db.sql`SELECT 1 FROM users WHERE id = ${result.user.id}`;
    expect(users).toHaveLength(0);
    await request(server())
      .get('/api/v1/me')
      .set('Authorization', `Bearer ${result.session.token}`)
      .expect(401);
    const audit = await h.db
      .sql`SELECT 1 FROM audit_log WHERE action = 'consent.declined' AND entity_id = ${result.user.id}`;
    expect(audit).toHaveLength(1);
  });

  it('cannot decline after consenting', async () => {
    const { result } = await signIn();
    await giveConsent(result.session.token).then((r) => expect(r.status).toBe(201));
    const res = await request(server())
      .post('/api/v1/me/consents')
      .set('Authorization', `Bearer ${result.session.token}`)
      .set('Idempotency-Key', randomUUID())
      .send({ action: 'declined' })
      .expect(409);
    expect(res.body.error.code).toBe('INVALID_STATE');
  });
});

describe('name and roles (A-05, A-06, A-07)', () => {
  async function activeUser() {
    const { result } = await signIn();
    await giveConsent(result.session.token).then((r) => expect(r.status).toBe(201));
    return result.session.token;
  }
  const auth = (t: string) => ({ Authorization: `Bearer ${t}` });

  it('accepts a name in any script and rejects digits and symbols', async () => {
    const token = await activeUser();
    const ok = await request(server())
      .patch('/api/v1/me')
      .set(auth(token))
      .send({ name: 'आशा कपूर' })
      .expect(200);
    expect(Me.parse(ok.body).name).toBe('आशा कपूर');
    const bad = await request(server())
      .patch('/api/v1/me')
      .set(auth(token))
      .send({ name: 'Asha99' })
      .expect(400);
    expect(bad.body.error.details.fields[0]).toEqual({
      path: 'name',
      rule: 'letters_and_spaces_only',
    });
    await request(server()).patch('/api/v1/me').set(auth(token)).send({}).expect(400);
    await request(server())
      .patch('/api/v1/me')
      .set(auth(token))
      .send({ email: 'a@b.test' })
      .expect(400);
  });

  it('needs a name before the first role', async () => {
    const token = await activeUser();
    const res = await request(server())
      .patch('/api/v1/me/roles')
      .set(auth(token))
      .send({ add: 'homeowner' })
      .expect(400);
    expect(res.body.error.details.fields[0].rule).toBe('name_required');
  });

  it('the first role becomes active, the session rotates, and the old token stops working', async () => {
    const token = await activeUser();
    await request(server())
      .patch('/api/v1/me')
      .set(auth(token))
      .send({ name: 'Asha Kapoor' })
      .expect(200);
    const res = await request(server())
      .patch('/api/v1/me/roles')
      .set(auth(token))
      .send({ add: 'homeowner' })
      .expect(200);
    const result = RoleAddResult.parse(res.body);
    expect(result.user).toMatchObject({ roles: ['homeowner'], active_role: 'homeowner' });
    expect(result.session.token).not.toBe(token);
    await request(server()).get('/api/v1/me').set(auth(token)).expect(401);
    await request(server())
      .get('/api/v1/test/homeowner-only')
      .set(auth(result.session.token))
      .expect(200);
    const again = await request(server())
      .patch('/api/v1/me/roles')
      .set(auth(result.session.token))
      .send({ add: 'homeowner' })
      .expect(409);
    expect(again.body.error.code).toBe('ROLE_ALREADY_HELD');
  });

  it('a second role keeps the active role; switching needs a held role', async () => {
    const token = await activeUser();
    await request(server())
      .patch('/api/v1/me')
      .set(auth(token))
      .send({ name: 'Ravi Mehta' })
      .expect(200);
    const first = RoleAddResult.parse(
      (
        await request(server())
          .patch('/api/v1/me/roles')
          .set(auth(token))
          .send({ add: 'homeowner' })
      ).body,
    );
    const notHeld = await request(server())
      .patch('/api/v1/me/active-role')
      .set(auth(first.session.token))
      .send({ role: 'professional' })
      .expect(403);
    expect(notHeld.body.error.code).toBe('ROLE_NOT_HELD');
    const second = RoleAddResult.parse(
      (
        await request(server())
          .patch('/api/v1/me/roles')
          .set(auth(first.session.token))
          .send({ add: 'professional' })
      ).body,
    );
    expect(second.user.active_role).toBe('homeowner');
    const switched = await request(server())
      .patch('/api/v1/me/active-role')
      .set(auth(second.session.token))
      .send({ role: 'professional' })
      .expect(200);
    expect(Me.parse(switched.body).active_role).toBe('professional');
    const blocked = await request(server())
      .get('/api/v1/test/homeowner-only')
      .set(auth(second.session.token))
      .expect(403);
    expect(blocked.body.error).toMatchObject({
      code: 'ROLE_REQUIRED',
      details: { required_role: 'homeowner' },
    });
  });

  it('refuses profile changes before consent', async () => {
    const { result } = await signIn();
    const res = await request(server())
      .patch('/api/v1/me')
      .set(auth(result.session.token))
      .send({ name: 'Asha' })
      .expect(403);
    expect(res.body.error.code).toBe('CONSENT_REQUIRED');
  });
});
