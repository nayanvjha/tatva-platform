import {
  AdminCategory,
  AdminCategoryList,
  AdminLocality,
  AdminLocalityList,
  AdminService,
  AdminServiceList,
  CategoryList,
  ErrorEnvelope,
  LocalityList,
  ServiceList,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { ADMIN_ORIGIN as ORIGIN, staffSession, type StaffRole as Role } from './staff-session';

let h: Harness;
const server = () => h.app.getHttpServer();
const errorCode = (body: unknown) => ErrorEnvelope.parse(body).error.code;

const cookies: Partial<Record<Role, string>> = {};

const signIn = (email: string, role: Role) => staffSession(h, email, role);

const as = (role: Role) => ({
  get: (path: string) =>
    request(server()).get(`/api/v1/admin${path}`).set('Cookie', cookies[role]!),
  write: (method: 'post' | 'patch', path: string, body: object, reason?: string) => {
    const agent = request(server());
    const req = (
      method === 'post' ? agent.post(`/api/v1/admin${path}`) : agent.patch(`/api/v1/admin${path}`)
    )
      .set('Cookie', cookies[role]!)
      .set('Origin', ORIGIN);
    if (reason !== undefined) req.set('X-Action-Reason', encodeURIComponent(reason));
    return req.send(body);
  },
});

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 4 });
  cookies.super_admin = await signIn('founder@tatva.test', 'super_admin');
  cookies.ops = await signIn('ops@tatva.test', 'ops');
  cookies.support = await signIn('support@tatva.test', 'support');
});
afterAll(async () => {
  await h?.close();
});
beforeEach(async () => {
  // Keep the staff sessions; clear only rate-limit counters between tests.
  const keys = await h.valkey.keys('rl:*');
  if (keys.length) await h.valkey.del(...keys);
});

async function auditRows(action: string, entityId: string) {
  return h.db.sql`SELECT actor_type, reason, before, after FROM audit_log
    WHERE action = ${action} AND entity_id = ${entityId} ORDER BY created_at`;
}

