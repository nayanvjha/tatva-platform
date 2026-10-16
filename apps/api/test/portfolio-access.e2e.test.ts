import { randomUUID } from 'node:crypto';
import { PortfolioProjectList } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';
import { BASE, errorOf, portfolioKit } from './portfolio';

/**
 * The access suite for the nine owner routes (P6-PLAN T15, 10 §3, P6-Q6): another owner,
 * a homeowner, a suspended account, an account pending deletion and a signed-out caller.
 * Folded into the Q1.3 generator once it exists (D-P6-36).
 */
let h: Harness;
let kit: ReturnType<typeof portfolioKit>;
const server = () => h.app.getHttpServer();

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 1 });
  kit = portfolioKit(h, '98764');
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

type Method = 'get' | 'post' | 'patch' | 'delete';
interface Route {
  name: string;
  method: Method;
  path: string;
  write: boolean;
  /** The route names one of the owner's projects (IDOR applies). */
  scoped: boolean;
  body?: object;
}

/** The nine routes against one project and one of its photos (bodies are valid). */
function nineRoutes(projectId: string, imageId: string, fileId: string): Route[] {
  const p = `${BASE}/${projectId}`;
  return [
    { name: 'list', method: 'get', path: BASE, write: false, scoped: false },
    {
      name: 'create',
      method: 'post',
      path: BASE,
      write: true,
      scoped: false,
      body: { title: 'New one' },
    },
    { name: 'detail', method: 'get', path: p, write: false, scoped: true },
    {
      name: 'update',
      method: 'patch',
      path: p,
      write: true,
      scoped: true,
      body: { title: 'Renamed' },
    },
    { name: 'delete', method: 'delete', path: p, write: true, scoped: true },
    {
      name: 'add image',
      method: 'post',
      path: `${p}/images`,
      write: true,
      scoped: true,
      body: { file_id: fileId },
    },
    {
      name: 'order',
      method: 'patch',
      path: `${p}/images/order`,
      write: true,
      scoped: true,
      body: { image_ids: [imageId] },
    },
    {
      name: 'update image',
      method: 'patch',
      path: `${p}/images/${imageId}`,
      write: true,
      scoped: true,
      body: { caption: 'Hello' },
    },
    {
      name: 'remove image',
      method: 'delete',
      path: `${p}/images/${imageId}`,
      write: true,
      scoped: true,
    },
  ];
}

function call(route: Route, token: string | null) {
  let req = request(server())[route.method](route.path);
  if (token) req = req.set(bearer(token));
  if (route.method === 'post') req = req.set('Idempotency-Key', randomUUID());
  return route.body ? req.send(route.body) : req;
}

/** An owner with one project holding one photo, plus a spare uploaded file. */
async function ownerWithProject(name: string) {
  const pro = await kit.professional(name);
  const project = await kit.project(pro.token, { title: 'Owner project' });
  const image = await kit.photo(pro.token, project.id);
  const spare = await kit.files.portfolioFile(pro.token);
  return { pro, project, image, spare };
}

describe('portfolio access (T15)', () => {
  it('another owner gets 404 on every project route and changes nothing', async () => {
    const a = await ownerWithProject('Owner A');
    const b = await kit.professional('Owner B');
    for (const route of nineRoutes(a.project.id, a.image.id, a.spare)) {
      const res = await call(route, b.token);
      if (route.scoped) {
        expect({ route: route.name, status: res.status }).toEqual({
          route: route.name,
          status: 404,
        });
        expect(errorOf(res.body).code).toBe('NOT_FOUND');
      } else {
        expect({ route: route.name, ok: res.status < 300 }).toEqual({
          route: route.name,
          ok: true,
        });
      }
    }
    // B's list shows only B's own projects; A's project and photo are untouched.
    const bList = PortfolioProjectList.parse(
      (await request(server()).get(BASE).set(bearer(b.token)).expect(200)).body,
    ).data;
    expect(bList.map((p) => p.title)).toEqual(['New one']);
    const after = await kit.detail(a.pro.token, a.project.id);
    expect(after).toMatchObject({ title: 'Owner project' });
    expect(after.images.map((i) => [i.id, i.caption])).toEqual([[a.image.id, null]]);
  });

  it('an image of one project named under another project of the same owner is 404', async () => {
    const a = await ownerWithProject('Owner C');
    const other = await kit.project(a.pro.token, { title: 'Other project' });
    const p = `${BASE}/${other.id}/images/${a.image.id}`;
    await request(server()).patch(p).set(bearer(a.pro.token)).send({ caption: 'x' }).expect(404);
    await request(server()).delete(p).set(bearer(a.pro.token)).expect(404);
    await request(server())
      .patch(`${BASE}/${other.id}/images/order`)
      .set(bearer(a.pro.token))
      .send({ image_ids: [a.image.id] })
      .expect(409);
  });

  it('a homeowner gets 403 ROLE_REQUIRED and a signed-out caller 401 on all nine', async () => {
    const a = await ownerWithProject('Owner D');
    const ho = await kit.member('Home Owner', 'homeowner');
    for (const route of nineRoutes(a.project.id, a.image.id, a.spare)) {
      const asHomeowner = await call(route, ho.token);
      expect({
        route: route.name,
        status: asHomeowner.status,
        code: errorOf(asHomeowner.body).code,
      }).toEqual({
        route: route.name,
        status: 403,
        code: 'ROLE_REQUIRED',
      });
      const signedOut = await call(route, null);
      expect({ route: route.name, status: signedOut.status }).toEqual({
        route: route.name,
        status: 401,
      });
    }
  });

  it('suspended and deletion-pending owners may read but not write', async () => {
    for (const [status, code] of [
      ['suspended', 'ACCOUNT_SUSPENDED'],
      ['deletion_pending', 'DELETION_PENDING'],
    ] as const) {
      const a = await ownerWithProject(
        status === 'suspended' ? 'Owner Suspended' : 'Owner Leaving',
      );
      await h.db.sql`UPDATE users SET status = ${status}::user_status,
        suspended_at = CASE WHEN ${status} = 'suspended' THEN now() END,
        suspension_reason_code = CASE WHEN ${status} = 'suspended' THEN 'other'::moderation_reason_code END
        WHERE id = ${a.pro.userId}`;
      for (const route of nineRoutes(a.project.id, a.image.id, a.spare)) {
        const res = await call(route, a.pro.token);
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
    }
  });

  it('a stranger cannot read a portfolio photo through GET /files/{id}', async () => {
    const a = await ownerWithProject('Owner E');
    const stranger = await kit.member('Stranger', 'homeowner');
    await request(server())
      .get(`/api/v1/files/${a.image.file_id}`)
      .set(bearer(stranger.token))
      .expect(404);
    await request(server()).get(`/api/v1/files/${a.image.file_id}`).expect(404);
    await request(server())
      .get(`/api/v1/files/${a.image.file_id}`)
      .set(bearer(a.pro.token))
      .expect(302);
  });
});
