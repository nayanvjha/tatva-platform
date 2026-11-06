import { StudioSearchResult } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * Studio search (Track C Part 2, TC2.3; D-TC-13, ST-03) against the real database: the search text
 * builder, trigram matching on designs, chips folded as MB-5 does, eligibility, the cursor, the
 * timeout, the switch, guest limits and counts-only analytics.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
const SEARCH = '/api/v1/studio/search';

const flag = (key: string, enabled: boolean) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = ${key}`;
const server = () => k.server();
const search = (body: object, token?: string) => {
  const r = request(server()).post(SEARCH);
  return (token ? r.set(bearer(token)) : r).send(body);
};
const ids = (body: unknown) => StudioSearchResult.parse(body).data.map((d) => d.id);

async function design(
  imageId: string,
  title: string,
  summary: string,
  category: string,
  status: 'published' | 'hidden' | 'draft' = 'published',
  minutesAgo = 0,
): Promise<string> {
  const [d] = await h.db.sql<{ id: string }[]>`
    INSERT INTO studio_designs (source_kind, portfolio_image_id, category_id, title, summary, status,
                                published_at)
    VALUES ('idea', ${imageId}, (SELECT id FROM studio_categories WHERE slug = ${category}), ${title},
            ${summary}, ${status}::studio_design_status,
            ${status === 'draft' ? null : new Date(Date.now() - minutesAgo * 60_000).toISOString()})
    RETURNING id`;
  // Curation writes rebuild the search text with the one builder (0028, D-TC-13).
  await h.db
    .sql`UPDATE studio_designs SET search_text = studio_search_text(id) WHERE id = ${d!.id}`;
  return d!.id;
}

async function work(name: string, n: number, title: string) {
  const pro = await k.verifiedPro(name);
  const project = await k.kit.published(pro.token, n, title);
  return { pro, project, images: project.images.map((i) => i.id) };
}

const d: Record<string, string> = {};
let meera: Awaited<ReturnType<typeof work>>;

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 11 });
  k = conversationKit(h, '9888');
  await flag('features.studio', true);
  meera = await work('Meera Search', 6, 'Courtyard home');
  await h.db.sql`UPDATE portfolio_images SET room_type = 'pooja' WHERE id = ${meera.images[1]!}`;
  await h.db.sql`UPDATE portfolio_images SET room_type = 'kitchen' WHERE id = ${meera.images[2]!}`;
  d.terracotta = await design(
    meera.images[0]!,
    'Warm living room',
    'Terracotta floor and a low teak console.',
    'living-rooms',
    'published',
    1,
  );
  d.pooja = await design(
    meera.images[1]!,
    'Teak pooja niche',
    'Brass bells and a carved teak frame.',
    'pooja-corners',
    'published',
    2,
  );
  d.kitchen = await design(
    meera.images[2]!,
    'Olive modular kitchen',
    'Olive shutters with a teak breakfast ledge.',
    'modular-kitchens',
    'published',
    3,
  );
  d.hidden = await design(
    meera.images[3]!,
    'Hidden teak study',
    'Teak shelves.',
    'study-and-work',
    'hidden',
  );
  d.draft = await design(meera.images[4]!, 'Draft teak bedroom', 'Teak bed.', 'bedrooms', 'draft');
  d.excluded = await design(
    meera.images[5]!,
    'Excluded teak dining',
    'Teak table.',
    'dining',
    'published',
    4,
  );
  await h.db
    .sql`UPDATE portfolio_images SET ideas_excluded_at = now() WHERE id = ${meera.images[5]!}`;
});

afterAll(async () => {
  await h?.close();
});

describe('Studio search (TC2.3)', () => {
  it('1. builds the search text from title, summary, category and the project text', async () => {
    const [row] = await h.db.sql<{ search_text: string }[]>`
      SELECT search_text FROM studio_designs WHERE id = ${d.terracotta!}`;
    expect(row!.search_text).toContain('warm living room');
    expect(row!.search_text).toContain('terracotta floor');
    expect(row!.search_text).toContain('living rooms');
    expect(row!.search_text).toContain('courtyard home');
    expect(row!.search_text).toBe(row!.search_text.toLowerCase());
  });

  it('2. finds a design by a word from its caption, and by a misspelling of it', async () => {
    expect(ids((await search({ q: 'terracotta' }).expect(200)).body)).toEqual([d.terracotta]);
    expect(ids((await search({ q: 'terracota' }).expect(200)).body)).toEqual([d.terracotta]);
  });

  it('3. finds designs by a project word and a category word', async () => {
    const byProject = ids((await search({ q: 'courtyard' }).expect(200)).body);
    expect(byProject.sort()).toEqual([d.terracotta, d.pooja, d.kitchen].sort());
    // "corners" is in no search dictionary: it matches the Pooja corners category name.
    expect(ids((await search({ q: 'corners' }).expect(200)).body)).toEqual([d.pooja]);
  });

  it('4. folds a room word into a chip and filters by it, as Ideas search does', async () => {
    const res = StudioSearchResult.parse((await search({ q: 'pooja teak' }).expect(200)).body);
    expect(res.meta.interpreted.map((c) => [c.kind, c.slug])).toContainEqual(['room', 'pooja']);
    // "teak" is a material tag: a chip whose name joins the text, so nothing is left over.
    expect(res.meta.interpreted.map((c) => c.kind)).toContain('material');
    expect(res.meta.residual).toBe('');
    expect(res.data.map((x) => x.id)).toEqual([d.pooja]);
    const filtered = await search({ q: 'teak', filters: { category: 'modular-kitchens' } }).expect(
      200,
    );
    expect(ids(filtered.body)).toEqual([d.kitchen]);
    const unknown = await search({ q: 'teak', filters: { category: 'no-such' } }).expect(400);
    expect(errorOf(unknown.body).code).toBe('VALIDATION_FAILED');
  });

  it('5. returns only published designs whose photo is eligible', async () => {
    const found = ids((await search({ q: 'teak', limit: 50 }).expect(200)).body);
    expect(found.sort()).toEqual([d.terracotta, d.pooja, d.kitchen].sort());
    for (const gone of [d.hidden, d.draft, d.excluded]) expect(found).not.toContain(gone);
  });

  it('6. pages with a cursor bound to the text and filters', async () => {
    const seen: string[] = [];
    let cursor: string | null = null;
    for (let i = 0; i < 5; i += 1) {
      const body: Record<string, unknown> = { q: 'teak', limit: 1 };
      if (cursor) body.cursor = cursor;
      const page = StudioSearchResult.parse((await search(body).expect(200)).body);
      seen.push(...page.data.map((x) => x.id));
      cursor = page.next_cursor;
      if (!cursor) break;
    }
    expect(seen).toHaveLength(3);
    expect(new Set(seen).size).toBe(3);
    const first = StudioSearchResult.parse(
      (await search({ q: 'teak', limit: 1 }).expect(200)).body,
    );
    const other = await search({ q: 'olive', limit: 1, cursor: first.next_cursor }).expect(400);
    expect(errorOf(other.body).code).toBe('INVALID_CURSOR');
  });

  it('7. keeps the text out of URLs and analytics; one results row on the first page only', async () => {
    expect((await request(server()).get(`${SEARCH}?q=teak`)).status).not.toBe(200);
    const before = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM analytics_events WHERE name = 'studio_search_results'`;
    const first = StudioSearchResult.parse(
      (await search({ q: 'teak', limit: 1 }).expect(200)).body,
    );
    await search({ q: 'teak', limit: 1, cursor: first.next_cursor }).expect(200);
    const rows = await h.db.sql<{ props: Record<string, unknown> }[]>`
      SELECT props FROM analytics_events WHERE name = 'studio_search_results'
       ORDER BY occurred_at DESC`;
    expect(rows.length - before[0]!.n).toBe(1);
    expect(rows[0]!.props).toEqual({ result_count: 3, chip_count: 1 });
    expect(JSON.stringify(rows.map((r) => r.props))).not.toMatch(/teak/);
  });

  it('7b. writes the chip keys of a first page once, never the text (TC4.1, D-TC-66)', async () => {
    const chipRows = () =>
      h.db.sql<{ props: Record<string, unknown>; user_id: string | null }[]>`
        SELECT props, user_id FROM analytics_events
         WHERE name = 'search_chips_used' AND props ->> 'surface' = 'studio' ORDER BY id`;
    const before = (await chipRows()).length;
    const first = StudioSearchResult.parse(
      (await search({ q: 'teak in the pooja room', limit: 1 }).expect(200)).body,
    );
    const again = StudioSearchResult.parse(
      (await search({ q: 'teak', limit: 1 }).expect(200)).body,
    );
    await search({ q: 'teak', limit: 1, cursor: again.next_cursor }).expect(200);
    await search({ q: 'courtyard' }).expect(200);
    expect(first.meta.interpreted.map((c) => `${c.kind}:${c.slug}`)).toEqual([
      'material:teak',
      'room:pooja',
    ]);
    const rows = (await chipRows()).slice(before);
    expect(rows).toEqual([
      { props: { surface: 'studio', chip_keys: ['material:teak', 'room:pooja'] }, user_id: null },
      { props: { surface: 'studio', chip_keys: ['material:teak'] }, user_id: null },
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/courtyard/);
  });

  it('8. refuses phone numbers, too short and too long text', async () => {
    expect(errorOf((await search({ q: 'call 9876543210' }).expect(400)).body).code).toBe(
      'VALIDATION_FAILED',
    );
    expect((await search({ q: 'a' })).status).toBe(400);
    expect((await search({ q: 'x'.repeat(150) })).status).toBe(400);
  });

  it('9. hides the work of a blocked member, both ways', async () => {
    const viewer = await k.homeowner('Search Blocker', 'homeowner');
    await h.db.sql`INSERT INTO blocks (blocker_user_id, blocked_user_id)
                   VALUES (${meera.pro.userId}, ${viewer.userId})`;
    expect(ids((await search({ q: 'teak' }, viewer.token).expect(200)).body)).toEqual([]);
  });

  it('10. answers 503 with Retry-After when the search runs past its timeout', async () => {
    await h.db.sql`UPDATE settings SET value = value || '{"statement_timeout_ms":200}'::jsonb
                   WHERE key = 'ideas.search'`;
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let locked!: () => void;
    const isLocked = new Promise<void>((r) => (locked = r));
    const lock = h.db.sql.begin(async (tx) => {
      await tx`LOCK TABLE studio_designs IN ACCESS EXCLUSIVE MODE`;
      locked();
      await held;
    });
    try {
      await isLocked;
      const res = await search({ q: 'teak' });
      expect(res.status).toBe(503);
      expect(errorOf(res.body).code).toBe('SERVICE_UNAVAILABLE');
      expect(res.headers['retry-after']).toBe('5');
    } finally {
      release();
      await lock;
      await h.db.sql`UPDATE settings SET value = value || '{"statement_timeout_ms":2000}'::jsonb
                     WHERE key = 'ideas.search'`;
    }
  });

  it('11. limits guests per IP', async () => {
    await h.db.sql`UPDATE settings SET value = value || '{"ideas_search_guest_per_min":2}'::jsonb
                   WHERE key = 'limits.rate'`;
    await h.valkey.flushdb();
    try {
      await search({ q: 'teak' }).expect(200);
      await search({ q: 'teak' }).expect(200);
      const third = await search({ q: 'teak' });
      expect(third.status).toBe(429);
      expect(errorOf(third.body).code).toBe('RATE_LIMITED');
    } finally {
      await h.db.sql`UPDATE settings SET value = value || '{"ideas_search_guest_per_min":60}'::jsonb
                     WHERE key = 'limits.rate'`;
      await h.valkey.flushdb();
    }
  });

  it('12. answers 404 while features.studio is off', async () => {
    await flag('features.studio', false);
    try {
      expect((await search({ q: 'teak' })).status).toBe(404);
    } finally {
      await flag('features.studio', true);
    }
  });
});