describe('ADM-14 categories', () => {
  it('lists every status with counts; support sees no targets', async () => {
    const list = AdminCategoryList.parse(
      (await as('super_admin').get('/taxonomy/categories').expect(200)).body,
    );
    expect(list.data).toHaveLength(16);
    expect(list.data.some((c) => c.status === 'inactive')).toBe(true);
    const inactive = AdminCategoryList.parse(
      (await as('ops').get('/taxonomy/categories?status=inactive').expect(200)).body,
    );
    expect(inactive.data.every((c) => c.status === 'inactive')).toBe(true);
    const support = AdminCategoryList.parse(
      (await as('support').get('/taxonomy/categories').expect(200)).body,
    );
    expect(support.data.every((c) => c.target_count === null)).toBe(true);
  });

  it('needs a staff session', async () => {
    await request(server()).get('/api/v1/admin/taxonomy/categories').expect(401);
  });

  it('ops create a draft with a reason; the audit row carries it', async () => {
    const res = await as('ops')
      .write(
        'post',
        '/taxonomy/categories',
        { slug: 'solar-installer', name: 'Solar Installer' },
        'Requested by three professionals',
      )
      .expect(201);
    const created = AdminCategory.parse(res.body);
    expect(created).toMatchObject({ status: 'draft', version: 1, published_at: null });
    const rows = await auditRows('category.create', created.id);
    expect(rows[0]).toMatchObject({
      actor_type: 'staff',
      reason: 'Requested by three professionals',
    });

    const dup = await as('ops')
      .write('post', '/taxonomy/categories', { slug: 'solar-installer', name: 'Again' }, 'dup')
      .expect(409);
    expect(errorCode(dup.body)).toBe('ALREADY_EXISTS');
  });

  it('refuses a write without a reason header, and support cannot write', async () => {
    const missing = await as('ops')
      .write('post', '/taxonomy/categories', { slug: 'no-reason', name: 'No Reason' })
      .expect(400);
    expect(errorCode(missing.body)).toBe('VALIDATION_FAILED');
    const empty = await as('ops')
      .write('post', '/taxonomy/categories', { slug: 'no-reason', name: 'No Reason' }, '   ')
      .expect(400);
    expect(errorCode(empty.body)).toBe('REASON_REQUIRED');
    await as('support')
      .write(
        'post',
        '/taxonomy/categories',
        { slug: 'support-made', name: 'Support Made' },
        'because',
      )
      .expect(403);
  });

  it('ops edit only a draft; only a super admin publishes', async () => {
    const draft = AdminCategory.parse(
      (
        await as('ops')
          .write(
            'post',
            '/taxonomy/categories',
            { slug: 'acoustics', name: 'Acoustics' },
            'new trade',
          )
          .expect(201)
      ).body,
    );
    const edited = AdminCategory.parse(
      (
        await as('ops')
          .write(
            'patch',
            `/taxonomy/categories/${draft.id}`,
            { description: 'Sound treatment' },
            'copy',
          )
          .expect(200)
      ).body,
    );
    expect(edited.description).toBe('Sound treatment');
    await as('ops')
      .write('patch', `/taxonomy/categories/${draft.id}`, { target_count: 10 }, 'target')
      .expect(403);
    await as('ops')
      .write('post', `/taxonomy/categories/${draft.id}/publish`, {}, 'go live')
      .expect(403);

    const published = AdminCategory.parse(
      (
        await as('super_admin')
          .write('post', `/taxonomy/categories/${draft.id}/publish`, {}, 'Founder approved')
          .expect(200)
      ).body,
    );
    expect(published).toMatchObject({ status: 'active', version: 2 });
    expect(published.published_at).not.toBeNull();
    const again = await as('super_admin')
      .write('post', `/taxonomy/categories/${draft.id}/publish`, {}, 'twice')
      .expect(409);
    expect(errorCode(again.body)).toBe('INVALID_STATE');

    // Now live: ops can no longer edit it, and it appears on the public list.
    await as('ops')
      .write('patch', `/taxonomy/categories/${draft.id}`, { description: 'x' }, 'copy')
      .expect(403);
    const pub = CategoryList.parse(
      (await request(server()).get('/api/v1/taxonomy/categories').expect(200)).body,
    );
    expect(pub.data.some((c) => c.id === draft.id)).toBe(true);
    expect(await auditRows('category.publish', draft.id)).toHaveLength(1);
  });

  it('deactivation needs a C2 reason and a replacement when professionals use the category', async () => {
    const list = AdminCategoryList.parse(
      (await as('super_admin').get('/taxonomy/categories?status=active').expect(200)).body,
    );
    const target = list.data.find((c) => c.slug !== 'interior-designers')!;
    const replacement = list.data.find((c) => c.slug === 'interior-designers')!;
    const [user] = await h.db
      .sql`INSERT INTO users (phone, name, status) VALUES ('+919876500001', 'Pro Person', 'active') RETURNING id`;
    await h.db.sql`INSERT INTO professionals (user_id, slug, display_name, primary_category_id)
      VALUES (${user!.id}, 'pro-person', 'Pro Person', ${target.id})`;

    const short = await as('super_admin')
      .write('patch', `/taxonomy/categories/${target.id}`, { status: 'inactive' }, 'too short')
      .expect(400);
    expect(ErrorEnvelope.parse(short.body).error).toMatchObject({
      code: 'REASON_REQUIRED',
      details: { min_length: 10 },
    });
    const inUse = await as('super_admin')
      .write(
        'patch',
        `/taxonomy/categories/${target.id}`,
        { status: 'inactive' },
        'Merging into a broader trade',
      )
      .expect(409);
    expect(ErrorEnvelope.parse(inUse.body).error).toMatchObject({
      code: 'IN_USE',
      details: { primary_count: 1 },
    });

    const done = AdminCategory.parse(
      (
        await as('super_admin')
          .write(
            'patch',
            `/taxonomy/categories/${target.id}`,
            { status: 'inactive', replacement_id: replacement.id },
            'Merging into a broader trade',
          )
          .expect(200)
      ).body,
    );
    expect(done.status).toBe('inactive');
    expect(done.affected).toEqual({ primary_count: 1, additional_count: 0 });
    const rows = await auditRows('category.deactivate', target.id);
    expect(rows[0]).toMatchObject({ reason: 'Merging into a broader trade' });

    const back = AdminCategory.parse(
      (
        await as('super_admin')
          .write('patch', `/taxonomy/categories/${target.id}`, { status: 'active' }, 'Undo merge')
          .expect(200)
      ).body,
    );
    expect(back.status).toBe('active');
    expect(await auditRows('category.reactivate', target.id)).toHaveLength(1);
  });

  it('refuses a save over a newer version and names who saved first (conflict on save)', async () => {
    const draft = AdminCategory.parse(
      (
        await as('ops')
          .write('post', '/taxonomy/categories', { slug: 'stairs', name: 'Stairs' }, 'new trade')
          .expect(201)
      ).body,
    );
    const loaded = draft.updated_at;
    await new Promise((r) => setTimeout(r, 5));
    const first = AdminCategory.parse(
      (
        await as('super_admin')
          .write(
            'patch',
            `/taxonomy/categories/${draft.id}`,
            { description: 'Staircases and railings', if_updated_at: loaded },
            'Description added',
          )
          .expect(200)
      ).body,
    );
    expect(first.updated_at).not.toBe(loaded);
    const stale = await as('ops')
      .write(
        'patch',
        `/taxonomy/categories/${draft.id}`,
        { description: 'Stairs only', if_updated_at: loaded },
        'Description shortened',
      )
      .expect(409);
    expect(ErrorEnvelope.parse(stale.body).error).toMatchObject({
      code: 'INVALID_STATE',
      details: { reason: 'changed', changed_by: 'Founder Person', changed_at: first.updated_at },
    });
    const stalePublish = await as('super_admin')
      .write('post', `/taxonomy/categories/${draft.id}/publish`, { if_updated_at: loaded }, 'go')
      .expect(409);
    expect(ErrorEnvelope.parse(stalePublish.body).error.details).toMatchObject({
      reason: 'changed',
    });
    // Nothing was written by the refused requests.
    expect(await auditRows('category.update', draft.id)).toHaveLength(1);
    await as('super_admin')
      .write(
        'post',
        `/taxonomy/categories/${draft.id}/publish`,
        { if_updated_at: first.updated_at },
        'Ready',
      )
      .expect(200);
  });

  it('answers 404 for an unknown or malformed id', async () => {
    await as('super_admin')
      .write(
        'patch',
        '/taxonomy/categories/00000000-0000-4000-8000-000000000000',
        { name: 'x y' },
        'r',
      )
      .expect(404);
    await as('super_admin')
      .write('patch', '/taxonomy/categories/nope', { name: 'x y' }, 'r')
      .expect(404);
  });
});

