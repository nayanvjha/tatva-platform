import { randomUUID } from 'node:crypto';
import {
  BoardDetail,
  IdeaDetail,
  IdeaList,
  IdeasSearchResult,
  PortfolioProjectPublic,
  ProfessionalList,
  ProfessionalProfile,
} from '@tatva/contracts';
import { removeSampleContent, seedSampleContent } from '@tatva/db/sample-content';
import type { Storage } from '@tatva/storage';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { STORAGE } from '../src/infra/infra.module';
import { conversationKit } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * First-open release (D-FO-01 to D-FO-05): the staging sample seed against the real API. Every
 * public shape that shows a professional or their work carries `is_sample`, true for the samples
 * and false for a real professional; the sample photos are served by the public image route; and
 * nobody can request a sign-in code for a sample account.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
let storage: Storage;
const server = () => k.server();
const TEST = { appEnv: 'test', allowTestDatabase: true } as const;
let realSlug: string;

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 14 });
  k = conversationKit(h, '9878');
  storage = h.app.get<Storage>(STORAGE);
  await h.db.sql`
    UPDATE settings SET value = '{"enabled":true}'::jsonb
     WHERE key IN ('features.canvas', 'features.boards')`;
  await h.db
    .sql`UPDATE settings SET value = value || '{"thin_supply_min_per_room":0}' WHERE key = 'ideas.feed'`;
  const real = await k.verifiedPro('Meera Shah');
  await k.kit.published(real.token, 1, 'Real kitchen');
  const [row] = await h.db.sql<{ slug: string }[]>`
    SELECT slug FROM professionals WHERE NOT is_sample LIMIT 1`;
  realSlug = row!.slug;
  await seedSampleContent(h.db.sql, storage, TEST);
}, 180_000);
afterAll(async () => {
  await h?.close();
});

describe('is_sample on every public shape (contracts 0.33.0)', () => {
  it('cards: true for the samples, false for the real professional', async () => {
    const res = await request(server()).get('/api/v1/professionals?limit=50').expect(200);
    const list = ProfessionalList.parse(res.body);
    const samples = list.data.filter((c) => c.slug.startsWith('sample-'));
    expect(samples.length).toBe(15);
    expect(samples.every((c) => c.is_sample && c.cover !== null)).toBe(true);
    expect(list.data.find((c) => c.slug === realSlug)?.is_sample).toBe(false);
  });

  it('profile and project carry the label at the top level', async () => {
    const res = await request(server())
      .get('/api/v1/professionals/sample-kavya-malhotra')
      .expect(200);
    const profile = ProfessionalProfile.parse(res.body);
    expect(profile.is_sample).toBe(true);
    expect(profile.projects.length).toBe(3);
    // No verification case or documents are invented, so no check is claimed.
    expect(profile.verification.checks).toEqual([]);

    const p = await request(server())
      .get(`/api/v1/portfolio-projects/${profile.projects[0]!.id}`)
      .expect(200);
    const project = PortfolioProjectPublic.parse(p.body);
    expect(project.is_sample).toBe(true);
    expect(project.images.length).toBeGreaterThanOrEqual(3);

    const real = await request(server()).get(`/api/v1/professionals/${realSlug}`).expect(200);
    expect(ProfessionalProfile.parse(real.body).is_sample).toBe(false);
  });

  it('Ideas feed and detail carry it, and the photos are served by the public image route', async () => {
    const res = await request(server()).get('/api/v1/ideas').expect(200);
    const feed = IdeaList.parse(res.body);
    expect(feed.data.length).toBeGreaterThan(0);
    expect(
      feed.data.filter((i) => i.professional.slug.startsWith('sample-')).every((i) => i.is_sample),
    ).toBe(true);

    const first = feed.data.find((i) => i.is_sample)!;
    const d = await request(server()).get(`/api/v1/ideas/${first.id}`).expect(200);
    expect(IdeaDetail.parse(d.body).is_sample).toBe(true);

    for (const url of [first.image.display, first.image.w400!]) {
      const path = new URL(url).pathname;
      const img = await request(server()).get(path).expect(200);
      expect(img.headers['cache-control']).toContain('immutable');
      expect(img.body.length).toBeGreaterThan(1000);
    }
  });

  it('search finds sample work by area', async () => {
    const res = await request(server())
      .post('/api/v1/ideas/search')
      .send({ q: 'kitchen sector 56' })
      .expect(200);
    const found = IdeasSearchResult.parse(res.body);
    expect(found.data.length).toBeGreaterThan(0);
    expect(found.data.every((i) => i.is_sample)).toBe(true);
  });

  it('a board item saving a sample idea carries is_sample', async () => {
    const homeowner = await k.homeowner('Asha Rao');
    const [idea] = await h.db.sql<
      { idea_id: string }[]
    >`SELECT idea_id FROM ideas WHERE is_sample LIMIT 1`;
    const board = await request(server())
      .post('/api/v1/boards')
      .set(bearer(homeowner.token))
      .set('Idempotency-Key', randomUUID())
      .send({ name: 'Living room' })
      .expect(201);
    await request(server())
      .post(`/api/v1/boards/${board.body.id}/items`)
      .set(bearer(homeowner.token))
      .set('Idempotency-Key', randomUUID())
      .send({ kind: 'idea', portfolio_image_id: idea!.idea_id })
      .expect(201);
    await request(server())
      .post(`/api/v1/boards/${board.body.id}/items`)
      .set(bearer(homeowner.token))
      .set('Idempotency-Key', randomUUID())
      .send({ kind: 'note', note_text: 'Warm lights' })
      .expect(201);
    const detail = BoardDetail.parse(
      (
        await request(server())
          .get(`/api/v1/boards/${board.body.id}`)
          .set(bearer(homeowner.token))
          .expect(200)
      ).body,
    );
    const byKind = Object.fromEntries(detail.items.map((i) => [i.kind, i.is_sample]));
    expect(byKind).toEqual({ idea: true, note: false });
  });
});

describe('sample accounts cannot sign in (D-FO-02)', () => {
  it('refuses a sign-in code for a sample phone before any challenge exists', async () => {
    const [u] = await h.db.sql<{ phone: string }[]>`
      SELECT u.phone FROM users u JOIN professionals pr ON pr.user_id = u.id WHERE pr.is_sample LIMIT 1`;
    const count = async () =>
      (await h.db.sql<{ n: number }[]>`SELECT count(*)::int AS n FROM otp_challenges`)[0]!.n;
    const before = await count();
    await h.valkey.flushdb();
    for (const phone of [u!.phone, u!.phone.slice(3)]) {
      const res = await request(server()).post('/api/v1/auth/otp/request').send({ phone });
      expect(res.status).toBe(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    }
    expect(await count()).toBe(before);
  });
});

describe('remove', () => {
  it('takes the samples out of every public read and leaves the real professional', async () => {
    await removeSampleContent(h.db.sql, storage, TEST);
    const res = await request(server()).get('/api/v1/professionals?limit=50').expect(200);
    const list = ProfessionalList.parse(res.body);
    expect(list.data.some((c) => c.is_sample)).toBe(false);
    expect(list.data.some((c) => c.slug === realSlug)).toBe(true);
    await request(server()).get('/api/v1/professionals/sample-kavya-malhotra').expect(404);
  });
});
