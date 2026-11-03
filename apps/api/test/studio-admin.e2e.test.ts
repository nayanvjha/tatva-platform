import {
  AdminStudioCandidateList,
  AdminStudioCategory,
  AdminStudioCategoryList,
  AdminStudioDesign,
  AdminStudioDesignList,
  CanvasFeedList,
  StudioCategoryList,
  StudioDesignDetail,
  StudioDesignList,
  StudioSearchResult,
} from '@tatva/contracts';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { ADMIN_ORIGIN, staffSession, type StaffRole } from './staff-session';

/**
 * Studio curation (Track C Part 2, TC2.4; D-TC-14, D-TC-22 to D-TC-25) against the real database:
 * the eleven admin routes by role, the reason header and one audit row per write, eligibility on
 * create and publish, the search text rebuilt on every write, and the member routes seeing a
 * design the moment it is published and losing it the moment it is hidden. No SQL writes a
 * design in this file: every design is made through the console API.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
const cookies: Partial<Record<StaffRole, string>> = {};
const server = () => k.server();
const REASON = 'TC2.4 e2e reason for the audit log';

const admin = (role: StaffRole) => ({
  get: (path: string) =>
    request(server()).get(`/api/v1/admin/studio${path}`).set('Cookie', cookies[role]!),
  write: (
    method: 'post' | 'patch',
    path: string,
    body: object = {},
    reason: string | null = REASON,
  ) => {
    const agent = request(server());
    const req = agent[method](`/api/v1/admin/studio${path}`)
      .set('Cookie', cookies[role]!)
      .set('Origin', ADMIN_ORIGIN);
    if (reason !== null) req.set('X-Action-Reason', encodeURIComponent(reason));
    return req.send(body);
  },
});

const flag = (key: string, enabled: boolean) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = ${key}`;

async function audits(action: string, entityId: string) {
  return h.db.sql<{ reason: string; before: unknown; after: unknown }[]>`
    SELECT reason, before, after FROM audit_log
     WHERE action = ${action} AND entity_id = ${entityId} ORDER BY created_at`;
}

async function publicDesignIds(): Promise<string[]> {
  const res = await request(server()).get('/api/v1/studio/designs?limit=50').expect(200);
  return StudioDesignList.parse(res.body).data.map((d) => d.id);
}

async function canvasItems() {
  const res = await request(server()).get('/api/v1/canvas/feed?limit=50').expect(200);
  return CanvasFeedList.parse(res.body).data;
}

async function searchIds(q: string): Promise<string[]> {
  const res = await request(server()).post('/api/v1/studio/search').send({ q }).expect(200);
  return StudioSearchResult.parse(res.body).data.map((d) => d.id);
}

let images: string[];

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 10 });
  k = conversationKit(h, '9877');
  cookies.super_admin = await staffSession(h, 'founder@tatva.test', 'super_admin');
  cookies.ops = await staffSession(h, 'ops@tatva.test', 'ops');
  cookies.support = await staffSession(h, 'support@tatva.test', 'support');
  await flag('features.studio', true);
  await flag('features.canvas', true);
  await h.db
    .sql`UPDATE settings SET value = value || '{"thin_supply_min_per_room":0}' WHERE key = 'ideas.feed'`;
  const pro = await k.verifiedPro('Kavya Curated');
  const project = await k.kit.published(pro.token, 5, 'Courtyard bungalow');
  images = project.images.map((i) => i.id);
  await h.db.sql`UPDATE portfolio_images SET room_type = 'living' WHERE id = ${images[0]!}`;
  await h.db.sql`UPDATE portfolio_images SET room_type = 'pooja' WHERE id = ${images[1]!}`;
});

afterAll(async () => {
  await h?.close();
});

describe('access (TC2.4)', () => {
  it('every route needs a staff session; writes need a reason; Support only reads', async () => {
    const anon = await request(server()).get('/api/v1/admin/studio/designs');
    expect(anon.status).toBe(401);
    for (const path of ['/designs', '/candidates', '/categories']) {
      await admin('support').get(path).expect(200);
    }
    const body = {
      portfolio_image_id: images[0],
      title: 'Lime plaster living',
      category_slug: 'living-rooms',
    };
    await admin('support').write('post', '/designs', body).expect(403);
    const missing = await admin('ops').write('post', '/designs', body, null).expect(400);
    expect(errorOf(missing.body).code).toBe('VALIDATION_FAILED');
    await admin('support')
      .write('post', '/categories', { slug: 'courtyards', name: 'Courtyards' })
      .expect(403);
    const malformed = await admin('ops').write('patch', '/designs/not-a-uuid', {
      title: 'Nobody here',
    });
    expect(malformed.status).toBe(404);
    expect(errorOf(malformed.body).code).toBe('STUDIO_DESIGN_NOT_FOUND');
  });

  it('works while features.studio is off, so staff can prepare before launch (D-TC-23)', async () => {
    await flag('features.studio', false);
    try {
      await admin('ops').get('/designs').expect(200);
      await admin('ops').get('/categories').expect(200);
    } finally {
      await flag('features.studio', true);
    }
  });
});

describe('designs (TC2.4)', () => {
  let living: AdminStudioDesign;

  it('candidates list photos in Ideas with no design, filterable by room', async () => {
    const all = AdminStudioCandidateList.parse(
      (await admin('ops').get('/candidates').expect(200)).body,
    );
    expect(all.data.map((c) => c.portfolio_image_id).sort()).toEqual([...images].sort());
    expect(all.total).toBe(5);
    expect(all.data[0]).toMatchObject({
      project_title: 'Courtyard bungalow',
      professional_name: 'Kavya Curated',
    });
    const pooja = AdminStudioCandidateList.parse(
      (await admin('support').get('/candidates?room=pooja').expect(200)).body,
    );
    expect(pooja.data.map((c) => c.portfolio_image_id)).toEqual([images[1]]);
  });

  it('ops create a draft from a photo in Ideas, audited with the reason', async () => {
    const res = await admin('ops')
      .write('post', '/designs', {
        portfolio_image_id: images[0],
        title: 'Lime plaster living room',
        summary: 'Warm walls and a low cane bench.',
        category_slug: 'living-rooms',
      })
      .expect(201);
    living = AdminStudioDesign.parse(res.body);
    expect(living).toMatchObject({
      status: 'draft',
      published_at: null,
      eligible: true,
      is_seed: false,
      room_type: 'living',
      category: { slug: 'living-rooms', status: 'active' },
    });
    const [row] = await h.db.sql<{ search_text: string; created_by_staff: string | null }[]>`
      SELECT search_text, created_by_staff FROM studio_designs WHERE id = ${living.id}`;
    expect(row!.search_text).toContain('lime plaster living room');
    expect(row!.search_text).toContain('courtyard bungalow');
    expect(row!.created_by_staff).not.toBeNull();
    const [a] = await audits('studio.design.create', living.id);
    expect(a!.reason).toBe(REASON);
    // A photo with a design is no longer a candidate; a draft is not public.
    const left = AdminStudioCandidateList.parse(
      (await admin('ops').get('/candidates').expect(200)).body,
    );
    expect(left.data.map((c) => c.portfolio_image_id)).not.toContain(images[0]);
    expect(await publicDesignIds()).not.toContain(living.id);
  });

  it('refuses a second design, an ineligible photo and an unknown or retired category', async () => {
    const dup = await admin('ops')
      .write('post', '/designs', {
        portfolio_image_id: images[0],
        title: 'Again',
        category_slug: 'living-rooms',
      })
      .expect(409);
    expect(errorOf(dup.body).code).toBe('STUDIO_DESIGN_EXISTS');
    await h.db.sql`UPDATE portfolio_images SET ideas_excluded_at = now() WHERE id = ${images[4]!}`;
    try {
      const out = await admin('ops')
        .write('post', '/designs', {
          portfolio_image_id: images[4],
          title: 'Excluded one',
          category_slug: 'dining',
        })
        .expect(422);
      expect(errorOf(out.body).code).toBe('STUDIO_IDEA_NOT_ELIGIBLE');
    } finally {
      await h.db.sql`UPDATE portfolio_images SET ideas_excluded_at = NULL WHERE id = ${images[4]!}`;
    }
    const unknownPhoto = await admin('ops')
      .write('post', '/designs', {
        portfolio_image_id: randomUUID(),
        title: 'Nobody',
        category_slug: 'dining',
      })
      .expect(422);
    expect(errorOf(unknownPhoto.body).code).toBe('STUDIO_IDEA_NOT_ELIGIBLE');
    const unknownCat = await admin('ops')
      .write('post', '/designs', {
        portfolio_image_id: images[2],
        title: 'No category',
        category_slug: 'no-such',
      })
      .expect(404);
    expect(errorOf(unknownCat.body).code).toBe('STUDIO_CATEGORY_NOT_FOUND');
  });

  it('publishing makes it appear in the Studio feed, the one feed and search at once', async () => {
    await admin('support').write('post', `/designs/${living.id}/publish`).expect(403);
    const res = await admin('ops').write('post', `/designs/${living.id}/publish`).expect(200);
    const published = AdminStudioDesign.parse(res.body);
    expect(published.status).toBe('published');
    expect(published.published_at).not.toBeNull();
    expect(await publicDesignIds()).toContain(living.id);
    const item = (await canvasItems()).find(
      (i) => (i.kind === 'design' ? i.design.idea.id : i.idea.id) === images[0],
    );
    expect(item?.kind).toBe('design');
    expect(await searchIds('plaster')).toEqual([living.id]);
    await request(server()).get(`/api/v1/studio/designs/${living.id}`).expect(200);
    expect(await audits('studio.design.publish', living.id)).toHaveLength(1);
    const again = await admin('ops').write('post', `/designs/${living.id}/publish`).expect(409);
    expect(errorOf(again.body).code).toBe('INVALID_STATE');
    living = published;
  });

  it('an edit rebuilds the search text and records before and after', async () => {
    const res = await admin('ops')
      .write('patch', `/designs/${living.id}`, { title: 'Terrazzo living room', summary: null })
      .expect(200);
    const edited = AdminStudioDesign.parse(res.body);
    expect(edited).toMatchObject({
      title: 'Terrazzo living room',
      summary: null,
      status: 'published',
    });
    expect(await searchIds('terrazzo')).toEqual([living.id]);
    expect(await searchIds('plaster')).toEqual([]);
    const [a] = await audits('studio.design.update', living.id);
    // Titles are words a person may have written: the audit keeps the field, never the value.
    expect(a!.before).toMatchObject({
      title: '[redacted]',
      category: 'living-rooms',
      status: 'published',
    });
    expect(JSON.stringify(a)).not.toMatch(/Terrazzo|plaster/);
    await admin('ops').write('patch', `/designs/${living.id}`, {}).expect(400);
    const unknown = await admin('ops').write('patch', `/designs/${randomUUID()}`, {
      title: 'Nobody here',
    });
    expect(unknown.status).toBe(404);
    expect(errorOf(unknown.body).code).toBe('STUDIO_DESIGN_NOT_FOUND');
  });

  it('hiding removes it from the feeds, search and detail at once; a re-publish keeps its place', async () => {
    const firstPublished = living.published_at;
    const res = await admin('ops').write('post', `/designs/${living.id}/hide`).expect(200);
    expect(AdminStudioDesign.parse(res.body).status).toBe('hidden');
    expect(await publicDesignIds()).not.toContain(living.id);
    expect(await searchIds('terrazzo')).toEqual([]);
    await request(server()).get(`/api/v1/studio/designs/${living.id}`).expect(404);
    const item = (await canvasItems()).find(
      (i) => (i.kind === 'design' ? i.design.idea.id : i.idea.id) === images[0],
    );
    expect(item?.kind).toBe('idea');
    expect(await audits('studio.design.hide', living.id)).toHaveLength(1);
    const twice = await admin('ops').write('post', `/designs/${living.id}/hide`).expect(409);
    expect(errorOf(twice.body).code).toBe('INVALID_STATE');

    const back = AdminStudioDesign.parse(
      (await admin('ops').write('post', `/designs/${living.id}/publish`).expect(200)).body,
    );
    expect(back.published_at).toBe(firstPublished);
    StudioDesignDetail.parse(
      (await request(server()).get(`/api/v1/studio/designs/${living.id}`).expect(200)).body,
    );
  });

  it('refuses to publish a design whose photo left Ideas, and lists it as not eligible', async () => {
    const pooja = AdminStudioDesign.parse(
      (
        await admin('ops')
          .write('post', '/designs', {
            portfolio_image_id: images[1],
            title: 'Carved pooja niche',
            category_slug: 'pooja-corners',
          })
          .expect(201)
      ).body,
    );
    await h.db.sql`UPDATE portfolio_images SET ideas_excluded_at = now() WHERE id = ${images[1]!}`;
    try {
      const out = await admin('ops').write('post', `/designs/${pooja.id}/publish`).expect(422);
      expect(errorOf(out.body).code).toBe('STUDIO_IDEA_NOT_ELIGIBLE');
      const drafts = AdminStudioDesignList.parse(
        (await admin('support').get('/designs?status=draft').expect(200)).body,
      );
      expect(drafts.data.find((d) => d.id === pooja.id)?.eligible).toBe(false);
    } finally {
      await h.db.sql`UPDATE portfolio_images SET ideas_excluded_at = NULL WHERE id = ${images[1]!}`;
    }
  });

  it('lists by status and category with counts per status', async () => {
    const all = AdminStudioDesignList.parse((await admin('ops').get('/designs').expect(200)).body);
    expect(all.total).toBe(2);
    expect(all.counts).toEqual({ draft: 1, published: 1, hidden: 0 });
    const pooja = AdminStudioDesignList.parse(
      (await admin('ops').get('/designs?category=pooja-corners').expect(200)).body,
    );
    expect(pooja.data.map((d) => d.title)).toEqual(['Carved pooja niche']);
    expect(pooja.counts).toEqual({ draft: 1, published: 0, hidden: 0 });
    const published = AdminStudioDesignList.parse(
      (await admin('ops').get('/designs?status=published').expect(200)).body,
    );
    expect(published.data.map((d) => d.id)).toEqual([living.id]);
    await admin('ops').get('/designs?status=gone').expect(400);
  });
});

describe('categories (TC2.4)', () => {
  let courtyards: AdminStudioCategory;

  it('lists every category with design counts', async () => {
    const list = AdminStudioCategoryList.parse(
      (await admin('support').get('/categories').expect(200)).body,
    );
    const living = list.data.find((c) => c.slug === 'living-rooms');
    expect(living).toMatchObject({ status: 'active', designs_count: 1, published_count: 1 });
    expect(living!.room_types).toEqual(['living']);
  });

  it('ops create a draft; a slug is taken once; members do not see drafts', async () => {
    const res = await admin('ops')
      .write('post', '/categories', {
        slug: 'courtyards',
        name: 'Courtyards',
        descriptor: 'Open courtyards and inner gardens.',
        room_types: ['balcony'],
      })
      .expect(201);
    courtyards = AdminStudioCategory.parse(res.body);
    expect(courtyards).toMatchObject({
      status: 'draft',
      designs_count: 0,
      room_types: ['balcony'],
    });
    expect(await audits('studio.category.create', courtyards.id)).toHaveLength(1);
    const dup = await admin('ops')
      .write('post', '/categories', { slug: 'courtyards', name: 'Courtyards again' })
      .expect(409);
    expect(errorOf(dup.body).code).toBe('STUDIO_CATEGORY_EXISTS');
    const pub = StudioCategoryList.parse(
      (await request(server()).get('/api/v1/studio/categories').expect(200)).body,
    );
    expect(pub.data.map((c) => c.slug)).not.toContain('courtyards');
  });

  it('a design in a draft category cannot be published until the category is', async () => {
    const d = AdminStudioDesign.parse(
      (
        await admin('ops')
          .write('post', '/designs', {
            portfolio_image_id: images[2],
            title: 'Tulsi courtyard',
            category_slug: 'courtyards',
          })
          .expect(201)
      ).body,
    );
    const out = await admin('ops').write('post', `/designs/${d.id}/publish`).expect(409);
    expect(errorOf(out.body).code).toBe('STUDIO_CATEGORY_NOT_ACTIVE');

    await admin('ops').write('post', `/categories/${courtyards.id}/publish`).expect(403);
    const res = await admin('super_admin')
      .write('post', `/categories/${courtyards.id}/publish`)
      .expect(200);
    expect(AdminStudioCategory.parse(res.body).status).toBe('active');
    expect(await audits('studio.category.publish', courtyards.id)).toHaveLength(1);
    const pub = StudioCategoryList.parse(
      (await request(server()).get('/api/v1/studio/categories').expect(200)).body,
    );
    expect(pub.data.map((c) => c.slug)).toContain('courtyards');
    await admin('ops').write('post', `/designs/${d.id}/publish`).expect(200);
    expect(await searchIds('tulsi')).toEqual([d.id]);
  });

  it('ops reorder and describe an active category; only a Super admin renames it, and a rename reaches search', async () => {
    const reordered = await admin('ops')
      .write('patch', `/categories/${courtyards.id}`, {
        sort_order: 5,
        room_types: ['balcony', 'living'],
      })
      .expect(200);
    expect(AdminStudioCategory.parse(reordered.body)).toMatchObject({ sort_order: 5 });
    const locked = await admin('ops')
      .write('patch', `/categories/${courtyards.id}`, { name: 'Aangan' })
      .expect(403);
    expect(errorOf(locked.body).code).toBe('STAFF_ROLE_REQUIRED');
    await admin('super_admin')
      .write('patch', `/categories/${courtyards.id}`, { name: 'Aangan and courtyards' })
      .expect(200);
    const found = await searchIds('aangan');
    expect(found).toHaveLength(1);
    const [a] = await audits('studio.category.update', courtyards.id);
    // A new category goes to the end of the list unless staff place it.
    expect(a!.before).toMatchObject({ sort_order: courtyards.sort_order });
    expect(courtyards.sort_order).toBeGreaterThan(100);
    const unknown = await admin('ops').write('patch', `/categories/${randomUUID()}`, {
      sort_order: 1,
    });
    expect(unknown.status).toBe(404);
    expect(errorOf(unknown.body).code).toBe('STUDIO_CATEGORY_NOT_FOUND');
  });

  it('retiring is refused while published designs use it; after a hide it retires and leaves the chips', async () => {
    await admin('ops').write('post', `/categories/${courtyards.id}/retire`).expect(403);
    const inUse = await admin('super_admin')
      .write('post', `/categories/${courtyards.id}/retire`)
      .expect(409);
    expect(errorOf(inUse.body).code).toBe('STUDIO_CATEGORY_IN_USE');
    const designs = AdminStudioDesignList.parse(
      (await admin('ops').get('/designs?category=courtyards&status=published').expect(200)).body,
    );
    for (const d of designs.data)
      await admin('ops').write('post', `/designs/${d.id}/hide`).expect(200);
    const res = await admin('super_admin')
      .write('post', `/categories/${courtyards.id}/retire`)
      .expect(200);
    expect(AdminStudioCategory.parse(res.body).status).toBe('inactive');
    expect(await audits('studio.category.retire', courtyards.id)).toHaveLength(1);
    const pub = StudioCategoryList.parse(
      (await request(server()).get('/api/v1/studio/categories').expect(200)).body,
    );
    expect(pub.data.map((c) => c.slug)).not.toContain('courtyards');
    // A retired category takes no new designs and cannot be published again.
    const out = await admin('ops')
      .write('post', '/designs', {
        portfolio_image_id: images[3],
        title: 'Late courtyard',
        category_slug: 'courtyards',
      })
      .expect(409);
    expect(errorOf(out.body).code).toBe('STUDIO_CATEGORY_NOT_ACTIVE');
    await admin('super_admin').write('post', `/categories/${courtyards.id}/publish`).expect(409);
  });
});
