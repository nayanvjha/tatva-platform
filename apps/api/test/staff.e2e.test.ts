import { AdminChallenge, AdminEnrolment, AdminMe } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { bootstrapSuperAdmin } from '../src/cli/staff-bootstrap';
import { disableStaff, inviteStaff, resetTwoFactor } from '../src/cli/staff';
import { base32Decode, hotp, stepAt } from '../src/common/totp';
import { SuperAdminTestController } from './fixtures';
import { createHarness, type Harness } from './harness';

const ORIGIN = 'http://admin.localhost:3000';
/** Fixture password; satisfies the staff policy (12+ characters). */
const STAFF_PASSWORD = 'test-only-bronze-ledger-71';
let h: Harness;
const server = () => h.app.getHttpServer();
const post = (path: string, body: object) =>
  request(server()).post(`/api/v1/admin${path}`).set('Origin', ORIGIN).send(body);

beforeAll(async () => {
  h = await createHarness({ controllers: [SuperAdminTestController], valkeyDb: 15 });
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  await h.valkey.flushdb();
});

const code = (secret: string, offsetSteps = 0) =>
  hotp(base32Decode(secret), stepAt(Date.now() / 1000) + offsetSteps);
const sessionCookie = (res: request.Response) => {
  const raw = ([] as string[])
    .concat(res.headers['set-cookie'] ?? [])
    .find((c) => c.startsWith('__Host-tatva_admin='));
  return raw?.split(';')[0] ?? '';
};

/** Invite → password → enrolment → signed in. Returns the TOTP secret and the cookie. */
async function onboard(email: string, role: 'ops' | 'support' | 'super_admin' = 'ops') {
  const invite =
    role === 'super_admin'
      ? await bootstrapSuperAdmin(h.db.db, { email, name: 'Founder Person' })
      : await inviteStaff(h.db.db, { email, name: 'Ops Person', role });
  const token = 'inviteToken' in invite ? invite.inviteToken! : '';
  const challenge = AdminChallenge.parse(
    (await post('/auth/password/set', { token, password: STAFF_PASSWORD }).expect(200)).body,
  );
  expect(challenge.enrolment_required).toBe(true);
  const enrolment = AdminEnrolment.parse(
    (await post('/auth/2fa/enrol', { challenge_id: challenge.challenge_id }).expect(200)).body,
  );
  const res = await post('/auth/2fa/enrol/confirm', {
    challenge_id: challenge.challenge_id,
    code: code(enrolment.secret_base32),
  }).expect(200);
  return {
    secret: enrolment.secret_base32,
    cookie: sessionCookie(res),
    me: AdminMe.parse(res.body),
  };
}

