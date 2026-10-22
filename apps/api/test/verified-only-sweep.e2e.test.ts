import {
  CategoryList,
  HomeFeed,
  PortfolioProjectPublic,
  ProfessionalList,
  SitemapEntries,
} from '@tatva/contracts';
import { sitemapCacheKey } from '@tatva/db';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';
import { portfolioKit } from './portfolio';

/**
 * P8.5-01 verified-only sweep (DISCOVERY-005, PROFILE-015, SEO-009): one professional per way of
 * not being public, each walked through every public read (list, search, profile, project, the
 * project's photos, sitemaps, Home's rail). Nothing about them may appear anywhere: not their id,
 * slug, name or files. A control professional proves each read does show public people.
 */
let h: Harness;
let kit: ReturnType<typeof portfolioKit>;
const server = () => h.app.getHttpServer();
const NOW = '2026-08-12T05:00:00.000Z';

type Case = {
  key: string;
  name: string;
  proId: string;
  userId: string;
  slug: string;
  projectId: string;
  fileIds: string[];
};
const cases: Case[] = [];
let control: Case;
let homeowner: { token: string; userId: string };

async function verifiedWithWork(name: string, key: string): Promise<Case> {
  // Many sign-ups and uploads from one address: the rate buckets (Valkey) start clean each time.
  await h.valkey.flushdb();
  const p = await kit.professional(name);
  const project = await kit.published(p.token, 2, `${name} kitchen`);
  await h.db.sql`UPDATE professionals SET verification_status = 'verified', verified_at = ${NOW},
                 years_experience = 5 WHERE id = ${p.proId}`;
  const [loc] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM localities WHERE slug = 'sector-56'`;
  await h.db.sql`INSERT INTO professional_localities (professional_id, locality_id)
                 VALUES (${p.proId}, ${loc!.id})`;
  const [row] = await h.db.sql<{ slug: string }[]>`
    SELECT slug FROM professionals WHERE id = ${p.proId}`;
  const files = await h.db.sql<{ file_id: string }[]>`
    SELECT file_id FROM portfolio_images WHERE project_id = ${project.id}`;
  return {
    key,
    name,
    proId: p.proId,
    userId: p.userId,
    slug: row!.slug,
    projectId: project.id,
    fileIds: files.map((f) => f.file_id),
  };
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 7 });
  kit = portfolioKit(h, '98126');
  control = await verifiedWithWork('Visible Studio', 'control');
  homeowner = await kit.member('Asha Menon', 'homeowner');
  const [loc] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM localities WHERE slug = 'sector-56'`;
  await h.db.sql`INSERT INTO homeowner_profiles (user_id, locality_id)
                 VALUES (${homeowner.userId}, ${loc!.id})
                 ON CONFLICT (user_id) DO UPDATE SET locality_id = EXCLUDED.locality_id`;

  const exclusions: [string, string, (c: Case) => Promise<unknown>][] = [
    [
      'unverified',
      'Pending Works',
      (c) =>
        h.db.sql`UPDATE professionals SET verification_status = 'pending', verified_at = NULL
               WHERE id = ${c.proId}`,
    ],
    [
      'revoked',
      'Revoked Interiors',
      (c) =>
        h.db.sql`UPDATE professionals SET verification_status = 'suspended' WHERE id = ${c.proId}`,
    ],
    [
      'suspended',
      'Suspended Builders',
      (c) =>
        h.db.sql`UPDATE users SET status = 'suspended', suspended_at = now(),
               suspension_reason_code = 'other' WHERE id = ${c.userId}`,
    ],
    [
      'deletion pending',
      'Leaving Designs',
      (c) => h.db.sql`UPDATE users SET status = 'deletion_pending' WHERE id = ${c.userId}`,
    ],
    [
      'deleted',
      'Gone Carpentry',
      async (c) => {
        await h.db.sql`UPDATE professionals SET deleted_at = now() WHERE id = ${c.proId}`;
        await h.db.sql`UPDATE users SET status = 'deleted', deleted_at = now(), phone = NULL,
                     name = NULL, email = NULL WHERE id = ${c.userId}`;
      },
    ],
    [
      'category inactive',
      'Inactive Trade Co',
      async (c) => {
        // A trade that is no longer active leaves the professional with no active category.
        const [cat] = await h.db.sql<{ id: string }[]>`
        INSERT INTO categories (slug, name, status, sort_order, version)
        VALUES ('sweep-retired', 'Sweep Retired', 'inactive', 999, 2) RETURNING id`;
        await h.db
          .sql`UPDATE professionals SET primary_category_id = ${cat!.id} WHERE id = ${c.proId}`;
      },
    ],
  ];
  for (const [key, name, apply] of exclusions) {
    const c = await verifiedWithWork(name, key);
    await apply(c);
    cases.push(c);
  }
  // A public professional whose project is hidden, one held, and one with an unapproved photo.
  const hidden = await verifiedWithWork('Hidden Project Studio', 'project hidden');
  await h.db.sql`UPDATE portfolio_projects SET status = 'hidden' WHERE id = ${hidden.projectId}`;
  const held = await verifiedWithWork('Held Project Studio', 'project held');
  await h.db
    .sql`UPDATE portfolio_projects SET status = 'held_for_review' WHERE id = ${held.projectId}`;
  const removed = await verifiedWithWork('Removed Project Studio', 'project removed');
  await h.db.sql`UPDATE portfolio_projects SET status = 'hidden', moderation_hidden_at = now()
                 WHERE id = ${removed.projectId}`;
  cases.push(hidden, held, removed);
  await h.valkey.flushdb();
});

