import {
  CanonicalSlug,
  CategoryList,
  ErrorEnvelope,
  HomeFeed,
  PortfolioProjectPublic,
  ProfessionalProfile,
} from '@tatva/contracts';
import { profilePhotoOf } from '@tatva/core';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';
import { portfolioKit } from './portfolio';

/**
 * P8 phase 3.3: `GET /professionals/{slug}`, `GET /portfolio-projects/{id}`, `GET /home`, the
 * web's checked image redirect and `GET /taxonomy/categories?listed=true` (08 §2.5; DISCOVERY-012
 * to 015, PROFILE-017, PORTFOLIO-010, SEO-001; D-P8-18 to 21, D-P8-50, D-P8-62).
 */

const errorOf = (body: unknown) => ErrorEnvelope.parse(body).error;
let h: Harness;
let kit: ReturnType<typeof portfolioKit>;
type Pro = Awaited<ReturnType<ReturnType<typeof portfolioKit>['professional']>>;
let a: Pro; // verified, cover photo, one published project with approved, pending and hidden photos
let b: Pro; // verified, no projects
let c: Pro; // unverified, one published project
let homeowner: { token: string; userId: string };
let slugA = '';
let projectA = '';
let projectC = '';
let draftA = '';
let photos: { approved: string; pending: string; hidden: string; coverFile: string; cFile: string };
const NOW = '2026-08-12T05:00:00.000Z';

const server = () => h.app.getHttpServer();

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 5 });
  kit = portfolioKit(h, '98124');
  a = await kit.professional('Sharma Interiors');
  b = await kit.professional('Kavya Rao', 'interior-designers');
  c = await kit.professional('Ravi Singh');
  homeowner = await kit.member('Ananya Gupta', 'homeowner');

  const pub = await kit.project(a.token, { title: '3 BHK living room', rights_confirmed: true });
  projectA = pub.id;
  const approved = await kit.photo(a.token, pub.id, 'approved');
  await kit.photo(a.token, pub.id, 'approved');
  const pending = await kit.photo(a.token, pub.id, 'pending');
  const hidden = await kit.photo(a.token, pub.id, 'approved');
  await kit.patch(a.token, pub.id, { status: 'published' }).expect(200);
  await h.db.sql`UPDATE portfolio_images SET moderation_hidden_at = now() WHERE id = ${hidden.id}`;
  draftA = (await kit.project(a.token, { title: 'Draft kitchen' })).id;
  projectC = (await kit.published(c.token, 1, 'Ravi kitchen')).id;
  const [cFile] = await h.db.sql<{ file_id: string }[]>`
    SELECT file_id FROM portfolio_images WHERE project_id = ${projectC} LIMIT 1`;

  const coverFile = await kit.files.uploaded(a.token, 'cover');
  await kit.files.processed(coverFile, 'approved');
  photos = {
    approved: approved.file_id,
    pending: pending.file_id,
    hidden: hidden.file_id,
    coverFile,
    cFile: cFile!.file_id,
  };

  // Verify a and b with a decided case: photo ID and GST accepted, two references confirmed.
  const [staff] = await h.db.sql<{ id: string }[]>`
    INSERT INTO staff (email, name, role) VALUES ('p8-public@example.test', 'Ops', 'ops') RETURNING id`;
  for (const p of [a, b]) {
    await h.db.sql`UPDATE professionals SET verification_status = 'verified', verified_at = ${NOW}
                   WHERE id = ${p.proId}`;
    const refs = [1, 2].map(() => ({
      relation: 'Client in 2025',
      outcome: 'confirmed',
      contacted_at: '2026-08-14T05:00:00.000Z',
      erased_at: '2026-08-14T06:00:00.000Z',
    }));
    const [kase] = await h.db.sql<{ id: string }[]>`
      INSERT INTO verification_cases (professional_id, status, requirements_version, references_data,
                                      submitted_at, sla_due_at, decided_at, decided_by_staff_id)
      VALUES (${p.proId}, 'verified', 'fd1-default-1', ${JSON.stringify(refs)}::jsonb,
              '2026-08-11T05:00:00Z', '2026-08-12T05:00:00Z', ${NOW}, ${staff!.id})
      RETURNING id`;
    for (const [slot, docType] of [
      ['photo_id', 'gov_photo_id'],
      ['business_proof', 'gst_certificate'],
    ] as const) {
      await h.db
        .sql`INSERT INTO verification_documents (case_id, slot, doc_type, status, decided_at,
                                                         decided_by_staff_id)
                     VALUES (${kase!.id}, ${slot}, ${docType}, 'accepted', ${NOW}, ${staff!.id})`;
    }
  }
  const [row] = await h.db.sql<{ slug: string }[]>`
    UPDATE professionals SET cover_file_id = ${coverFile}, previous_slugs = '{sharma-old}',
           bio = 'We design calm homes.', team_size = 6, years_experience = 12
     WHERE id = ${a.proId} RETURNING slug`;
  slugA = row!.slug;
  const [loc] = await h.db.sql<
    { id: string }[]
  >`SELECT id FROM localities WHERE slug = 'sector-56'`;
  await h.db.sql`INSERT INTO professional_localities (professional_id, locality_id)
                 VALUES (${a.proId}, ${loc!.id})`;
  await h.db
    .sql`INSERT INTO homeowner_profiles (user_id, locality_id) VALUES (${homeowner.userId}, ${loc!.id})
                 ON CONFLICT (user_id) DO UPDATE SET locality_id = EXCLUDED.locality_id`;
});