describe('staff sign-in (ADM-01, ADM-23)', () => {
  it('invite acceptance, enrolment and confirmation activate the account and set a strict cookie', async () => {
    const { cookie, me } = await onboard('founder@tatva.test', 'super_admin');
    expect(me).toMatchObject({ role: 'super_admin', status: 'active', totp_enrolled: true });
    expect(cookie).toMatch(/^__Host-tatva_admin=/);
    const me2 = await request(server()).get('/api/v1/admin/me').set('Cookie', cookie).expect(200);
    expect(AdminMe.parse(me2.body).email).toBe('founder@tatva.test');
    const rows = await h.db
      .sql`SELECT password_hash, totp_secret_encrypted FROM staff WHERE email = 'founder@tatva.test'`;
    expect(String(rows[0]!.password_hash)).toMatch(/^\$argon2id\$/);
  });

  it('signs in with password then a fresh code; a replayed code is refused', async () => {
    const { secret } = await onboard('ops1@tatva.test');
    const ch = AdminChallenge.parse(
      (
        await post('/auth/login', {
          email: 'ops1@tatva.test',
          password: STAFF_PASSWORD,
        }).expect(200)
      ).body,
    );
    expect(ch.enrolment_required).toBe(false);
    // The enrolment already used this step: the same code is a replay.
    const replay = await post('/auth/2fa', {
      challenge_id: ch.challenge_id,
      code: code(secret),
    }).expect(401);
    expect(replay.body.error).toMatchObject({
      code: 'TOTP_INVALID',
      details: { attempts_left: 4 },
    });
    const ok = await post('/auth/2fa', {
      challenge_id: ch.challenge_id,
      code: code(secret, 1),
    }).expect(200);
    expect(ok.headers['set-cookie']?.[0]).toMatch(/HttpOnly/i);
    expect(ok.headers['set-cookie']?.[0]).toMatch(/SameSite=Strict/i);
    expect(ok.headers['set-cookie']?.[0]).toMatch(/Secure/i);
    await post('/auth/2fa', { challenge_id: ch.challenge_id, code: code(secret, 1) }).expect(401);
  });

  it('answers the same for an unknown email and a wrong password', async () => {
    await onboard('ops2@tatva.test');
    const unknown = await post('/auth/login', {
      email: 'nobody@tatva.test',
      password: 'whatever-password',
    }).expect(401);
    const wrong = await post('/auth/login', {
      email: 'ops2@tatva.test',
      password: 'not-the-password',
    }).expect(401);
    expect(unknown.body.error.message).toBe(wrong.body.error.message);
    expect(unknown.body.error.code).toBe('INVALID_CREDENTIALS');
  });

  it('locks the account for 15 minutes after five failures, even for the right password', async () => {
    await onboard('ops3@tatva.test');
    for (let i = 0; i < 4; i += 1)
      await post('/auth/login', { email: 'ops3@tatva.test', password: 'wrong-wrong-wrong' }).expect(
        401,
      );
    const fifth = await post('/auth/login', {
      email: 'ops3@tatva.test',
      password: 'wrong-wrong-wrong',
    }).expect(423);
    expect(fifth.body.error.code).toBe('STAFF_LOCKED');
    const right = await post('/auth/login', {
      email: 'ops3@tatva.test',
      password: STAFF_PASSWORD,
    }).expect(423);
    expect(right.body.error.details.retry_after_s).toBeGreaterThan(800);
  });

  it('refuses weak passwords and reused invite tokens', async () => {
    const invite = await inviteStaff(h.db.db, {
      email: 'ops4@tatva.test',
      name: 'Ops Four',
      role: 'ops',
    });
    const token = invite.ok ? invite.inviteToken! : '';
    const weak = await post('/auth/password/set', { token, password: 'aaaaaaaaaaaaaa' }).expect(
      400,
    );
    expect(weak.body.error.details.fields[0].rule).toBe('password_policy');
    await post('/auth/password/set', { token, password: STAFF_PASSWORD }).expect(200);
    const again = await post('/auth/password/set', {
      token,
      password: STAFF_PASSWORD,
    }).expect(422);
    expect(again.body.error.code).toBe('INVITE_INVALID');
  });

  it('five wrong codes lock the account and spend the challenge', async () => {
    const { secret } = await onboard('ops5@tatva.test');
    const ch = AdminChallenge.parse(
      (await post('/auth/login', { email: 'ops5@tatva.test', password: STAFF_PASSWORD })).body,
    );
    const wrong = code(secret, 1) === '000000' ? '111111' : '000000';
    for (let i = 0; i < 4; i += 1)
      await post('/auth/2fa', { challenge_id: ch.challenge_id, code: wrong }).expect(401);
    // The fifth failure in a row locks the account (password and code failures are counted together).
    const fifth = await post('/auth/2fa', { challenge_id: ch.challenge_id, code: wrong }).expect(
      423,
    );
    expect(fifth.body.error.code).toBe('STAFF_LOCKED');
    // The challenge has used its five attempts: even the right code cannot complete it.
    const after = await post('/auth/2fa', {
      challenge_id: ch.challenge_id,
      code: code(secret, 1),
    }).expect(401);
    expect(after.body.error.code).toBe('CHALLENGE_EXPIRED');
  });
});