describe('ADM-14 services', () => {
  it('support reads; ops create inactive; only a super admin edits', async () => {
    AdminServiceList.parse((await as('support').get('/taxonomy/services').expect(200)).body);
    const cats = AdminCategoryList.parse(
      (await as('ops').get('/taxonomy/categories?status=active').expect(200)).body,
    );
    const cat = cats.data[0]!;
    const proposed = AdminService.parse(
      (
        await as('ops')
          .write(
            'post',
            '/taxonomy/services',
            { category_id: cat.id, slug: 'modular-kitchen', name: 'Modular kitchen' },
            'From onboarding calls',
          )
          .expect(201)
      ).body,
    );
    expect(proposed.active).toBe(false);
    await as('ops')
      .write(
        'post',
        '/taxonomy/services',
        { category_id: cat.id, slug: 'wardrobes', name: 'Wardrobes', active: true },
        'x',
      )
      .expect(403);
    await as('ops')
      .write('patch', `/taxonomy/services/${proposed.id}`, { active: true }, 'turn on')
      .expect(403);

    const on = AdminService.parse(
      (
        await as('super_admin')
          .write('patch', `/taxonomy/services/${proposed.id}`, { active: true }, 'Approved')
          .expect(200)
      ).body,
    );
    expect(on.active).toBe(true);
    const listed = AdminServiceList.parse(
      (await as('ops').get(`/taxonomy/services?category_id=${cat.id}&active=true`).expect(200))
        .body,
    );
    expect(listed.data.map((s) => s.slug)).toContain('modular-kitchen');
    const pub = ServiceList.parse(
      (await request(server()).get(`/api/v1/taxonomy/categories/${cat.id}/services`).expect(200))
        .body,
    );
    expect(pub.data.map((s) => s.slug)).toContain('modular-kitchen');

    await as('super_admin')
      .write('patch', `/taxonomy/services/${proposed.id}`, { active: false }, 'Not offered')
      .expect(200);
    expect(await auditRows('service.deactivate', proposed.id)).toHaveLength(1);
  });
});

describe('ADM-15 areas', () => {
  it('ops read; only a super admin adds or edits; slug is fixed', async () => {
    const list = AdminLocalityList.parse((await as('ops').get('/locations').expect(200)).body);
    expect(list.data).toHaveLength(26);
    await as('support').get('/locations').expect(403);
    await as('ops')
      .write('post', '/locations', { slug: 'sector-99', name: 'Sector 99' }, 'new area')
      .expect(403);

    const added = AdminLocality.parse(
      (
        await as('super_admin')
          .write(
            'post',
            '/locations',
            { slug: 'sector-99', name: 'Sector 99', zone: 'Dwarka Expressway', pincode: '122505' },
            'Demand from homeowners',
          )
          .expect(201)
      ).body,
    );
    expect(added).toMatchObject({ city_slug: 'gurugram', active: true, verified_professionals: 0 });
    const badPin = await as('super_admin')
      .write('post', '/locations', { slug: 'sector-98', name: 'Sector 98', pincode: '022505' }, 'x')
      .expect(400);
    expect(errorCode(badPin.body)).toBe('VALIDATION_FAILED');
    const slugEdit = await as('super_admin')
      .write('patch', `/locations/${added.id}`, { slug: 'renamed' }, 'rename')
      .expect(400);
    expect(errorCode(slugEdit.body)).toBe('VALIDATION_FAILED');

    const off = AdminLocality.parse(
      (
        await as('super_admin')
          .write('patch', `/locations/${added.id}`, { active: false }, 'Added by mistake')
          .expect(200)
      ).body,
    );
    expect(off.active).toBe(false);
    const pub = LocalityList.parse(
      (await request(server()).get('/api/v1/locations').expect(200)).body,
    );
    expect(pub.data.some((l) => l.id === added.id)).toBe(false);
    expect(await auditRows('locality.deactivate', added.id)).toHaveLength(1);
  });
});