afterAll(async () => {
  await h?.close();
});

const profile = (slug: string, token?: string) => {
  const r = request(server()).get(`/api/v1/professionals/${slug}`);
  return token ? r.set(bearer(token)) : r;
};

describe('GET /professionals/{slug} (DISCOVERY-012, 013, 014; PROFILE-017)', () => {
  it('serves the public profile with its checks, projects and share link, for a guest', async () => {
    const res = await profile(slugA).expect(200);
    const p = ProfessionalProfile.parse(res.body);
    expect(p).toMatchObject({
      slug: slugA,
      display_name: 'Sharma Interiors',
      bio: 'We design calm homes.',
      team_size: 6,
      years_experience: 12,
      share_url: `http://public.localhost:3000/professionals/${slugA}`,
      viewer: null,
    });
    expect(p.localities.map((l) => l.slug)).toEqual(['sector-56']);
    expect(p.cover?.url).toContain(`files/${photos.coverFile}/display.jpg`);
    expect(p.verification).toMatchObject({
      verified_at: NOW,
      checked_doc_types: ['gov_photo_id', 'gst_certificate'],
      coa_checked_at: null,
      references_confirmed: 2,
    });
    expect(p.verification.checks.map((ch) => [ch.kind, ch.doc_type, ch.count])).toEqual([
      ['gov_photo_id', 'gov_photo_id', null],
      ['business_proof', 'gst_certificate', null],
      ['references', null, 2],
    ]);
    // Only the published project, with its two ready photos (pending and hidden do not count).
    expect(p.projects.map((pr) => [pr.title, pr.image_count])).toEqual([['3 BHK living room', 2]]);
    const text = JSON.stringify(res.body);
    for (const leak of [
      '+91',
      'gstin',
      'coa_registration',
      'phone',
      'email',
      'Client in 2025',
      'Draft kitchen',
    ]) {
      expect(text).not.toContain(leak);
    }
  });

  it('MVP-T5: the approved photo is the profile photo; a held one is never shown', async () => {
    const own = ProfessionalProfile.parse((await profile(slugA).expect(200)).body);
    expect(own.cover?.file_id).toBe(photos.coverFile);
    expect(profilePhotoOf(own)?.file_id).toBe(photos.coverFile);
    // Held for review after the fact: the profile falls back to a project cover and initials.
    await h.db.sql`UPDATE files SET moderation_status = 'flagged' WHERE id = ${photos.coverFile}`;
    try {
      const held = ProfessionalProfile.parse((await profile(slugA).expect(200)).body);
      expect(held.cover).not.toBeNull();
      expect(held.cover?.file_id).not.toBe(photos.coverFile);
      expect(profilePhotoOf(held)).toBeNull();
      expect(JSON.stringify(held)).not.toContain(photos.coverFile);
    } finally {
      await h.db
        .sql`UPDATE files SET moderation_status = 'approved' WHERE id = ${photos.coverFile}`;
    }
  });

  it('answers 404 with one body for unverified, unknown, reserved and malformed slugs', async () => {
    const [cSlug] = await h.db.sql<
      { slug: string }[]
    >`SELECT slug FROM professionals WHERE id = ${c.proId}`;
    const bodies = [];
    for (const slug of [
      cSlug!.slug,
      'nobody-here',
      'former-sharma',
      'Bad_Slug',
      'requirements-x',
    ]) {
      const res = await profile(slug).expect(404);
      const { request_id: _id, ...rest } = errorOf(res.body);
      bodies.push(rest);
    }
    for (const body of bodies) expect(body).toEqual(bodies[0]);
    expect(bodies[0]!.code).toBe('NOT_FOUND');
  });

  it('answers 301 from a previous slug to the current one (SEO-001, D-P8-18)', async () => {
    const res = await profile('sharma-old').expect(301);
    expect(res.headers.location).toBe(`/api/v1/professionals/${slugA}`);
    expect(CanonicalSlug.parse(res.body)).toEqual({ canonical_slug: slugA });
  });

  it('hides the profile the moment the account is suspended, and shows it again after', async () => {
    await h.db
      .sql`UPDATE users SET status = 'suspended', suspended_at = now(), suspension_reason_code = 'other'
                   WHERE id = ${b.userId}`;
    const [bSlug] = await h.db.sql<
      { slug: string }[]
    >`SELECT slug FROM professionals WHERE id = ${b.proId}`;
    await profile(bSlug!.slug).expect(404);
    await h.db
      .sql`UPDATE users SET status = 'active', suspended_at = NULL, suspension_reason_code = NULL
                   WHERE id = ${b.userId}`;
    await profile(bSlug!.slug).expect(200);
  });

  it('describes the viewer for signed-in callers (D-P8-19)', async () => {
    const asHomeowner = ProfessionalProfile.parse(
      (await profile(slugA, homeowner.token).expect(200)).body,
    );
    expect(asHomeowner.viewer).toEqual({
      is_self: false,
      saved: false,
      conversation_id: null,
      conversation_status: null,
      can_contact: true,
      contact_disabled_reason: null,
      reenquiry_after: null,
      following: false,
      reported_at: null,
    });
    const asSelf = ProfessionalProfile.parse((await profile(slugA, a.token).expect(200)).body);
    expect(asSelf.viewer).toMatchObject({
      is_self: true,
      can_contact: false,
      contact_disabled_reason: 'own_profile',
      saved: null,
    });
    const asOtherPro = ProfessionalProfile.parse((await profile(slugA, b.token).expect(200)).body);
    expect(asOtherPro.viewer).toMatchObject({
      is_self: false,
      can_contact: false,
      contact_disabled_reason: null,
    });
  });
});