afterAll(async () => {
  await h?.close();
});

const everyText = (body: unknown) => JSON.stringify(body);
const leaks = (text: string, c: Case) =>
  [c.proId, c.slug, c.name, c.projectId, ...c.fileIds].filter((s) => text.includes(s));

describe('verified-only sweep (P8.5-01)', () => {
  it('the control professional shows on every read, so each read is really checked', async () => {
    const list = ProfessionalList.parse(
      (await request(server()).get('/api/v1/professionals?limit=50').expect(200)).body,
    );
    expect(list.data.map((c) => c.id)).toContain(control.proId);
    await request(server()).get(`/api/v1/professionals/${control.slug}`).expect(200);
    PortfolioProjectPublic.parse(
      (await request(server()).get(`/api/v1/portfolio-projects/${control.projectId}`).expect(200))
        .body,
    );
    await request(server()).get(`/api/v1/public/images/${control.fileIds[0]}/display`).expect(302);
  });

  it('every excluded professional and project is absent from lists, search, sitemaps and Home', async () => {
    const list = everyText(
      (await request(server()).get('/api/v1/professionals?limit=50').expect(200)).body,
    );
    await h.valkey.del(sitemapCacheKey('professionals'), sitemapCacheKey('projects'));
    const sitemaps = everyText([
      SitemapEntries.parse(
        (await request(server()).get('/api/v1/seo/sitemap/professionals').expect(200)).body,
      ),
      SitemapEntries.parse(
        (await request(server()).get('/api/v1/seo/sitemap/projects').expect(200)).body,
      ),
    ]);
    const home = everyText(
      HomeFeed.parse(
        (await request(server()).get('/api/v1/home').set(bearer(homeowner.token)).expect(200)).body,
      ),
    );
    for (const c of cases.filter((x) => !x.key.startsWith('project'))) {
      expect(leaks(list, c), `${c.key} in the list`).toEqual([]);
      expect(leaks(sitemaps, c), `${c.key} in sitemaps`).toEqual([]);
      expect(leaks(home, c), `${c.key} on Home`).toEqual([]);
      await h.valkey.flushdb();
      const search = everyText(
        (
          await request(server())
            .post('/api/v1/professionals/search')
            .send({ q: c.name.split(' ')[0] })
            .expect(200)
        ).body,
      );
      expect(leaks(search, c), `${c.key} in search`).toEqual([]);
    }
    for (const c of cases.filter((x) => x.key.startsWith('project'))) {
      expect(sitemaps.includes(c.projectId), `${c.key} in the projects sitemap`).toBe(false);
    }
  });

  it('every excluded profile, project and photo answers the same 404', async () => {
    await h.valkey.flushdb();
    const bodies = new Set<string>();
    for (const c of cases) {
      if (!c.key.startsWith('project')) {
        const r = await request(server()).get(`/api/v1/professionals/${c.slug}`).expect(404);
        bodies.add(everyText({ ...r.body, error: { ...r.body.error, request_id: '' } }));
      }
      const p = await request(server())
        .get(`/api/v1/portfolio-projects/${c.projectId}`)
        .expect(404);
      bodies.add(everyText({ ...p.body, error: { ...p.body.error, request_id: '' } }));
      for (const f of c.fileIds)
        await request(server()).get(`/api/v1/public/images/${f}/display`).expect(404);
      await h.valkey.flushdb();
    }
    expect(bodies.size, 'one body for every cause (PROFILE-017)').toBe(1);
  });

  it('a project with an unapproved photo shows its approved photos only', async () => {
    const c = await verifiedWithWork('Pending Photo Studio', 'photo pending');
    await h.db.sql`UPDATE files SET moderation_status = 'pending' WHERE id = ${c.fileIds[1]!}`;
    await h.valkey.flushdb();
    const p = PortfolioProjectPublic.parse(
      (await request(server()).get(`/api/v1/portfolio-projects/${c.projectId}`).expect(200)).body,
    );
    expect(p.images.map((i) => i.file_id)).toEqual([c.fileIds[0]]);
    await request(server()).get(`/api/v1/public/images/${c.fileIds[1]}/display`).expect(404);
  });

  it('a trade below the launch threshold leaves the listed trades; its people stay visible (D-P8-07)', async () => {
    await h.db.sql`UPDATE settings SET value = '{"min_public_per_category": 1000}'
                   WHERE key = 'discovery.launch'`;
    try {
      await h.valkey.flushdb();
      const listed = CategoryList.parse(
        (await request(server()).get('/api/v1/taxonomy/categories?listed=true').expect(200)).body,
      );
      expect(listed.data).toEqual([]);
      await request(server()).get(`/api/v1/professionals/${control.slug}`).expect(200);
    } finally {
      await h.db.sql`UPDATE settings SET value = '{"min_public_per_category": 1}'
                     WHERE key = 'discovery.launch'`;
    }
  });
});
