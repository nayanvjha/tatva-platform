import { ADMIN_OPS_ROUTES, rolesFor, STAFF_ROLES, type StaffRole } from '@tatva/core';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { RouteCatalogue, type RouteEntry } from '../src/common/access/route-catalogue';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * The admin RBAC matrix (P14 7.10, P14.7-1; ADMIN-005, ADMIN-020; TP RBAC-A). Generated from the
 * running application's route catalogue, so a new admin route joins the sweep the moment it exists.
 * Every admin route is called with no session, a member's app session, and an ops, support and
 * super admin session, and the refusals are exact: 401 UNAUTHENTICATED without the staff cookie
 * (the member bearer token is ignored in the admin realm), 403 STAFF_ROLE_REQUIRED for a role the
 * route does not allow. An allowed role passes the guard and meets the route's own answer for a
 * made-up id and an empty body (never 401 or 403). The P14 rows are also checked against the core
 * matrix, so the console, the API and 08 §5 cannot drift apart.
 */
let h: Harness;
const server = () => h.app.getHttpServer();
const cookies = {} as Record<StaffRole, string>;
let appToken: string;

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 9 });
  for (const role of STAFF_ROLES)
    cookies[role] = await staffSession(h, `rbac-${role}@tatva.test`, role);
  const member = await memberFactory(h, '97760')('Rbac Member', 'homeowner');
  appToken = member.token;
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  // Rate-limit buckets only; staff sessions live in Postgres.
  await h.valkey.flushdb();
});

const MADE_UP = '00000000-0000-4000-8000-0000000000aa';
const concrete = (path: string) => path.replace(/:index\b/g, '0').replace(/:[A-Za-z]+/g, MADE_UP);

/** Staff routes, with logout last (it ends the session that calls it). */
function staffRoutes(): RouteEntry[] {
  return h.app
    .get(RouteCatalogue)
    .routes()
    .filter((r) => r.access?.realm === 'admin' && r.access.auth === 'staff')
    .sort((a, b) => Number(a.path.endsWith('/logout')) - Number(b.path.endsWith('/logout')));
}
const allowed = (r: RouteEntry, role: StaffRole) =>
  role === 'super_admin' ||
  (r.access?.realm === 'admin' && r.access.auth === 'staff' && r.access.staffRoles.includes(role));

function call(r: RouteEntry, auth: (t: request.Test) => request.Test) {
  const method = r.method.toLowerCase() as 'get' | 'post' | 'patch' | 'put' | 'delete';
  let t = request(server())[method](concrete(r.path)).set('Origin', ADMIN_ORIGIN);
  t = auth(t);
  return method === 'get' ? t : t.send({});
}

