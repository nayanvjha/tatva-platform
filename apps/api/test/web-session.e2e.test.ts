import {
  CSRF_HEADER,
  MEMBER_SESSION_COOKIE,
  MemberSessionList,
  WebSignInResult,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { csrfTokensMatch } from '../src/common/access/access.guard';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';
import { WEB_ORIGIN, setCookieList, setWebSignin, webGet, webSignIn, webWrite } from './web-member';

/**
 * DS-008 (SD-01 option B): member sign-in on the web with a cookie session, the CSRF check, the
 * session list and sign-out, and the guard's opt-in cookie path. The phone app's bearer path is
 * covered unchanged by auth.e2e and otp-test-numbers.e2e.
 */
let h: Harness;
const server = () => h.app.getHttpServer();
let phoneSeq = 0;
const phone = () => `97100${String(phoneSeq++).padStart(5, '0')}`;

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 7 });
});
afterAll(async () => {
  await h?.close();
});

describe('switch off', () => {
  it('web verify answers 404 and the cookie is ignored on web routes', async () => {
    await setWebSignin(h, false);
    const status = await request(server()).get('/api/v1/auth/web/status').expect(200);
    expect(status.body).toEqual({ enabled: false });
    await request(server())
      .post('/api/v1/auth/web/verify')
      .send({ phone: '9710099999', code: '123456' })
      .expect(404);
    await setWebSignin(h, true);
    const m = await webSignIn(h, phone());
    await setWebSignin(h, false);
    await webGet(h, m, '/api/v1/me').expect(401);
    await setWebSignin(h, true);
  });
});

describe('web sign-in', () => {
  beforeAll(async () => {
    await setWebSignin(h, true);
  });

  it('sets both cookies with the right attributes and no token in the body', async () => {
    const m = await webSignIn(h, phone(), { consent: false });
    const body = WebSignInResult.parse(m.body);
    expect(JSON.stringify(body)).not.toContain(m.token);
    expect(body.next).toBe('consent');
    const member = m.setCookies.find((c) => c.startsWith(`${MEMBER_SESSION_COOKIE}=`))!;
    const csrf = m.setCookies.find((c) => c.startsWith('__Host-tatva_csrf='))!;
    for (const flag of ['Path=/', 'Secure', 'SameSite=Lax']) {
      expect(member).toContain(flag);
      expect(csrf).toContain(flag);
    }
    expect(member).toContain('HttpOnly');
    expect(csrf).not.toContain('HttpOnly');
    expect(member).not.toMatch(/Domain=/i);
    expect(member).toMatch(/Max-Age=\d+/);
  });

  it('a new number cannot use member features until consent is recorded', async () => {
    const m = await webSignIn(h, phone(), { consent: false });
    const me = await webGet(h, m, '/api/v1/me').expect(200);
    expect(me.body.status).toBe('pending_consent');
    await webGet(h, m, '/api/v1/me/consents').expect(403);
  });

  it('GET /me works with the cookie; a route without @WebSession ignores it', async () => {
    const m = await webSignIn(h, phone());
    const me = await webGet(h, m, '/api/v1/me').expect(200);
    expect(me.body.id).toBe(m.userId);
    await webGet(h, m, '/api/v1/me/devices').expect(401);
  });

  it('a cookie write without the CSRF header, with a wrong one, or from another origin is 403', async () => {
    const m = await webSignIn(h, phone());
    await request(server())
      .post('/api/v1/auth/web/logout')
      .set('Cookie', m.cookie)
      .set('Origin', WEB_ORIGIN)
      .expect(403)
      .expect((r) => expect(r.body.error.code).toBe('CSRF_REJECTED'));
    await request(server())
      .post('/api/v1/auth/web/logout')
      .set('Cookie', m.cookie)
      .set('Origin', WEB_ORIGIN)
      .set(CSRF_HEADER, 'x'.repeat(m.csrf.length))
      .expect(403);
    await request(server())
      .post('/api/v1/auth/web/logout')
      .set('Cookie', m.cookie)
      .set('Origin', 'https://evil.example')
      .set(CSRF_HEADER, m.csrf)
      .expect(403);
    // Still signed in: none of those writes ran.
    await webGet(h, m, '/api/v1/me').expect(200);
  });

  it('signing in while holding an older cookie revokes the older session', async () => {
    const p = phone();
    const first = await webSignIn(h, p);
    const second = await webSignIn(h, p, { existingCookie: first.cookie });
    await webGet(h, first, '/api/v1/me').expect(401);
    await webGet(h, second, '/api/v1/me').expect(200);
  });

  it('logout clears the cookies and revokes the session', async () => {
    const m = await webSignIn(h, phone());
    const res = await webWrite(h, m, 'post', '/api/v1/auth/web/logout').expect(204);
    const set = setCookieList(res.headers);
    expect(set.some((c) => c.startsWith(`${MEMBER_SESSION_COOKIE}=;`))).toBe(true);
    await webGet(h, m, '/api/v1/me').expect(401);
  });

  it('a dead cookie answers 401 SESSION_EXPIRED and clears the member cookie', async () => {
    const m = await webSignIn(h, phone());
    await h.db.sql`UPDATE sessions SET revoked_at = now() WHERE user_id = ${m.userId}`;
    await h.valkey.flushdb();
    const res = await webGet(h, m, '/api/v1/me').expect(401);
    expect(res.body.error.code).toBe('SESSION_EXPIRED');
    const set = setCookieList(res.headers);
    expect(set.some((c) => c.startsWith(`${MEMBER_SESSION_COOKIE}=;`))).toBe(true);
  });

  it('a request with both a bearer and a cookie uses the bearer only', async () => {
    const web = await webSignIn(h, phone());
    const app = await memberFactory(h, '97200')('Bearer Person', 'homeowner');
    const me = await request(server())
      .get('/api/v1/me')
      .set('Cookie', web.cookie)
      .set(bearer(app.token))
      .expect(200);
    expect(me.body.id).toBe(app.userId);
  });
});

