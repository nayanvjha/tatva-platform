import { randomUUID } from 'node:crypto';
import { VerificationStatusView } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';
import { errorOf } from './portfolio';
import { ADMIN_ORIGIN, staffSession } from './staff-session';
import { DASHBOARD, REF_C, REQUIREMENTS, RESUBMIT, SUBMIT, verificationKit } from './verification';

/**
 * The access suite for the five owner verification routes (P7-PLAN T12, 10 §3, SEC-03): another
 * professional, a homeowner, a suspended account, an account pending deletion, a signed-out
 * caller, and staff sessions of every role (the app realm does not accept them). No owner path
 * carries a case id, so another professional can only ever reach their own case.
 */
let h: Harness;
let kit: ReturnType<typeof verificationKit>;
const server = () => h.app.getHttpServer();

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 3 });
  kit = verificationKit(h, '98763');
  await h.db.sql`UPDATE settings SET value = jsonb_set(value, '{per_ip_hour}', '1000')
    WHERE key = 'auth.otp'`;
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  const keys = await h.valkey.keys('rl:*');
  if (keys.length) await h.valkey.del(...keys);
});

interface Route {
  name: string;
  method: 'get' | 'post';
  path: string;
  write: boolean;
  /** Needs the professional role (route 1 answers any role). */
  professional: boolean;
  body?: object;
}

function routes(submitBody: object, resubmitBody: object): Route[] {
  return [
    { name: 'requirements', method: 'get', path: REQUIREMENTS, write: true, professional: false },
    {
      name: 'submit',
      method: 'post',
      path: SUBMIT,
      write: true,
      professional: true,
      body: submitBody,
    },
    {
      name: 'resubmit',
      method: 'post',
      path: RESUBMIT,
      write: true,
      professional: true,
      body: resubmitBody,
    },
    { name: 'status', method: 'get', path: SUBMIT, write: false, professional: true },
    { name: 'dashboard', method: 'get', path: DASHBOARD, write: false, professional: true },
  ];
}

function call(route: Route, auth: { token?: string; cookie?: string } = {}) {
  let req = request(server())[route.method](route.path);
  if (auth.token) req = req.set(bearer(auth.token));
  if (auth.cookie) req = req.set('Cookie', auth.cookie).set('Origin', ADMIN_ORIGIN);
  if (route.method === 'post') req = req.set('Idempotency-Key', randomUUID());
  return route.body ? req.send(route.body) : req;
}

/** An owner whose case was sent back, so every route has something to act on. */
async function ownerSentBack(name: string) {
  const pro = await kit.professional(name);
  await kit.submit(pro.token, await kit.body(pro.token)).expect(201);
  const [c] = await h.db.sql<{ id: string }[]>`
    SELECT id FROM verification_cases WHERE professional_id = ${pro.proId}`;
  const [doc] = await h.db.sql<{ id: string }[]>`
    SELECT id FROM verification_documents WHERE case_id = ${c!.id}`;
  await kit.sendBack(c!.id, { documents: [doc!.id], references: [1] });
  return { pro, caseId: c!.id, docId: doc!.id };
}

