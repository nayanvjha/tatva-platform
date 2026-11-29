import { randomUUID } from 'node:crypto';
import { CSRF_COOKIE, CSRF_HEADER, LegalNoticeList, MEMBER_SESSION_COOKIE } from '@tatva/contracts';
import request from 'supertest';
import type { DevLogSmsSender } from '../src/modules/auth/sms/dev-log.sender';
import { SMS_SENDER } from '../src/modules/auth/sms/sms-sender';
import type { Harness } from './harness';
import { statusWithBody } from './member';

/** DS-008 test helper: the origin the harness allows for cookie writes (PUBLIC_WEB_URL's). */
export const WEB_ORIGIN = 'http://public.localhost:3000';

/** The `Set-Cookie` lines of a response, as a list. */
export function setCookieList(headers: Record<string, unknown>): string[] {
  const v = headers['set-cookie'];
  return Array.isArray(v) ? v.map(String) : typeof v === 'string' ? [v] : [];
}

export interface WebMember {
  /** The raw `Cookie` header value: the member cookie and the CSRF cookie. */
  cookie: string;
  csrf: string;
  token: string;
  userId: string;
  setCookies: string[];
}

export function cookiesFrom(setCookie: string[] | string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of [setCookie ?? []].flat()) {
    const [pair] = line.split(';');
    const [k, ...v] = pair!.split('=');
    out[k!.trim()] = v.join('=');
  }
  return out;
}

export const setWebSignin = (h: Harness, enabled: boolean) =>
  h.db
    .sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = 'features.web_member_signin'`;

/** Signs a phone in on the web (switch must be on). `existingCookie` is sent with the verify. */
export async function webSignIn(
  h: Harness,
  phone: string,
  options: { existingCookie?: string; consent?: boolean; userAgent?: string } = {},
): Promise<WebMember & { body: Record<string, unknown> }> {
  const server = h.app.getHttpServer();
  const sms = h.app.get<DevLogSmsSender>(SMS_SENDER);
  await h.valkey.flushdb();
  await request(server)
    .post('/api/v1/auth/otp/request')
    .send({ phone })
    .expect(statusWithBody(202));
  let req = request(server)
    .post('/api/v1/auth/web/verify')
    .set(
      'User-Agent',
      options.userAgent ??
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) Chrome/130.0 Safari/537.36',
    );
  if (options.existingCookie) req = req.set('Cookie', options.existingCookie);
  const res = await req.send({ phone, code: sms.sent.at(-1)!.code }).expect(statusWithBody(200));
  const setCookies = setCookieList(res.headers);
  const jar = cookiesFrom(setCookies);
  const token = jar[MEMBER_SESSION_COOKIE]!;
  const csrf = jar[CSRF_COOKIE]!;
  const member: WebMember = {
    cookie: `${MEMBER_SESSION_COOKIE}=${token}; ${CSRF_COOKIE}=${csrf}`,
    csrf,
    token,
    userId: (res.body as { user: { id: string } }).user.id,
    setCookies,
  };
  if (options.consent !== false) await webConsent(h, member);
  return { ...member, body: res.body as Record<string, unknown> };
}

/** Records the current notices with the cookie (a new number starts at `pending_consent`). */
export async function webConsent(h: Harness, m: WebMember): Promise<void> {
  const server = h.app.getHttpServer();
  const notices = LegalNoticeList.parse(
    (await request(server).get('/api/v1/legal/notices/current').expect(statusWithBody(200))).body,
  );
  const res = await request(server)
    .post('/api/v1/me/consents')
    .set('Cookie', m.cookie)
    .set('Origin', WEB_ORIGIN)
    .set(CSRF_HEADER, m.csrf)
    .set('Idempotency-Key', randomUUID())
    .send({
      action: 'given',
      consents: notices.data.map((n) => ({ notice_id: n.id, purposes: n.purposes })),
    });
  // Two answers on purpose (W0.07, AC-07): a helper; 201 records consent, 200 when it is current.
  if (res.status !== 201 && res.status !== 200)
    throw new Error(`consent failed ${res.status}: ${JSON.stringify(res.body)}`);
}

/** A cookie-authenticated write with a good origin and CSRF header. */
export function webWrite(
  h: Harness,
  m: WebMember,
  method: 'post' | 'put' | 'patch' | 'delete',
  path: string,
) {
  const agent = request(h.app.getHttpServer());
  return agent[method](path)
    .set('Cookie', m.cookie)
    .set('Origin', WEB_ORIGIN)
    .set(CSRF_HEADER, m.csrf);
}

export function webGet(h: Harness, m: WebMember, path: string) {
  return request(h.app.getHttpServer()).get(path).set('Cookie', m.cookie);
}
