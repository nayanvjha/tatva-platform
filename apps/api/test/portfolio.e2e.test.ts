import { randomUUID } from 'node:crypto';
import { DeletionPreview, PortfolioProjectDetail, PortfolioProjectList } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';
import { BASE, errorOf, portfolioKit } from './portfolio';

/**
 * Owner projects (08 §2.8; P6-PLAN T07 to T11; SRS §13.2 and §13.3). Photos are real presigned
 * uploads left as J-12 would leave them (`test/uploads.ts`).
 */
let h: Harness;
let kit: ReturnType<typeof portfolioKit>;
const server = () => h.app.getHttpServer();

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 9 });
  kit = portfolioKit(h, '98762');
  // Many members sign in from one test IP.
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

const events = (name: string, projectId: string) =>
  h.db.sql<{ props: Record<string, unknown>; source: string; actor_type: string }[]>`
    SELECT props, source, actor_type FROM analytics_events
    WHERE name = ${name} AND entity_id = ${projectId} ORDER BY id`;
const audits = (projectId: string) =>
  h.db.sql<{ action: string; before: unknown; after: unknown }[]>`
    SELECT action, before, after FROM audit_log WHERE entity_id = ${projectId} ORDER BY id`;

describe('POST /professionals/me/portfolio-projects (T08)', () => {
  it('creates a draft in the primary category, once per Idempotency-Key', async () => {
    const pro = await kit.professional('Asha Rao');
    const key = randomUUID();
    const body = { title: 'Modular kitchen', room_type: 'kitchen', year: 2025 };
    const first = await kit
      .create(pro.token, body, key)
      .set('X-Tatva-Screen-Id', 'P-05')
      .expect(201);
    const created = PortfolioProjectDetail.parse(first.body);
    expect(created).toMatchObject({
      title: 'Modular kitchen',
      status: 'draft',
      category: { id: await kit.categoryId('carpenters'), name: expect.any(String) },
      category_held: true,
      services: [],
      room_type: 'kitchen',
      year: 2025,
      rights_confirmed: false,
      public: false,
      public_reason: 'draft',
      cover_image_id: null,
      images: [],
      publishable: false,
      unmet_reasons: ['NO_IMAGE', 'RIGHTS_NOT_CONFIRMED'],
      published_at: null,
      first_published_at: null,
    });
    expect(first.headers['idempotent-replayed']).toBeUndefined();

    const again = await kit.create(pro.token, body, key).expect(201);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.body.id).toBe(created.id);
    expect(
      errorOf((await kit.create(pro.token, { title: 'Other' }, key).expect(422)).body).code,
    ).toBe('IDEMPOTENCY_KEY_REUSED');
    const noKey = await request(server()).post(BASE).set(bearer(pro.token)).send(body).expect(400);
    expect(errorOf(noKey.body).code).toBe('IDEMPOTENCY_KEY_REQUIRED');

    const [counted] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM portfolio_projects WHERE professional_id = ${pro.proId}`;
    expect(counted!.n).toBe(1);
    const created_events = await events('portfolio_created', created.id);
    expect(created_events).toHaveLength(1);
    expect(created_events[0]).toMatchObject({
      source: 'server',
      actor_type: 'user',
      props: {
        professional_id: pro.proId,
        project_id: created.id,
        has_locality: false,
        ai_edited: false,
        source_screen_id: 'P-05',
      },
    });
    const [audit] = await audits(created.id);
    expect(audit).toMatchObject({
      action: 'portfolio.project_create',
      after: { fields: ['room_type', 'title', 'year'] },
    });
    expect(JSON.stringify(await audits(created.id))).not.toContain('Modular kitchen');
  });

  it('checks the category, services, locality and year (D-P6-15, SRS §13.3 rules 2 and 3)', async () => {
    const pro = await kit.professional('Ravi Das');
    const painters = await kit.categoryId('painters');
    expect(
      errorOf(
        (await kit.create(pro.token, { title: 'Wardrobe', category_id: painters }).expect(422))
          .body,
      ).code,
    ).toBe('CATEGORY_NOT_HELD');

    // Hold painters as an additional category, then switch it off: held but inactive.
    await request(server())
      .post('/api/v1/professionals/me/categories')
      .set(bearer(pro.token))
      .send({
        primary_category_id: await kit.categoryId('carpenters'),
        additional_category_ids: [painters],
      })
      .expect(200);
    await kit.project(pro.token, { title: 'Accent wall', category_id: painters });
    await h.db.sql`UPDATE categories SET status = 'inactive' WHERE id = ${painters}`;
    expect(
      errorOf(
        (await kit.create(pro.token, { title: 'Wardrobe', category_id: painters }).expect(422))
          .body,
      ).code,
    ).toBe('CATEGORY_INACTIVE');
    await h.db.sql`UPDATE categories SET status = 'active' WHERE id = ${painters}`;

    // Services: one the professional offers in the category, one not offered, one elsewhere.
    const carpenters = await kit.categoryId('carpenters');
    const [offered, notOffered, otherCategory] = await h.db.sql<{ id: string }[]>`
      INSERT INTO services (category_id, slug, name, sort_order) VALUES
        (${carpenters}, 'wardrobes-p6', 'Wardrobes', 1),
        (${carpenters}, 'shelves-p6', 'Shelves', 2),
        (${painters}, 'texture-p6', 'Texture painting', 1)
      RETURNING id`;
    await request(server())
      .put('/api/v1/professionals/me/services')
      .set(bearer(pro.token))
      .send({ service_ids: [offered!.id, otherCategory!.id] })
      .expect(200);
    const tagged = await kit.project(pro.token, { title: 'Wardrobe', service_ids: [offered!.id] });
    expect(tagged.services).toEqual([{ id: offered!.id, name: 'Wardrobes' }]);
    for (const ids of [[notOffered!.id], [otherCategory!.id]]) {
      expect(
        errorOf(
          (await kit.create(pro.token, { title: 'Wardrobe', service_ids: ids }).expect(422)).body,
        ).code,
      ).toBe('SERVICE_NOT_IN_CATEGORY');
    }

    const [locality] = await h.db.sql<{ id: string }[]>`
      UPDATE localities SET active = false WHERE slug = 'dlf-phase-1' RETURNING id`;
    const inactive = await kit
      .create(pro.token, { title: 'Wardrobe', locality_id: locality!.id })
      .expect(400);
    expect(errorOf(inactive.body)).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { fields: [{ path: 'locality_id', rule: 'locality_inactive' }] },
    });
    await h.db.sql`UPDATE localities SET active = true WHERE id = ${locality!.id}`;
    const placed = await kit.project(pro.token, { title: 'Wardrobe', locality_id: locality!.id });
    expect(placed.locality).toMatchObject({ id: locality!.id });

    const nextYear = new Date().getUTCFullYear() + 2;
    expect(
      errorOf((await kit.create(pro.token, { title: 'Wardrobe', year: nextYear }).expect(400)).body)
        .details,
    ).toEqual({ fields: [{ path: 'year', rule: 'year_in_future' }] });
    await kit.create(pro.token, { title: 'ab' }).expect(400);
  });
});

describe('GET list and detail (T07)', () => {
  it('lists newest first with counts and owner cover links', async () => {
    const pro = await kit.professional('Kiran Shah');
    expect(
      PortfolioProjectList.parse(
        (await request(server()).get(BASE).set(bearer(pro.token)).expect(200)).body,
      ).data,
    ).toEqual([]);
    const older = await kit.project(pro.token, { title: 'Older project' });
    const newer = await kit.project(pro.token, { title: 'Newer project' });
    await kit.photo(pro.token, newer.id, 'approved');
    await kit.photo(pro.token, newer.id, 'pending');
    await kit.photo(pro.token, newer.id, 'flagged');
    const list = PortfolioProjectList.parse(
      (await request(server()).get(BASE).set(bearer(pro.token)).expect(200)).body,
    ).data;
    expect(list.map((p) => p.id)).toEqual([newer.id, older.id]);
    expect(list[0]).toMatchObject({
      image_count: 3,
      ready_image_count: 1,
      held_image_count: 1,
      checking_image_count: 1,
      status: 'draft',
      public: false,
    });
    const cover = await fetch(list[0]!.cover_image_url!);
    expect(cover.status).toBe(200);
    expect(list[1]!.cover_image_url).toBeNull();
  });

  it('answers 404 for another owner, a deleted project, a malformed id and no profile', async () => {
    const pro = await kit.professional('Mira Kapoor');
    const other = await kit.professional('Other Pro');
    const p = await kit.project(pro.token);
    await request(server()).get(`${BASE}/${p.id}`).set(bearer(other.token)).expect(404);
    await request(server()).get(`${BASE}/not-a-uuid`).set(bearer(pro.token)).expect(404);
    await request(server()).delete(`${BASE}/${p.id}`).set(bearer(pro.token)).expect(204);
    const gone = await request(server()).get(`${BASE}/${p.id}`).set(bearer(pro.token)).expect(404);
    const stranger = await request(server())
      .get(`${BASE}/${randomUUID()}`)
      .set(bearer(pro.token))
      .expect(404);
    expect(errorOf(gone.body).details).toEqual(errorOf(stranger.body).details);
    const noProfile = await kit.member('No Profile');
    await request(server()).get(BASE).set(bearer(noProfile.token)).expect(404);
  });
});

describe('PATCH fields, cover and rights (T09)', () => {
  it('changes each field, redacts text in the audit and keeps held projects editable', async () => {
    const pro = await kit.professional('Tara Sen');
    const p = await kit.project(pro.token);
    const [locality] = await h.db.sql<{ id: string }[]>`
      SELECT id FROM localities WHERE active ORDER BY sort_order LIMIT 1`;
    const saved = PortfolioProjectDetail.parse(
      (
        await kit
          .patch(pro.token, p.id, {
            title: 'Kitchen in Sector 56',
            description: 'Handleless shutters',
            room_type: 'kitchen',
            locality_id: locality!.id,
            year: 2024,
            ai_edited: true,
          })
          .expect(200)
      ).body,
    );
    expect(saved).toMatchObject({
      title: 'Kitchen in Sector 56',
      description: 'Handleless shutters',
      room_type: 'kitchen',
      locality: { id: locality!.id },
      year: 2024,
      ai_edited: true,
    });
    const cleared = await kit
      .patch(pro.token, p.id, { description: null, room_type: null, locality_id: null, year: null })
      .expect(200);
    expect(cleared.body).toMatchObject({
      description: null,
      room_type: null,
      locality: null,
      year: null,
    });
    const trail = JSON.stringify(await audits(p.id));
    expect(trail).toContain('portfolio.project_update');
    expect(trail).not.toContain('Sector 56');
    expect(trail).not.toContain('Handleless');

    await h.db.sql`UPDATE portfolio_projects SET status = 'held_for_review' WHERE id = ${p.id}`;
    await kit.patch(pro.token, p.id, { title: 'Still editable' }).expect(200);
    expect(
      errorOf((await kit.patch(pro.token, p.id, { status: 'draft' }).expect(409)).body).code,
    ).toBe('PROJECT_HELD');
    await kit.patch(pro.token, p.id, {}).expect(400);
  });

  it('accepts only a ready photo of this project as the cover', async () => {
    const pro = await kit.professional('Ira Bose');
    const p = await kit.project(pro.token);
    const other = await kit.project(pro.token, { title: 'Second project' });
    const pending = await kit.photo(pro.token, p.id, 'pending');
    const ready = await kit.photo(pro.token, p.id, 'approved');
    const elsewhere = await kit.photo(pro.token, other.id, 'approved');
    expect(
      errorOf((await kit.patch(pro.token, p.id, { cover_image_id: pending.id }).expect(400)).body)
        .details,
    ).toEqual({ fields: [{ path: 'cover_image_id', rule: 'cover_not_ready' }] });
    expect(
      errorOf((await kit.patch(pro.token, p.id, { cover_image_id: elsewhere.id }).expect(400)).body)
        .details,
    ).toEqual({ fields: [{ path: 'cover_image_id', rule: 'cover_not_in_project' }] });
    // The first photo was stored as the cover, but it is not ready: the effective cover is the ready one.
    expect((await kit.detail(pro.token, p.id)).cover_image_id).toBe(ready.id);
    const set = PortfolioProjectDetail.parse(
      (await kit.patch(pro.token, p.id, { cover_image_id: ready.id }).expect(200)).body,
    );
    expect(set.cover_image_id).toBe(ready.id);
    expect(set.images.find((i) => i.id === ready.id)?.is_cover).toBe(true);
  });

  it('withdraws rights from a published project only with a move to draft or hidden', async () => {
    const pro = await kit.professional('Neel Arora');
    const p = await kit.published(pro.token);
    expect(
      errorOf((await kit.patch(pro.token, p.id, { rights_confirmed: false }).expect(422)).body),
    ).toMatchObject({ code: 'CANNOT_PUBLISH', details: { reasons: ['RIGHTS_NOT_CONFIRMED'] } });
    const hidden = await kit
      .patch(pro.token, p.id, { rights_confirmed: false, status: 'hidden' })
      .expect(200);
    expect(hidden.body).toMatchObject({ status: 'hidden', rights_confirmed: false });
  });
});

describe('PATCH status (T10)', () => {
  it('returns every unmet reason at once and publishes when they are met', async () => {
    const pro = await kit.professional('Rhea Gill');
    const p = await kit.project(pro.token);
    expect(
      errorOf((await kit.patch(pro.token, p.id, { status: 'published' }).expect(422)).body),
    ).toMatchObject({
      code: 'CANNOT_PUBLISH',
      details: { reasons: ['NO_IMAGE', 'RIGHTS_NOT_CONFIRMED'] },
    });
    await kit.photo(pro.token, p.id, 'pending');
    expect(
      errorOf(
        (
          await kit
            .patch(pro.token, p.id, { status: 'published', rights_confirmed: true })
            .expect(422)
        ).body,
      ).details,
    ).toEqual({ reasons: ['IMAGES_NOT_READY'] });
    // A refused publish saves nothing, rights included.
    expect((await kit.detail(pro.token, p.id)).rights_confirmed).toBe(false);

    await kit.photo(pro.token, p.id, 'approved');
    const published = PortfolioProjectDetail.parse(
      (
        await kit
          .patch(pro.token, p.id, { status: 'published', rights_confirmed: true })
          .expect(200)
      ).body,
    );
    expect(published).toMatchObject({
      status: 'published',
      rights_confirmed: true,
      public: false,
      public_reason: 'not_verified',
      publishable: true,
      unmet_reasons: [],
    });
    expect(published.published_at).not.toBeNull();
    expect(published.first_published_at).toBe(published.published_at);
    // Unverified owner: the profile's recency stamp is not touched.
    const [stamp] = await h.db.sql<{ at: Date | null }[]>`
      SELECT last_portfolio_published_at AS at FROM professionals WHERE id = ${pro.proId}`;
    expect(stamp!.at).toBeNull();

    // A no-op status change writes nothing and emits nothing.
    await kit.patch(pro.token, p.id, { status: 'published' }).expect(200);
    await kit.patch(pro.token, p.id, { status: 'hidden' }).expect(200);
    const shown = await kit.patch(pro.token, p.id, { status: 'published' }).expect(200);
    expect(shown.body.published_at).toBe(published.published_at);
    await kit.patch(pro.token, p.id, { status: 'draft' }).expect(200);

    const pubEvents = await events('portfolio_published', p.id);
    expect(pubEvents.map((e) => e.props.is_first_published)).toEqual([true, false]);
    expect(pubEvents[0]!.props).toMatchObject({
      image_count: 2,
      days_since_created: 0,
      rights_confirmed: true,
    });
    expect((await events('portfolio_hidden', p.id)).map((e) => e.props.is_moderation)).toEqual([
      false,
    ]);
    expect(
      (await audits(p.id))
        .map((a) => a.action)
        .filter((a) => a !== 'portfolio.project_update' && a !== 'portfolio.project_create'),
    ).toEqual([
      'portfolio.project_publish',
      'portfolio.project_hide',
      'portfolio.project_publish',
      'portfolio.project_draft',
    ]);
  });

  it('refuses transitions SRS §13.2 does not list, removed projects and suspended publishing', async () => {
    const pro = await kit.professional('Dev Malhotra');
    const p = await kit.project(pro.token, { title: 'Draft project', rights_confirmed: true });
    await kit.photo(pro.token, p.id);
    expect(
      errorOf((await kit.patch(pro.token, p.id, { status: 'hidden' }).expect(409)).body),
    ).toMatchObject({ code: 'INVALID_STATE', details: { rule: 'transition_not_allowed' } });

    await h.db.sql`UPDATE portfolio_projects SET status = 'hidden', moderation_hidden_at = now()
      WHERE id = ${p.id}`;
    expect(
      errorOf((await kit.patch(pro.token, p.id, { status: 'published' }).expect(422)).body).details,
    ).toEqual({ reasons: ['MODERATION_HIDDEN'] });
    expect(
      errorOf((await kit.patch(pro.token, p.id, { status: 'draft' }).expect(409)).body).code,
    ).toBe('INVALID_STATE');
    const removed = await kit.detail(pro.token, p.id);
    expect(removed).toMatchObject({ moderation_hidden: true, public_reason: 'removed_by_tatva' });
    expect(removed.unmet_reasons).toEqual(['MODERATION_HIDDEN']);

    const q = await kit.project(pro.token, { title: 'Second project', rights_confirmed: true });
    await kit.photo(pro.token, q.id);
    await h.db
      .sql`UPDATE professionals SET publishing_suspended_at = now() WHERE id = ${pro.proId}`;
    expect(
      errorOf((await kit.patch(pro.token, q.id, { status: 'published' }).expect(403)).body).code,
    ).toBe('PUBLISHING_SUSPENDED');
  });

  it('a verified owner is public at once and the profile recency stamp moves', async () => {
    const pro = await kit.professional('Zoya Khan');
    await h.db.sql`UPDATE professionals SET verification_status = 'verified', verified_at = now()
      WHERE id = ${pro.proId}`;
    const p = await kit.published(pro.token, 1, 'Verified project');
    expect(p).toMatchObject({ public: true, public_reason: null });
    const [stamp] = await h.db.sql<{ at: Date | null }[]>`
      SELECT last_portfolio_published_at AS at FROM professionals WHERE id = ${pro.proId}`;
    expect(stamp!.at).not.toBeNull();
    const self = await kit.self(pro.token);
    expect(self.projects.map((x) => x.id)).toEqual([p.id]);
    expect(self.own_projects.map((x) => x.id)).toEqual([p.id]);
  });
});

describe('DELETE project and the deletion preview (T11)', () => {
  it('soft deletes once, leaves the list and counts published projects in the preview', async () => {
    const pro = await kit.professional('Arjun Mehta');
    const kept = await kit.published(pro.token, 1, 'Kept project');
    const p = await kit.published(pro.token, 1, 'Gone project');
    const draft = await kit.project(pro.token, { title: 'Draft only' });
    const preview = async () =>
      DeletionPreview.parse(
        (
          await request(server())
            .get('/api/v1/me/deletion-preview')
            .set(bearer(pro.token))
            .expect(200)
        ).body,
      ).published_projects;
    expect(await preview()).toBe(2);

    await request(server()).delete(`${BASE}/${p.id}`).set(bearer(pro.token)).expect(204);
    await request(server()).delete(`${BASE}/${p.id}`).set(bearer(pro.token)).expect(404);
    await kit.patch(pro.token, p.id, { title: 'Too late' }).expect(404);
    const list = PortfolioProjectList.parse(
      (await request(server()).get(BASE).set(bearer(pro.token)).expect(200)).body,
    ).data;
    expect(list.map((x) => x.id)).toEqual([draft.id, kept.id]);
    const [row] = await h.db
      .sql`SELECT status, deleted_at FROM portfolio_projects WHERE id = ${p.id}`;
    expect(row!.status).toBe('draft');
    expect(row!.deleted_at).not.toBeNull();
    expect((await events('portfolio_deleted', p.id))[0]!.props).toMatchObject({
      was_published: true,
    });
    expect((await audits(p.id)).at(-1)).toMatchObject({
      action: 'portfolio.project_delete',
      after: { was_published: true },
    });
    expect(await preview()).toBe(1);
  });
});

describe('GET /professionals/me portfolio fields (D-P6-09)', () => {
  it('fills own_projects and clears portfolio_images at three ready photos only', async () => {
    const pro = await kit.professional('Sara Iyer');
    const before = await kit.self(pro.token);
    expect(before.own_projects).toEqual([]);
    expect(before.profile_missing_items).toContain('portfolio_images');

    const p = await kit.project(pro.token, { title: 'Bedroom', rights_confirmed: true });
    await kit.photo(pro.token, p.id, 'approved');
    await kit.photo(pro.token, p.id, 'approved');
    await kit.photo(pro.token, p.id, 'pending');
    await kit.photo(pro.token, p.id, 'flagged');
    // Two ready: waiting for review and held do not count.
    let self = await kit.self(pro.token);
    expect(self.profile_missing_items).toContain('portfolio_images');
    expect(self.own_projects[0]).toMatchObject({ id: p.id, image_count: 4, ready_image_count: 2 });
    expect(self.projects).toEqual([]);

    const q = await kit.project(pro.token, { title: 'Study' });
    await kit.photo(pro.token, q.id, 'approved');
    self = await kit.self(pro.token);
    expect(self.profile_missing_items).not.toContain('portfolio_images');
    expect(self.profile_missing_items).toContain('verification_documents');

    // A deleted project's photos stop counting.
    await request(server()).delete(`${BASE}/${q.id}`).set(bearer(pro.token)).expect(204);
    expect((await kit.self(pro.token)).profile_missing_items).toContain('portfolio_images');
  });
});