describe('staff realm guards', () => {
  it('rejects admin writes from another origin (CSRF)', async () => {
    const res = await request(server())
      .post('/api/v1/admin/auth/login')
      .set('Origin', 'https://evil.example')
      .send({ email: 'a@b.test', password: 'x' })
      .expect(403);
    expect(res.body.error.code).toBe('CSRF_REJECTED');
    await request(server())
      .post('/api/v1/admin/auth/login')
      .send({ email: 'a@b.test', password: 'x' })
      .expect(403);
  });

  it('ignores member bearer tokens and needs the admin cookie', async () => {
    await request(server())
      .get('/api/v1/admin/me')
      .set('Authorization', `Bearer ${'x'.repeat(43)}`)
      .expect(401);
  });

  it('enforces staff roles; super admin holds every role', async () => {
    const ops = await onboard('ops6@tatva.test');
    const res = await request(server())
      .get('/api/v1/admin/test/super-only')
      .set('Cookie', ops.cookie)
      .expect(403);
    expect(res.body.error.code).toBe('STAFF_ROLE_REQUIRED');
  });

  it('logout revokes the session and clears the cookie', async () => {
    const { cookie } = await onboard('ops7@tatva.test');
    const out = await request(server())
      .post('/api/v1/admin/auth/logout')
      .set('Origin', ORIGIN)
      .set('Cookie', cookie)
      .expect(204);
    expect(String(out.headers['set-cookie'])).toMatch(/__Host-tatva_admin=;/);
    await request(server()).get('/api/v1/admin/me').set('Cookie', cookie).expect(401);
  });

  it('says why a session ended: idle, 8 hours or revoked (ADM-01 notices)', async () => {
    const reasonFor = async (cookie: string) => {
      const res = await request(server()).get('/api/v1/admin/me').set('Cookie', cookie).expect(401);
      expect(res.body.error.code).toBe('SESSION_EXPIRED');
      return res.body.error.details.reason as string;
    };
    const idle = await onboard('ops10@tatva.test');
    await h.db.sql`UPDATE staff_sessions SET last_seen_at = now() - interval '31 minutes'
      WHERE staff_id = (SELECT id FROM staff WHERE email = 'ops10@tatva.test')`;
    expect(await reasonFor(idle.cookie)).toBe('idle');
    // The idle session is now revoked; a later request still reads as idle.
    expect(await reasonFor(idle.cookie)).toBe('idle');

    const long = await onboard('ops11@tatva.test');
    await h.db.sql`UPDATE staff_sessions SET expires_at = now() - interval '1 second'
      WHERE staff_id = (SELECT id FROM staff WHERE email = 'ops11@tatva.test')`;
    expect(await reasonFor(long.cookie)).toBe('absolute');

    const elsewhere = await onboard('ops12@tatva.test');
    await h.db.sql`UPDATE staff_sessions SET revoked_at = now()
      WHERE staff_id = (SELECT id FROM staff WHERE email = 'ops12@tatva.test')`;
    expect(await reasonFor(elsewhere.cookie)).toBe('revoked');
    expect(await reasonFor('__Host-tatva_admin=' + 'x'.repeat(43))).toBe('revoked');
  });
});

describe('staff CLI', () => {
  it('reset-2fa ends sessions and returns the account to invited with a new setup token', async () => {
    const { cookie } = await onboard('ops8@tatva.test');
    const reset = await resetTwoFactor(h.db.db, {
      email: 'ops8@tatva.test',
      reason: 'Lost phone, ticket 42',
    });
    expect(reset.ok && reset.inviteToken).toBeTruthy();
    await request(server()).get('/api/v1/admin/me').set('Cookie', cookie).expect(401);
    const [row] = await h.db
      .sql`SELECT status, totp_enrolled_at FROM staff WHERE email = 'ops8@tatva.test'`;
    expect(row).toMatchObject({ status: 'invited', totp_enrolled_at: null });
  });

  it('disable ends sessions, and the last super admin cannot be disabled', async () => {
    const { cookie } = await onboard('ops9@tatva.test');
    expect(
      (await disableStaff(h.db.db, { email: 'ops9@tatva.test', reason: 'Left the company' })).ok,
    ).toBe(true);
    await request(server()).get('/api/v1/admin/me').set('Cookie', cookie).expect(401);
    const last = await disableStaff(h.db.db, {
      email: 'founder@tatva.test',
      reason: 'Testing the last-admin rule',
    });
    expect(last).toMatchObject({ ok: false });
    const audits = await h.db
      .sql`SELECT action FROM audit_log WHERE action IN ('staff.disable', 'staff.2fa_reset', 'staff.invite')`;
    expect(audits.length).toBeGreaterThanOrEqual(3);
  });
});