describe('GET /portfolio-projects/{id} (DISCOVERY-015, PORTFOLIO-010)', () => {
  it('serves the project with its public photos only, in order, with alt text', async () => {
    const res = await request(server()).get(`/api/v1/portfolio-projects/${projectA}`).expect(200);
    const p = PortfolioProjectPublic.parse(res.body);
    expect(p.title).toBe('3 BHK living room');
    expect(p.professional).toMatchObject({ slug: slugA, display_name: 'Sharma Interiors' });
    expect(p.images).toHaveLength(2);
    expect(p.images[0]!.alt).toBe('Photo 1 of 2, 3 BHK living room');
    expect(p.images[0]!.url).toContain(`files/${photos.approved}/display.jpg`);
    const text = JSON.stringify(res.body);
    expect(text).not.toContain(photos.pending);
    expect(text).not.toContain(photos.hidden);
    expect(p.cover_image_id).toBe(
      p.images.find((i) => i.url.includes(photos.approved))?.id ?? p.images[0]!.id,
    );
  });

  it('answers the same 404 for a draft, an unverified owner, a hidden project and a bad id', async () => {
    for (const id of [draftA, projectC, 'not-a-uuid', '00000000-0000-4000-8000-000000000000']) {
      const res = await request(server()).get(`/api/v1/portfolio-projects/${id}`).expect(404);
      expect(errorOf(res.body).code).toBe('NOT_FOUND');
    }
    await h.db
      .sql`UPDATE portfolio_projects SET status = 'hidden', moderation_hidden_at = now() WHERE id = ${projectA}`;
    await request(server()).get(`/api/v1/portfolio-projects/${projectA}`).expect(404);
    const p = ProfessionalProfile.parse((await profile(slugA).expect(200)).body);
    expect(p.projects).toEqual([]);
    await h.db
      .sql`UPDATE portfolio_projects SET status = 'published', moderation_hidden_at = NULL WHERE id = ${projectA}`;
  });
});

