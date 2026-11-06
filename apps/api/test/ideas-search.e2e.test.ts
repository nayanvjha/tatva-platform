import { IdeaList, IdeasSearchResult, RelatedIdeas } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * MB-5 search and related ideas (prompt 06 section 12) against the real database and Valkey.
 * Cases 1 to 12 are search (`POST /ideas/search` and its cursor through `GET /ideas`), cases 13 to
 * 22 the related rail. Both run in one file so the projects are built once.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
const IDEAS = '/api/v1/ideas';
const SEARCH = `${IDEAS}/search`;

const server = () => k.server();
const flag = (enabled: boolean) =>
  h.db
    .sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = 'features.canvas'`;
const search = (body: object, token?: string) => {
  const r = request(server()).post(SEARCH).send(body);
  return token ? r.set(bearer(token)) : r;
};
const related = (id: string) => request(server()).get(`${IDEAS}/${id}/related`);

async function catId(slug: string) {
  const [c] = await h.db.sql<{ id: string }[]>`SELECT id FROM categories WHERE slug = ${slug}`;
  return c!.id;
}
async function locId(slug: string) {
  const [l] = await h.db.sql<{ id: string }[]>`SELECT id FROM localities WHERE slug = ${slug}`;
  return l!.id;
}

interface Made {
  token: string;
  userId: string;
  projectId: string;
  images: string[];
}

/**
 * A verified professional's published project, placed by SQL, then re-saved through the API so
 * `search_text` is recomputed (styles through `style_ids`).
 */
async function made(
  name: string,
  opts: {
    title: string;
    room?: string | null;
    category?: string;
    locality?: string | null;
    styles?: string[];
    photos?: number;
    publishedAt?: string;
    token?: string;
  },
): Promise<Made> {
  const pro = opts.token ? null : await k.verifiedPro(name);
  const token = opts.token ?? pro!.token;
  const project = await k.kit.published(token, opts.photos ?? 1, opts.title);
  await h.db.sql`UPDATE portfolio_projects
                    SET room_type = ${opts.room ?? null},
                        category_id = ${await catId(opts.category ?? 'carpenters')},
                        locality_id = ${opts.locality ? await locId(opts.locality) : null},
                        published_at = ${opts.publishedAt ?? new Date().toISOString()}::timestamptz
                  WHERE id = ${project.id}`;
  const styleIds = [];
  for (const slug of opts.styles ?? []) {
    const [s] = await h.db.sql<{ id: string }[]>`SELECT id FROM styles WHERE slug = ${slug}`;
    styleIds.push(s!.id);
  }
  await k.kit.patch(token, project.id, { style_ids: styleIds }).expect(200);
  const [u] = await h.db.sql<{ user_id: string }[]>`
    SELECT pr.user_id FROM portfolio_projects pp JOIN professionals pr ON pr.id = pp.professional_id
     WHERE pp.id = ${project.id}`;
  return {
    token,
    userId: u!.user_id,
    projectId: project.id,
    images: project.images.map((i) => i.id),
  };
}

async function searchAll(body: object): Promise<IdeasSearchResult['data']> {
  const out: IdeasSearchResult['data'] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 20; i += 1) {
    const res = await search(cursor ? { ...body, cursor } : body).expect(200);
    const page = IdeasSearchResult.parse(res.body);
    out.push(...page.data);
    cursor = page.next_cursor;
    if (!cursor) break;
  }
  return out;
}

let seed: Made;
let living: Made;
let phone: Made;
const tier = {} as Record<
  'room' | 'style' | 'trade' | 'area' | 'none' | 'multiPhoto' | 'multiProject',
  Made
>;
const hidden: Record<string, string> = {};

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 12 });
  k = conversationKit(h, '9878');
  await flag(true);
  await h.db
    .sql`UPDATE settings SET value = value || '{"thin_supply_min_per_room":0}' WHERE key = 'ideas.feed'`;
  await h.db.sql`UPDATE styles SET status = 'active' WHERE slug IN ('japandi', 'minimal')`;

  seed = await made('Seed Pro', {
    title: 'Japandi bedroom retreat',
    room: 'bedroom',
    locality: 'dlf-phase-3',
    styles: ['japandi'],
    photos: 2,
  });
  living = await made('Living Pro', {
    title: 'Calm family lounge',
    room: 'living',
    styles: ['japandi'],
    category: 'interior-designers',
  });
  // Related tiers for the seed (bedroom, japandi, carpenters, DLF Phase 3).
  tier.room = await made('Room Pro', {
    title: 'Guest suite',
    room: 'bedroom',
    category: 'painters',
  });
  tier.style = await made('Style Pro', {
    title: 'Open plan cook space',
    room: 'kitchen',
    styles: ['japandi'],
    category: 'painters',
  });
  tier.trade = await made('Trade Pro', { title: 'Oak dining set', room: 'dining' });
  tier.area = await made('Area Pro', {
    title: 'Reading corner',
    room: 'study',
    category: 'painters',
    locality: 'dlf-phase-3',
  });
  tier.none = await made('None Pro', {
    title: 'Laundry nook',
    room: 'utility',
    category: 'plumbers',
  });
  // Caps: one project with three bedroom photos; one professional with three bedroom projects.
  tier.multiPhoto = await made('Multi Photo Pro', {
    title: 'Bedroom in three views',
    room: 'bedroom',
    category: 'painters',
    photos: 3,
  });
  tier.multiProject = await made('Multi Project Pro', {
    title: 'Bedroom one',
    room: 'bedroom',
    category: 'painters',
  });
  for (const t of ['Bedroom two', 'Bedroom three']) {
    await made('', {
      title: t,
      room: 'bedroom',
      category: 'painters',
      token: tier.multiProject.token,
    });
  }
  for (const n of ['Asha', 'Bina', 'Chitra']) {
    await made(`Extra Pro ${n}`, {
      title: `Extra bedroom ${n}`,
      room: 'bedroom',
      category: 'painters',
    });
  }
  // Phone number in a caption (case 11).
  phone = await made('Phone Pro', {
    title: 'Terrace garden',
    room: 'balcony',
    category: 'painters',
  });
  await request(server())
    .patch(
      `/api/v1/professionals/me/portfolio-projects/${phone.projectId}/images/${phone.images[0]}`,
    )
    .set(bearer(phone.token))
    .send({ caption: 'Call 9812345678 for a site visit' })
    .expect(200);

  // Ineligible look-alikes that would be tier 0 and match "retreat" if they were eligible.
  const unverified = await k.kit.professional('Unverified Retreat Pro');
  const up = await k.kit.project(unverified.token, {
    title: 'Japandi bedroom retreat two',
    rights_confirmed: true,
  });
  await k.kit.photo(unverified.token, up.id);
  await h.db
    .sql`UPDATE portfolio_projects SET status = 'published', published_at = now(), room_type = 'bedroom'
                 WHERE id = ${up.id}`;
  hidden.unverified = (await k.kit.detail(unverified.token, up.id)).images[0]!.id;
  const held = await made('Held Retreat Pro', {
    title: 'Japandi bedroom retreat three',
    room: 'bedroom',
  });
  await h.db
    .sql`UPDATE portfolio_projects SET status = 'held_for_review' WHERE id = ${held.projectId}`;
  hidden.held = held.images[0]!;
  const ai = await made('AI Retreat Pro', {
    title: 'Japandi bedroom retreat four',
    room: 'bedroom',
  });
  await h.db.sql`UPDATE portfolio_projects SET ai_edited = true WHERE id = ${ai.projectId}`;
  hidden.ai = ai.images[0]!;
  const out = await made('Opted Retreat Pro', {
    title: 'Japandi bedroom retreat five',
    room: 'bedroom',
  });
  await k.kit.patch(out.token, out.projectId, { show_in_ideas: false }).expect(200);
  hidden.optedOut = out.images[0]!;
});

afterAll(async () => {
  await h?.close();
});

describe('ideas search (MB-5)', () => {
  it('1. a chip-only query filters in the published order with nothing left over', async () => {
    const res = IdeasSearchResult.parse(
      (await search({ q: 'living room japandi' }).expect(200)).body,
    );
    expect(res.meta.interpreted.map((c) => [c.kind, c.slug])).toEqual([
      ['room', 'living'],
      ['style', 'japandi'],
    ]);
    expect(res.meta.residual).toBe('');
    expect(res.data.map((i) => i.id)).toEqual(living.images);
    const feed = IdeaList.parse(
      (await request(server()).get(`${IDEAS}?room=living&style=japandi`).expect(200)).body,
    );
    expect(res.data.map((i) => i.id)).toEqual(feed.data.map((i) => i.id));
  });

  it('2. matches a misspelt title word through trigrams', async () => {
    const ids = (await searchAll({ q: 'retreet' })).map((i) => i.project_id);
    expect(ids).toContain(seed.projectId);
  });

  it('3. applies chips as filters and the rest as text', async () => {
    const res = IdeasSearchResult.parse((await search({ q: 'bedroom retreat' }).expect(200)).body);
    expect(res.meta.interpreted.map((c) => c.slug)).toEqual(['bedroom']);
    expect(res.meta.residual).toBe('retreat');
    expect(new Set(res.data.map((i) => i.project_id))).toEqual(new Set([seed.projectId]));
    expect(res.data.every((i) => i.room_type === 'bedroom')).toBe(true);
  });

  it('4. maps "mandir" to the pooja room chip', async () => {
    const res = IdeasSearchResult.parse((await search({ q: 'mandir' }).expect(200)).body);
    expect(res.meta.interpreted).toEqual([
      { kind: 'room', slug: 'pooja', label: 'Pooja room', source: 'synonym' },
    ]);
  });

  it('5 and 6. refuses phone numbers, too short and too long text', async () => {
    for (const [body, rule] of [
      [{ q: 'call 9876543210' }, 'digits_not_allowed'],
      [{ q: 'a' }, 'too_small'],
      [{ q: 'x'.repeat(101) }, 'too_big'],
    ] as const) {
      const res = await search(body).expect(400);
      expect(JSON.stringify(errorOf(res.body).details)).toContain(rule);
      expect(JSON.stringify(res.body)).not.toContain('9876543210');
    }
  });

  it('7. reports the count, not truncated', async () => {
    const res = IdeasSearchResult.parse((await search({ q: 'bedroom' }).expect(200)).body);
    expect(res.meta.result_count).toBeGreaterThan(5);
    expect(res.meta.truncated).toBe(false);
  });

  it('8. a search cursor continues through GET /ideas and the body; another query cannot use it', async () => {
    const first = IdeasSearchResult.parse(
      (await search({ q: 'bedroom', limit: 2 }).expect(200)).body,
    );
    expect(first.next_cursor).toBeTruthy();
    const viaGet = IdeaList.parse(
      (
        await request(server())
          .get(`${IDEAS}?limit=2&cursor=${encodeURIComponent(first.next_cursor!)}`)
          .expect(200)
      ).body,
    );
    const viaBody = IdeasSearchResult.parse(
      (await search({ q: 'bedroom', limit: 2, cursor: first.next_cursor }).expect(200)).body,
    );
    expect(viaGet.data.map((i) => i.id)).toEqual(viaBody.data.map((i) => i.id));
    expect(viaGet.data.every((i) => i.room_type === 'bedroom')).toBe(true);
    const other = await search({ q: 'kitchen', cursor: first.next_cursor }).expect(400);
    expect(errorOf(other.body).code).toBe('INVALID_CURSOR');
    const mixed = await request(server()).get(
      `${IDEAS}?room=kitchen&cursor=${encodeURIComponent(first.next_cursor!)}`,
    );
    expect(mixed.status).toBe(400);
  });

  it('9. limits guests per IP', async () => {
    await h.valkey.flushdb();
    await h.db
      .sql`UPDATE settings SET value = value || '{"ideas_search_guest_per_min":2}' WHERE key = 'limits.rate'`;
    try {
      await search({ q: 'bedroom' }).expect(200);
      await search({ q: 'bedroom' }).expect(200);
      expect(errorOf((await search({ q: 'bedroom' }).expect(429)).body).code).toBe('RATE_LIMITED');
      await search({ q: 'bedroom' }, seed.token).expect(200);
    } finally {
      await h.db
        .sql`UPDATE settings SET value = value || '{"ideas_search_guest_per_min":60}' WHERE key = 'limits.rate'`;
      await h.valkey.flushdb();
    }
  });

  it('10. answers 404 while features.canvas is off', async () => {
    await flag(false);
    try {
      expect((await search({ q: 'bedroom' })).status).toBe(404);
      expect((await related(seed.images[0]!)).status).toBe(404);
    } finally {
      await flag(true);
    }
  });

  it('11. never matches a phone number from a caption', async () => {
    await search({ q: '9812345678' }).expect(400);
    const tail = await searchAll({ q: '5678' });
    expect(tail.map((i) => i.project_id)).not.toContain(phone.projectId);
    const [row] = await h.db.sql<{ search_text: string }[]>`
      SELECT search_text FROM portfolio_projects WHERE id = ${phone.projectId}`;
    expect(row!.search_text).not.toMatch(/9812|5678/);
  });

  it('12. eligibility sweep: no ineligible photo in any search result', async () => {
    for (const q of ['retreat', 'japandi bedroom', 'bedroom retreat']) {
      const ids = new Set((await searchAll({ q })).map((i) => i.id));
      for (const [name, id] of Object.entries(hidden)) {
        expect({ q, name, shown: ids.has(id) }).toEqual({ q, name, shown: false });
      }
    }
  });
});

describe('related ideas (MB-5)', () => {
  let rel: RelatedIdeas;
  beforeAll(async () => {
    rel = RelatedIdeas.parse((await related(seed.images[0]!).expect(200)).body);
  });

  it('13 to 16. orders same room, then shared style, then trade, then area', async () => {
    const order = rel.data.map((i) => i.project_id);
    const pos = (m: Made) => order.indexOf(m.projectId);
    expect(pos(tier.room)).toBeGreaterThanOrEqual(0);
    // The page fills with tier 0 first: take the cap and multi-photo projects out for a moment so
    // one project of each tier remains, then check the tier order.
    const noise = await h.db.sql<{ id: string }[]>`
      SELECT id FROM portfolio_projects
       WHERE title LIKE 'Extra bedroom%' OR title LIKE 'Bedroom %' OR id = ${living.projectId}`;
    const noiseIds = noise.map((r) => r.id);
    await h.db.sql`UPDATE portfolio_projects SET show_in_ideas = false WHERE id = ANY(${noiseIds})`;
    try {
      const wide = RelatedIdeas.parse((await related(seed.images[0]!).expect(200)).body);
      expect(wide.tiers_used).toEqual([0, 1, 2, 3]);
      const o = wide.data.map((i) => i.project_id);
      const p = (m: Made) => o.indexOf(m.projectId);
      expect(p(tier.style)).toBeGreaterThan(p(tier.room));
      expect(p(tier.trade)).toBeGreaterThan(p(tier.style));
      expect(p(tier.area)).toBeGreaterThan(p(tier.trade));
      expect(o).not.toContain(tier.none.projectId);
    } finally {
      await h.db
        .sql`UPDATE portfolio_projects SET show_in_ideas = true WHERE id = ANY(${noiseIds})`;
    }
  });

  it('17. never returns the seed project', () => {
    expect(rel.data.map((i) => i.project_id)).not.toContain(seed.projectId);
  });

  it('18. keeps at most one photo per project and two per professional', async () => {
    const perProject = new Map<string, number>();
    const perPro = new Map<string, number>();
    for (const i of rel.data) {
      perProject.set(i.project_id, (perProject.get(i.project_id) ?? 0) + 1);
      perPro.set(i.professional.id, (perPro.get(i.professional.id) ?? 0) + 1);
    }
    expect(Math.max(...perProject.values())).toBe(1);
    expect(Math.max(...perPro.values())).toBeLessThanOrEqual(2);
    const [pro] = await h.db.sql<{ id: string }[]>`
      SELECT professional_id AS id FROM portfolio_projects WHERE id = ${tier.multiProject.projectId}`;
    expect(rel.data.filter((i) => i.professional.id === pro!.id)).toHaveLength(2);
    expect(
      rel.data.filter((i) => i.project_id === tier.multiPhoto.projectId).length,
    ).toBeLessThanOrEqual(1);
  });

  it('19. answers at most eight', () => {
    expect(rel.data).toHaveLength(8);
  });

  it('20. answers 404 for an ineligible or unknown seed', async () => {
    for (const id of [...Object.values(hidden), '2f9c1b7e-0a4b-4c8e-9d2f-6b3a5c7e9f10']) {
      const res = await related(id);
      expect(res.status).toBe(404);
      expect(errorOf(res.body).code).toBe('IDEA_NOT_FOUND');
    }
  });

  it('21. the kill switch returns an empty list, not an error', async () => {
    await h.db
      .sql`UPDATE settings SET value = value || '{"enabled":false}' WHERE key = 'ideas.related'`;
    try {
      const off = RelatedIdeas.parse((await related(seed.images[0]!).expect(200)).body);
      expect(off).toEqual({ data: [], seed_id: seed.images[0], tiers_used: [] });
    } finally {
      await h.db
        .sql`UPDATE settings SET value = value || '{"enabled":true}' WHERE key = 'ideas.related'`;
    }
  });

  it('22. eligibility sweep: no ineligible photo in related', async () => {
    await h.db
      .sql`UPDATE settings SET value = value || '{"page":8,"per_professional":8,"per_project":8}' WHERE key = 'ideas.related'`;
    try {
      const all = RelatedIdeas.parse((await related(seed.images[0]!).expect(200)).body);
      const ids = new Set(all.data.map((i) => i.id));
      for (const [name, id] of Object.entries(hidden)) {
        expect({ name, shown: ids.has(id) }).toEqual({ name, shown: false });
      }
    } finally {
      await h.db
        .sql`UPDATE settings SET value = value || '{"page":8,"per_professional":2,"per_project":1}' WHERE key = 'ideas.related'`;
    }
  });
});

describe('search_chips_used (TC4.1, D-TC-66)', () => {
  const chipRows = () =>
    h.db.sql<
      {
        props: Record<string, unknown>;
        user_id: string | null;
        actor_type: string;
        forward_state: string;
      }[]
    >`SELECT props, user_id, actor_type::text, forward_state::text FROM analytics_events
       WHERE name = 'search_chips_used' AND props ->> 'surface' = 'ideas' ORDER BY id`;

  it('23. a first page writes its chip keys once, never the text; a guest row stores no user id', async () => {
    const before = (await chipRows()).length;
    const first = IdeasSearchResult.parse(
      (await search({ q: 'bedroom', limit: 2 }).expect(200)).body,
    );
    expect(first.next_cursor).toBeTruthy();
    await search({ q: 'bedroom', limit: 2, cursor: first.next_cursor }).expect(200);
    const rows = (await chipRows()).slice(before);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toEqual({
      props: { surface: 'ideas', chip_keys: ['room:bedroom'] },
      user_id: null,
      actor_type: 'guest',
      forward_state: 'never',
    });
    expect(Object.keys(rows[0]!.props)).toEqual(['surface', 'chip_keys']);
  });

  it('24. a member row carries the member; a search without chips writes none', async () => {
    const member = await k.homeowner('Chip Member', 'homeowner');
    const before = (await chipRows()).length;
    await search({ q: 'living room japandi' }, member.token).expect(200);
    await search({ q: 'retreet' }, member.token).expect(200);
    const rows = (await chipRows()).slice(before);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.props).toEqual({
      surface: 'ideas',
      chip_keys: ['room:living', 'style:japandi'],
    });
    expect(rows[0]!.user_id).toBe(member.userId);
  });
});
