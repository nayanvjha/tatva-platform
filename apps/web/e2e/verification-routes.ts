import type { Page, Route } from '@playwright/test';
import type {
  AdminVerificationCase,
  AdminVerificationDocument,
  AdminVerificationReference,
} from '@tatva/contracts';

/** The stub API (stub-api.ts, STUB_PORT). */
const STUB_PORT = 4100;

/** A 1 x 1 PNG for the private document links (the console CSP allows data: images). */
export const PNG =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

export interface Call {
  method: string;
  path: string;
  /** Header values as sent (the reasons are URL-encoded). */
  headers: Record<string, string>;
  body: unknown;
}

type Answer = { status: number; body: unknown } | null;

export interface CaseRoutes {
  calls: Call[];
  /** The case as the API would answer now (decisions change it). */
  current: () => AdminVerificationCase;
  set: (c: AdminVerificationCase) => void;
}

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
export const apiError = (code: string, details: Record<string, unknown> = {}) => ({
  error: { code, message: code, details, request_id: 'e2e' },
});

/**
 * The browser side of ADM-24 in the Playwright smoke: every `/api/v1/admin/**` call the page
 * makes is answered here from the case fixture (and recorded with its headers, so a spec can
 * check that each private read carries `X-Access-Reason` and each write its `X-Action-Reason`).
 * Background queue reads go on to the stub API. `override` may answer a call first (a 409, a
 * 422, a session that ended).
 */
export async function routeCase(
  page: Page,
  initial: AdminVerificationCase,
  override: (call: Call) => Answer = () => null,
): Promise<CaseRoutes> {
  let c = initial;
  const calls: Call[] = [];
  await page.route('**/api/v1/admin/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const path = `${url.pathname.replace('/api/v1/admin', '')}${url.search}`;
    // Background reads (the queue, the rail badges' GET /dashboard and the idle warning's
    // GET /me) go on to the stub.
    if (
      req.method() === 'GET' &&
      ['/api/v1/admin/verifications', '/api/v1/admin/dashboard', '/api/v1/admin/me'].includes(
        url.pathname,
      )
    ) {
      const res = await route.fetch({
        url: `http://127.0.0.1:${STUB_PORT}${url.pathname}${url.search}`,
      });
      return route.fulfill({ response: res });
    }
    const call: Call = {
      method: req.method(),
      path,
      headers: req.headers(),
      body: req.postData() ? (JSON.parse(req.postData()!) as unknown) : undefined,
    };
    calls.push(call);
    const forced = override(call);
    if (forced) return json(route, forced.status, forced.body);
    const base = `/verifications/${c.id}`;
    const body = (call.body ?? {}) as Record<string, unknown>;
    if (call.method === 'GET' && path === base) return json(route, 200, c);
    if (call.method === 'GET' && path.startsWith('/files/')) {
      return json(route, 200, {
        url: PNG,
        expires_at: new Date(Date.now() + 5 * 60_000).toISOString(),
        mime: 'image/png',
        width: 1,
        height: 1,
      });
    }
    if (call.method === 'POST' && path === `${base}/reveal`) {
      return json(route, 200, {
        field: body.field,
        target_id: String(body.document_id ?? body.reference_index),
        value: body.field === 'id_number' ? '06ABCDE1234F1Z5' : '+910000004410',
      });
    }
    const doc = /\/documents\/([^/]+)$/.exec(path)?.[1];
    if (call.method === 'PATCH' && doc) {
      const saved = c.documents.find((d) => d.id === doc)!;
      const next: AdminVerificationDocument = {
        ...saved,
        status: body.status as AdminVerificationDocument['status'],
        reason_code: (body.reason_code as AdminVerificationDocument['reason_code']) ?? null,
        note: (body.note as string | undefined) ?? null,
        decided: { name: 'Meera Nair', at: new Date().toISOString() },
      };
      c = { ...c, documents: c.documents.map((d) => (d.id === doc ? next : d)) };
      return json(route, 200, next);
    }
    const ref = /\/references\/(\d)$/.exec(path)?.[1];
    if (call.method === 'PATCH' && ref !== undefined) {
      const saved = c.references.find((r) => r.index === Number(ref))!;
      const next: AdminVerificationReference = {
        ...saved,
        outcome: body.outcome as AdminVerificationReference['outcome'],
        needs_replacement: body.outcome !== 'confirmed',
        contacted: { name: 'Meera Nair', at: new Date().toISOString() },
      };
      c = { ...c, references: c.references.map((r) => (r.index === next.index ? next : r)) };
      return json(route, 200, next);
    }
    if (call.method === 'POST' && path === `${base}/coa-check`) {
      c = {
        ...c,
        coa: {
          required: true,
          result: body.result as 'match',
          checked_on: body.checked_on as string,
          checked_by_name: 'Meera Nair',
        },
      };
      return json(route, 200, c.coa);
    }
    if (call.method === 'POST' && path === `${base}/decision`) {
      const outcome = body.outcome as 'verified' | 'needs_more' | 'rejected';
      const final = outcome !== 'needs_more';
      const at = new Date().toISOString();
      c = {
        ...c,
        status: outcome,
        decided: { name: 'Meera Nair', at },
        decision_reason_code:
          (body.reason_code as AdminVerificationCase['decision_reason_code']) ?? null,
        decision_note: (body.note as string | undefined) ?? null,
        decision_reason: decodeURIComponent(call.headers['x-action-reason'] ?? ''),
        references: c.references.map((r) =>
          final ? { ...r, name: null, phone_last4: null, erased_at: at } : r,
        ),
      };
      return json(route, 200, { case: c, next_case_id: '00000000-0000-4000-8000-000000000052' });
    }
    return json(route, 404, apiError('NOT_FOUND'));
  });
  return { calls, current: () => c, set: (x) => (c = x) };
}

/** Background queue reads in the browser go to the stub API (the server reads already do). */
export async function routeQueue(page: Page, override: (search: string) => Answer = () => null) {
  await page.route('**/api/v1/admin/verifications?*', async (route) => {
    const url = new URL(route.request().url());
    const forced = override(url.search);
    if (forced) return json(route, forced.status, forced.body);
    const res = await route.fetch({
      url: `http://127.0.0.1:${STUB_PORT}${url.pathname}${url.search}`,
    });
    return route.fulfill({ response: res });
  });
}