describe('GET /home (DISCOVERY-011, D-P8-40, D-P8-41)', () => {
  it('serves the homeowner rail in their area, the listed categories and empty P9 lists', async () => {
    const feed = HomeFeed.parse(
      (await request(server()).get('/api/v1/home').set(bearer(homeowner.token)).expect(200)).body,
    );
    expect(feed.is_first_run).toBe(true);
    expect(feed.near_you.locality?.slug).toBe('sector-56');
    expect(feed.near_you.professionals.map((p) => p.display_name)).toEqual(['Sharma Interiors']);
    expect(feed.categories.map((cat) => cat.slug).sort()).toEqual([
      'carpenters',
      'interior-designers',
    ]);
    expect(feed.conversations).toEqual([]);
  });

  it('refuses guests and professionals', async () => {
    await request(server()).get('/api/v1/home').expect(401);
    const res = await request(server()).get('/api/v1/home').set(bearer(a.token)).expect(403);
    expect(errorOf(res.body).code).toBe('ROLE_REQUIRED');
  });
});

describe('GET /public/images/{fileId}/{variant} (D-P8-21)', () => {
  const image = (fileId: string, variant = 'display') =>
    request(server()).get(`/api/v1/public/images/${fileId}/${variant}`);

  it('redirects to a fresh signed link for a public photo or cover', async () => {
    for (const id of [photos.approved, photos.coverFile]) {
      const res = await image(id).expect(302);
      expect(res.headers.location).toContain(`files/${id}/display.jpg`);
      expect(res.headers['cache-control']).toBe('no-store');
    }
    expect((await image(photos.approved, 'thumb').expect(302)).headers.location).toContain(
      'thumb.jpg',
    );
  });

  it("answers 404 for pending, hidden and unverified owners' photos and bad variants", async () => {
    for (const [id, variant] of [
      [photos.pending, 'display'],
      [photos.hidden, 'display'],
      [photos.cFile, 'display'],
      [photos.approved, 'original'],
      ['not-a-uuid', 'display'],
    ] as const) {
      await image(id, variant).expect(404);
    }
  });
});