describe('admin RBAC matrix (P14.7-1)', () => {
  it('covers every staff route of the application', () => {
    // 55 staff routes at the end of P14, plus the 11 Studio curation routes of TC2.4, plus the
    // library status route of community Phase 1, plus the 14 library routes of TC3.2, plus the
    // import route of TC3.4, plus bulk, clear-duplicate and duplicates of TC3.5
    // (route-coverage.test.ts holds the full surface), plus the two read-only project routes of PR1.4,
    // plus the read-only Feature status of EC-003, plus the 10 staff catalogue and finish routes of
    // BF-092 (DS-032, DS-033), plus the 5 rate card routes of BF-131 (DS-058), plus the 21
    // catalogue supply and review routes of EC-004, plus the 9 ingestion and rights routes of
    // EC-005, plus the 6 supplier member and profile routes of EC-017, plus 2 later staff routes
    // (141 on origin/main a519dbba), plus the 4 blind eval review routes of ARD 12, the 4 staff AI
    // reads of ARD 13 (run detail, metrics, settings, prompts), and the 18 Collections routes of G-06.
    // G-24 adds the four credits routes (rows 105 and 106); G-25 the three console reads (107 to 109); G-26 the three job-failure routes (110).
    // W0.03 adds the three home-link routes (rows 112 to 114).
    // W0.05 (merge of AI3-03 and AI3-04) adds the six /admin/ai/rules and six /admin/ai/knowledge routes.
    // Scenario 2 W0.06 adds the five design asset routes (list, read, file, register, review).
    // Scenario 2 W1.02 adds the five Tatva AI scorecard routes.
    // IE-M4 adds the two /admin/ai/knowledge/relations routes (list, review).
    // Scenario 2 W3.01 adds the two colour code routes (list, add).
    // Scenario 2 W4.01 adds the overdue issues list (row 115).
    // MVP-T34 adds the weekly KPI funnel read (row 116).
    // MVP-T17 adds the console project list (row 117).
    expect(staffRoutes().length).toBe(210);
  });

  it('answers 401 with no session, and 401 for a member app session, on every staff route', async () => {
    const wrong: string[] = [];
    for (const r of staffRoutes()) {
      const none = await call(r, (t) => t);
      const app = await call(r, (t) => t.set(bearer(appToken)));
      for (const [who, res] of [
        ['none', none],
        ['app', app],
      ] as const) {
        if (res.status !== 401 || res.body?.error?.code !== 'UNAUTHENTICATED')
          wrong.push(`${who} ${r.method} ${r.path} -> ${res.status} ${res.body?.error?.code}`);
      }
    }
    expect(wrong).toEqual([]);
  });

  it('answers 403 STAFF_ROLE_REQUIRED to a role the route does not allow, and lets allowed roles through', async () => {
    const wrong: string[] = [];
    for (const role of ['ops', 'support', 'super_admin'] as const) {
      for (const r of staffRoutes()) {
        if (r.path.endsWith('/logout')) continue;
        const res = await call(r, (t) => t.set('Cookie', cookies[role]));
        const code = res.body?.error?.code;
        if (allowed(r, role)) {
          if (res.status === 401 || code === 'STAFF_ROLE_REQUIRED' || code === 'CSRF_REJECTED')
            wrong.push(`${role} allowed ${r.method} ${r.path} -> ${res.status} ${code}`);
        } else if (res.status !== 403 || code !== 'STAFF_ROLE_REQUIRED') {
          wrong.push(`${role} refused ${r.method} ${r.path} -> ${res.status} ${code}`);
        }
      }
    }
    expect(wrong).toEqual([]);
  });

  it('refuses a staff write from another origin before anything else (CSRF, 08 §4.1.5)', async () => {
    const wrong: string[] = [];
    for (const r of staffRoutes().filter((x) => x.method !== 'GET')) {
      const method = r.method.toLowerCase() as 'post' | 'patch' | 'put' | 'delete';
      const agent = request(server());
      const res = await agent[method](concrete(r.path))
        .set('Origin', 'https://elsewhere.example')
        .set('Cookie', cookies.super_admin)
        .send({});
      if (res.status !== 403 || res.body?.error?.code !== 'CSRF_REJECTED')
        wrong.push(`${r.method} ${r.path} -> ${res.status}`);
    }
    expect(wrong).toEqual([]);
  });

  it('declares exactly the core matrix roles on every P14 route (08 §5)', () => {
    const byKey = new Map(
      staffRoutes().map((r) => [`${r.method} ${r.path.replace('/api/v1', '')}`, r]),
    );
    const drift: string[] = [];
    for (const row of ADMIN_OPS_ROUTES) {
      const key = `${row.method} ${row.path.replace(/\{(\w+)\}/g, ':$1')}`;
      const r = byKey.get(key);
      if (!r) {
        drift.push(`missing ${key}`);
        continue;
      }
      const declared =
        r.access?.realm === 'admin' && r.access.auth === 'staff' ? r.access.staffRoles : [];
      const expected = rolesFor(row.method, row.path);
      // Super admin holds every role in the guard, so it may be left out of the declaration.
      const norm = (xs: readonly string[]) => [...new Set([...xs, 'super_admin'])].sort();
      if (JSON.stringify(norm(declared)) !== JSON.stringify(norm(expected)))
        drift.push(`${key}: declared ${declared.join(',')} expected ${expected.join(',')}`);
    }
    expect(drift).toEqual([]);
  });

  it('ends the calling session on logout and answers 401 after it', async () => {
    const cookie = await staffSession(h, 'rbac-logout@tatva.test', 'support');
    await request(server())
      .post('/api/v1/admin/auth/logout')
      .set('Origin', ADMIN_ORIGIN)
      .set('Cookie', cookie)
      .expect(204);
    const after = await request(server()).get('/api/v1/admin/me').set('Cookie', cookie);
    expect(after.status).toBe(401);
  });
});

describe('ADMIN-020 prohibited capabilities', () => {
  it('has no admin route that reads conversations or messages (bodies reach staff only as a case excerpt)', () => {
    const reading = staffRoutes().filter((r) => /conversation|message/.test(r.path));
    expect(reading.map((r) => `${r.method} ${r.path}`)).toEqual([]);
  });

  it('has no admin route that edits member content (projects, profiles, boards, ideas text)', () => {
    const editing = staffRoutes().filter(
      (r) =>
        r.method !== 'GET' &&
        /portfolio-projects|\/profile|\/boards|\/ideas(?!-exclusion)|\/messages/.test(r.path) &&
        // EC-017 (D-EC-1705): staff publish or send back a change a supplier organisation proposed
        // to its own listing; publishing copies the supplier's words unchanged, so staff never edit it.
        !/\/catalogue\/suppliers\/:id\/profile\/(publish|send-back)$/.test(r.path),
    );
    expect(editing.map((r) => `${r.method} ${r.path}`)).toEqual([]);
  });
});

describe('G-06 Collections roles', () => {
  it('lets Support read and only Operations and Super admin write', () => {
    const rows = staffRoutes().filter((r) =>
      /^\/api\/v1\/admin\/(collections|taxonomy\/nodes)/.test(r.path),
    );
    expect(rows.length).toBe(18);
    for (const r of rows) {
      const roles =
        r.access?.realm === 'admin' && r.access.auth === 'staff'
          ? [...r.access.staffRoles].sort()
          : [];
      expect(roles, `${r.method} ${r.path}`).toEqual(
        r.method === 'GET' ? ['ops', 'super_admin', 'support'] : ['ops', 'super_admin'],
      );
    }
  });
});