describe('session list and sign-out', () => {
  beforeAll(async () => {
    await setWebSignin(h, true);
  });

  it('lists only own sessions with `current`, revokes one, and 404s on another member', async () => {
    const p = phone();
    const a = await webSignIn(h, p);
    const b = await webSignIn(h, p); // a second browser of the same person
    const other = await webSignIn(h, phone());
    const list = MemberSessionList.parse(
      (await webGet(h, b, '/api/v1/auth/sessions').expect(200)).body,
    );
    expect(list.items).toHaveLength(2);
    expect(list.items.filter((s) => s.current)).toHaveLength(1);
    expect(list.items[0]!.device_label).toBe('Chrome on Mac');
    expect(JSON.stringify(list)).not.toMatch(/127\.0\.0\.1|ip/);
    const aSession = list.items.find((s) => !s.current)!;
    await webWrite(h, other, 'delete', `/api/v1/auth/sessions/${aSession.id}`).expect(404);
    await webWrite(h, b, 'delete', `/api/v1/auth/sessions/${aSession.id}`).expect(204);
    await webGet(h, a, '/api/v1/me').expect(401);
    await webGet(h, b, '/api/v1/me').expect(200);
    const [audit] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM audit_log WHERE action = 'auth.session_revoke' AND entity_id = ${aSession.id}`;
    expect(audit?.n).toBe(1);
  });

  it('logout-all with the cookie revokes every session, bearer ones included', async () => {
    const app = await memberFactory(h, '97300')('Both Ways', 'homeowner');
    const [row] = await h.db.sql<
      { phone: string }[]
    >`SELECT phone FROM users WHERE id = ${app.userId}`;
    const web = await webSignIn(h, row!.phone.replace(/^\+91/, ''));
    expect(web.userId).toBe(app.userId);
    await webWrite(h, web, 'post', '/api/v1/auth/logout-all').expect(204);
    await webGet(h, web, '/api/v1/me').expect(401);
    await request(server()).get('/api/v1/me').set(bearer(app.token)).expect(401);
  });

  it('wall studio: redesign routes take the cookie, and writes need the CSRF value', async () => {
    const m = await webSignIn(h, phone());
    expect((await webGet(h, m, '/api/v1/rooms/redesigns')).status).not.toBe(401);
    const body = { set_id: '00000000-0000-4000-8000-000000000001', budget: 'refresh' };
    await request(server())
      .post('/api/v1/rooms/redesigns')
      .set('Cookie', m.cookie)
      .set('Origin', WEB_ORIGIN)
      .send(body)
      .expect(403)
      .expect((r) => expect(r.body.error.code).toBe('CSRF_REJECTED'));
    const written = await webWrite(h, m, 'post', '/api/v1/rooms/redesigns').send(body);
    expect(written.status).not.toBe(401);
    expect(written.body?.error?.code).not.toBe('CSRF_REJECTED');
  });

  it('admin routes ignore the member cookie', async () => {
    const m = await webSignIn(h, phone());
    const res = await request(server()).get('/api/v1/admin/me').set('Cookie', m.cookie);
    expect(res.status).toBe(401);
  });

  it('web AI helpers: AI, room and file routes take the cookie, and writes need the CSRF value', async () => {
    const m = await webSignIn(h, phone());
    const status = await webGet(h, m, '/api/v1/ai/status').expect(200);
    expect(typeof status.body.enabled).toBe('boolean');
    expect((await webGet(h, m, '/api/v1/rooms/photo-sets')).status).not.toBe(401);
    const brief = {
      room_type: 'living',
      style_ids: [],
      needs: 'More storage',
      must_keep: '',
    };
    await request(server())
      .post('/api/v1/ai/briefs')
      .set('Cookie', m.cookie)
      .set('Origin', WEB_ORIGIN)
      .send(brief)
      .expect(403)
      .expect((r) => expect(r.body.error.code).toBe('CSRF_REJECTED'));
    const written = await webWrite(h, m, 'post', '/api/v1/ai/briefs').send(brief);
    expect(written.status).not.toBe(401);
    expect(written.body?.error?.code).not.toBe('CSRF_REJECTED');
    const file = await webWrite(h, m, 'post', '/api/v1/files').send({
      purpose: 'ai_input',
      mime: 'image/jpeg',
      size_bytes: 1000,
      sha256: 'a'.repeat(64),
    });
    expect(file.status).not.toBe(401);
    expect(file.body?.error?.code).not.toBe('CSRF_REJECTED');
    // Reading a file and the phone-only routes still ignore the cookie.
    await webGet(h, m, '/api/v1/me/devices').expect(401);
  });
});

describe('csrf comparison', () => {
  it('needs both values, equal length and equal bytes', () => {
    const t = 'a'.repeat(43);
    expect(csrfTokensMatch(t, t)).toBe(true);
    expect(csrfTokensMatch(t, 'b'.repeat(43))).toBe(false);
    expect(csrfTokensMatch(t, t + 'a')).toBe(false);
    expect(csrfTokensMatch(undefined, t)).toBe(false);
    expect(csrfTokensMatch('short', 'short')).toBe(false);
  });
});