describe('public image delivery, OD-04 option A (MB-2, D-MB2-08)', () => {
  const WEBP = Buffer.from('RIFF0000WEBPVP8 test-bytes-w400');
  const delivery = (value: object) =>
    h.db.sql`UPDATE settings SET value = ${JSON.stringify(value)}::jsonb
             WHERE key = 'media.public_delivery'`;
  const stream = { mode: 'stream', legacy_302_for: ['display', 'thumb'] };

  beforeAll(async () => {
    // What MB-2's J-12 leaves for a photo: the WebP rung written and its size recorded.
    for (const id of [photos.approved, photos.pending, photos.hidden, photos.cFile]) {
      const key = `files/${id}/w400.webp`;
      await kit.files.storage.write(key, WEBP, 'image/webp');
      await h.db.sql`UPDATE files
        SET variants = variants || ${JSON.stringify({ w400: key })}::jsonb,
            variants_meta = variants_meta || ${JSON.stringify({ w400: { w: 400, h: 300, bytes: WEBP.length } })}::jsonb
        WHERE id = ${id}`;
    }
  });

  const versionedPath = async (id: string, variant = 'w400') => {
    const res = await request(server()).get(`/api/v1/public/images/${id}/${variant}`).expect(302);
    expect(res.headers['cache-control']).toBe('no-store');
    const location = res.headers.location as string;
    expect(location).toMatch(new RegExp(`^/api/v1/public/images/${id}/${variant}/[0-9a-f]{8}$`));
    return location;
  };

  it('streams an approved public w400 with immutable caching, an ETag and 304 on revalidation', async () => {
    const path = await versionedPath(photos.approved);
    const res = await request(server())
      .get(path)
      .buffer(true)
      .parse((r, cb) => {
        const chunks: Buffer[] = [];
        r.on('data', (c: Buffer) => chunks.push(c));
        r.on('end', () => cb(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    expect(res.headers['content-type']).toBe('image/webp');
    expect(res.headers.etag).toMatch(/^"w400-[0-9a-f]{8}"$/);
    expect(Buffer.compare(res.body as Buffer, WEBP)).toBe(0);
    const again = await request(server())
      .get(path)
      .set('If-None-Match', res.headers.etag as string);
    expect(again.status).toBe(304);
  });

  it('answers 404 for a stale version, ineligible photos, the original and a deleted file', async () => {
    const path = await versionedPath(photos.approved);
    await request(server())
      .get(path.replace(/[0-9a-f]{8}$/, '00000000'))
      .expect(404);
    for (const id of [photos.pending, photos.hidden, photos.cFile]) {
      await request(server()).get(`/api/v1/public/images/${id}/w400`).expect(404);
      await request(server()).get(`/api/v1/public/images/${id}/w400/12345678`).expect(404);
    }
    await request(server())
      .get(`/api/v1/public/images/${photos.approved}/original/12345678`)
      .expect(404);
    await request(server())
      .get(`${path.slice(0, -8)}NOTHEX!!`)
      .expect(404);
  });

  it('changes the address when the row changes, so the old cached URL dies', async () => {
    const before = await versionedPath(photos.approved);
    await h.db
      .sql`UPDATE files SET updated_at = now() + interval '1 second' WHERE id = ${photos.approved}`;
    const after = await versionedPath(photos.approved);
    expect(after).not.toBe(before);
    await request(server()).get(before).expect(404);
    await request(server()).get(after).expect(200);
  });

  it('re-checks eligibility on every request: hiding the photo makes its live address 404', async () => {
    const path = await versionedPath(photos.approved);
    const [img] = await h.db.sql<{ id: string }[]>`
      SELECT id FROM portfolio_images WHERE file_id = ${photos.approved}`;
    await h.db.sql`UPDATE portfolio_images SET moderation_hidden_at = now() WHERE id = ${img!.id}`;
    try {
      await request(server()).get(path).expect(404);
    } finally {
      await h.db.sql`UPDATE portfolio_images SET moderation_hidden_at = NULL WHERE id = ${img!.id}`;
    }
  });

  it('keeps the P8 302 for display and thumb, and restores 302 everywhere in redirect mode', async () => {
    const legacy = await request(server())
      .get(`/api/v1/public/images/${photos.approved}/display`)
      .expect(302);
    expect(legacy.headers.location).toContain(`files/${photos.approved}/display.jpg`);
    const path = await versionedPath(photos.approved);
    await delivery({ mode: 'redirect', legacy_302_for: ['display', 'thumb'] });
    try {
      const signed = await request(server())
        .get(`/api/v1/public/images/${photos.approved}/w400`)
        .expect(302);
      expect(signed.headers.location).toContain(`files/${photos.approved}/w400.webp`);
      const v = await request(server()).get(path).expect(302);
      expect(v.headers.location).toContain('w400.webp');
      expect(v.headers['cache-control']).toBe('no-store');
    } finally {
      await delivery(stream);
    }
    await delivery({ mode: 'stream', legacy_302_for: [] });
    try {
      const display = await versionedPath(photos.approved, 'display');
      const res = await request(server()).get(display).expect(200);
      expect(res.headers['content-type']).toBe('image/jpeg');
    } finally {
      await delivery(stream);
    }
  });
});

describe('GET /taxonomy/categories?listed=true (D-P8-07, D-P8-62)', () => {
  it('lists only categories with enough public professionals; the default is unchanged', async () => {
    const all = CategoryList.parse(
      (await request(server()).get('/api/v1/taxonomy/categories').expect(200)).body,
    );
    expect(all.data).toHaveLength(15);
    const listed = CategoryList.parse(
      (await request(server()).get('/api/v1/taxonomy/categories?listed=true').expect(200)).body,
    );
    expect(listed.data.map((cat) => cat.slug).sort()).toEqual(['carpenters', 'interior-designers']);
    await h.db
      .sql`UPDATE settings SET value = '{"min_public_per_category":2}' WHERE key = 'discovery.launch'`;
    try {
      const two = CategoryList.parse(
        (await request(server()).get('/api/v1/taxonomy/categories?listed=true').expect(200)).body,
      );
      expect(two.data).toEqual([]);
    } finally {
      await h.db
        .sql`UPDATE settings SET value = '{"min_public_per_category":1}' WHERE key = 'discovery.launch'`;
    }
    await request(server()).get('/api/v1/taxonomy/categories?listed=maybe').expect(400);
  });
});

describe('L-14 (DISCOVERY-018)', () => {
  it('shares one bucket between profile and project reads, from settings', async () => {
    await h.db.sql`UPDATE settings SET value = jsonb_set(value, '{profile_read_per_ip_min}', '2')
                   WHERE key = 'limits.rate'`;
    try {
      // Earlier tests in this file already used L-14 from this address: start a fresh bucket.
      await h.valkey.flushdb();
      await profile(slugA).expect(200);
      await request(server()).get(`/api/v1/portfolio-projects/${projectA}`).expect(200);
      const limited = await profile(slugA).expect(429);
      expect(errorOf(limited.body).code).toBe('RATE_LIMITED');
    } finally {
      await h.db.sql`UPDATE settings SET value = jsonb_set(value, '{profile_read_per_ip_min}', '60')
                     WHERE key = 'limits.rate'`;
    }
  });
});
