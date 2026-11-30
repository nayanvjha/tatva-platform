import { randomUUID } from 'node:crypto';
import { expect, type APIRequestContext, type Page } from '@playwright/test';
import { REAL_API, TEST_CODE, TEST_PHONES } from './stack-config';

/**
 * W0.07: shared steps for the real-API project (REAL_API_E2E=on). The web test server and the
 * browser talk to the real API started by stack.ts on a temporary database; nothing here answers
 * for the API. Each flow uses its own allow-listed test number, so no flow depends on another.
 */
export const WEB = 'http://localhost:3000';
export const API = `${REAL_API}/api/v1`;

/** The test number for one flow at one width (see TEST_PHONES; at most ten). */
export const PHONES = {
  signIn: TEST_PHONES[0]!,
  signInPhone: TEST_PHONES[1]!,
  plan: TEST_PHONES[2]!,
  estimateOwner: TEST_PHONES[3]!,
  estimatePro: TEST_PHONES[4]!,
  share: TEST_PHONES[5]!,
  sharePhone: TEST_PHONES[6]!,
  export: TEST_PHONES[7]!,
} as const;

/** The ten digits the sign-in field takes ("+91" is shown beside it). */
export const tenDigits = (phone: string) => phone.slice(-10);

/**
 * The browser's own `/api/v1` calls, forwarded to the real API. APP_ENV=test has no Next.js
 * rewrite (next.config.ts), so this stands where Caddy stands when deployed. Cookies, the Origin
 * header and Set-Cookie pass through unchanged, so the real cookie session and CSRF checks apply.
 */
export async function routeToRealApi(page: Page) {
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(REAL_API) || REAL_API.endsWith(':4100'))
    throw new Error(`real-api: ${REAL_API} is not the real API on loopback`);
  await page.route(`${WEB}/api/v1/**`, async (route) => {
    const u = new URL(route.request().url());
    const res = await route.fetch({ url: `${REAL_API}${u.pathname}${u.search}` });
    await route.fulfill({ response: res });
  });
}

export interface Answer<T = unknown> {
  status: number;
  body: T;
}

/**
 * One call made by the page itself (same-origin `fetch`, the session cookie, the CSRF header the
 * web client sends, an idempotency key), so it is the signed-in browser that asks.
 */
export async function browserApi<T = Record<string, unknown>>(
  page: Page,
  method: string,
  path: string,
  body?: unknown,
): Promise<Answer<T>> {
  return page.evaluate(
    async ([m, p, b, key]) => {
      const csrf = document.cookie
        .split('; ')
        .find((c) => c.startsWith('__Host-tatva_csrf='))
        ?.split('=')[1];
      const res = await fetch(`/api/v1${p}`, {
        method: m,
        credentials: 'same-origin',
        headers: {
          'content-type': 'application/json',
          'idempotency-key': key,
          'x-tatva-message-kinds': 'brief,document,project_event',
          ...(csrf ? { 'x-tatva-csrf': csrf } : {}),
        },
        body: b === undefined ? undefined : JSON.stringify(b),
      });
      const text = await res.text();
      let parsed: unknown = text;
      try {
        parsed = JSON.parse(text);
      } catch {
        /* not JSON */
      }
      return { status: res.status, body: parsed as T };
    },
    [method, path, body, randomUUID()] as const,
  );
}

/** Like browserApi, but the answer must have this status (the body is shown when it does not). */
export async function must<T = Record<string, unknown>>(
  page: Page,
  status: number,
  method: string,
  path: string,
  body?: unknown,
): Promise<T> {
  const res = await browserApi<T>(page, method, path, body);
  expect(res.status, `${method} ${path}: ${JSON.stringify(res.body)}`).toBe(status);
  return res.body;
}

/** Agrees to the current notices (a new number starts at pending consent). */
async function consent(page: Page) {
  const notices = await must<{ data: { id: string; purposes: string[] }[] }>(
    page,
    200,
    'GET',
    '/legal/notices/current',
  );
  await must(page, 201, 'POST', '/me/consents', {
    action: 'given',
    consents: notices.data.map((n) => ({ notice_id: n.id, purposes: n.purposes })),
  });
}

/**
 * Signs the browser in through the web sign-in routes (the calls the sign-in page makes), agrees
 * to the notices and takes the homeowner role. For flows whose subject is not sign-in itself.
 */
export async function signInBrowser(page: Page, phone: string, name: string) {
  await routeToRealApi(page);
  await page.goto(`${WEB}/healthz`);
  await must(page, 202, 'POST', '/auth/otp/request', { phone });
  await must(page, 200, 'POST', '/auth/web/verify', { phone, code: TEST_CODE });
  await consent(page);
  await must(page, 200, 'PATCH', '/me', { name });
  await must(page, 200, 'PATCH', '/me/roles', { add: 'homeowner' });
  return must<{ id: string }>(page, 200, 'GET', '/me');
}

/** A member signed in the way the phone app signs in (bearer token), straight to the real API. */
export async function bearerMember(
  request: APIRequestContext,
  phone: string,
  name: string,
  role: 'homeowner' | 'professional',
) {
  const call = async (method: string, path: string, token: string | null, data?: unknown) => {
    const res = await request.fetch(`${API}${path}`, {
      method,
      headers: {
        'idempotency-key': randomUUID(),
        'x-tatva-message-kinds': 'brief,document,project_event',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      ...(data === undefined ? {} : { data }),
    });
    const text = await res.text();
    return { status: res.status(), body: (text ? JSON.parse(text) : null) as unknown };
  };
  async function ok<T = Record<string, unknown>>(
    status: number,
    method: string,
    path: string,
    token: string | null,
    data?: unknown,
  ): Promise<T> {
    const r = await call(method, path, token, data);
    expect(r.status, `${method} ${path}: ${JSON.stringify(r.body)}`).toBe(status);
    return r.body as T;
  }
  type Signed = { session: { token: string }; user: { id: string } };
  await ok(202, 'POST', '/auth/otp/request', null, { phone });
  const v = await ok<Signed>(200, 'POST', '/auth/otp/verify', null, { phone, code: TEST_CODE });
  const notices = await ok<{ data: { id: string; purposes: string[] }[] }>(
    200,
    'GET',
    '/legal/notices/current',
    null,
  );
  await ok(201, 'POST', '/me/consents', v.session.token, {
    action: 'given',
    consents: notices.data.map((n) => ({ notice_id: n.id, purposes: n.purposes })),
  });
  await ok(200, 'PATCH', '/me', v.session.token, { name });
  const added = await ok<Signed>(200, 'PATCH', '/me/roles', v.session.token, { add: role });
  const token = added.session.token;
  return {
    userId: v.user.id,
    token,
    ok: <T = Record<string, unknown>>(
      status: number,
      method: string,
      path: string,
      data?: unknown,
    ) => ok<T>(status, method, path, token, data),
  };
}