describe('verification owner access (T12)', () => {
  it('another professional reaches only their own case and changes nothing of A', async () => {
    const a = await ownerSentBack('Owner A');
    const b = await kit.professional('Owner B');
    const aFile = await kit.photo(a.pro.token);
    // B names A's document and A's photo: 409 for B (B has no case), nothing of A moves.
    const resubmit = await kit.resubmit(b.token, {
      documents: [{ replaces_document_id: a.docId, file_id: aFile }],
      references: [{ ...REF_C, replaces_index: 1 }],
    });
    expect([resubmit.status, errorOf(resubmit.body).code]).toEqual([409, 'NO_OPEN_CASE']);
    // B submits with A's photo: 404, as for any file B does not own.
    const stolen = await kit.body(b.token);
    (stolen.documents[0] as { file_id: string }).file_id = aFile;
    const submit = await kit.submit(b.token, stolen);
    expect([submit.status, errorOf(submit.body).code]).toEqual([404, 'NOT_FOUND']);
    // B's reads show B's state only.
    const bView = await kit.status(b.token);
    expect(bView).toMatchObject({ verification_status: 'not_started', current_case: null });
    const aView = VerificationStatusView.parse(
      (await request(server()).get(SUBMIT).set(bearer(a.pro.token)).expect(200)).body,
    );
    expect(aView.current_case).toMatchObject({ id: a.caseId, status: 'needs_more' });
    const [file] = await h.db.sql<{ deleted: boolean }[]>`
      SELECT deleted_at IS NOT NULL AS deleted FROM files WHERE id = ${aFile}`;
    expect(file!.deleted).toBe(false);
  });

  it('a homeowner gets 403 ROLE_REQUIRED on routes 2 to 5; signed out is 401 on all five', async () => {
    const a = await ownerSentBack('Owner C');
    const ho = await kit.member('Home Owner', 'homeowner');
    const list = routes(await kit.body(a.pro.token), {
      documents: [{ replaces_document_id: a.docId, file_id: await kit.photo(a.pro.token) }],
      references: [{ ...REF_C, replaces_index: 1 }],
    });
    for (const route of list) {
      const asHomeowner = await call(route, { token: ho.token });
      if (route.professional) {
        expect({
          route: route.name,
          status: asHomeowner.status,
          code: errorOf(asHomeowner.body).code,
        }).toEqual({
          route: route.name,
          status: 403,
          code: 'ROLE_REQUIRED',
        });
      } else {
        expect({ route: route.name, status: asHomeowner.status }).toEqual({
          route: route.name,
          status: 200,
        });
      }
      const signedOut = await call(route);
      expect({ route: route.name, status: signedOut.status }).toEqual({
        route: route.name,
        status: 401,
      });
    }
    expect((await kit.status(a.pro.token)).current_case!.status).toBe('needs_more');
  });

  it('suspended and deletion-pending owners may read but not write', async () => {
    for (const [status, code] of [
      ['suspended', 'ACCOUNT_SUSPENDED'],
      ['deletion_pending', 'DELETION_PENDING'],
    ] as const) {
      const a = await ownerSentBack(status === 'suspended' ? 'Owner Suspended' : 'Owner Leaving');
      const list = routes(await kit.body(a.pro.token), {
        documents: [{ replaces_document_id: a.docId, file_id: await kit.photo(a.pro.token) }],
        references: [{ ...REF_C, replaces_index: 1 }],
      });
      await h.db.sql`UPDATE users SET status = ${status}::user_status,
        suspended_at = CASE WHEN ${status} = 'suspended' THEN now() END,
        suspension_reason_code = CASE WHEN ${status} = 'suspended' THEN 'other'::moderation_reason_code END
        WHERE id = ${a.pro.userId}`;
      for (const route of list) {
        const res = await call(route, { token: a.pro.token });
        if (route.write) {
          expect({ status, route: route.name, code: errorOf(res.body).code }).toEqual({
            status,
            route: route.name,
            code,
          });
        } else {
          expect({ status, route: route.name, http: res.status }).toEqual({
            status,
            route: route.name,
            http: 200,
          });
        }
      }
      const [c] = await h.db.sql<{ status: string }[]>`
        SELECT status FROM verification_cases WHERE id = ${a.caseId}`;
      expect(c!.status).toBe('needs_more');
    }
  });

  it('staff sessions (ops, support, super admin) are not members: 401 on every owner route', async () => {
    const a = await ownerSentBack('Owner D');
    const list = routes(await kit.body(a.pro.token), {
      documents: [{ replaces_document_id: a.docId, file_id: await kit.photo(a.pro.token) }],
      references: [{ ...REF_C, replaces_index: 1 }],
    });
    for (const role of ['ops', 'support', 'super_admin'] as const) {
      const cookie = await staffSession(h, `${role}@tatva.test`, role);
      for (const route of list) {
        const res = await call(route, { cookie });
        expect({ role, route: route.name, status: res.status }).toEqual({
          role,
          route: route.name,
          status: 401,
        });
      }
    }
  });
});
