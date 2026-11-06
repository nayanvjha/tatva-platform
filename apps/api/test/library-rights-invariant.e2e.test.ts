import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { ADMIN_ORIGIN, staffSession } from './staff-session';
import { API, trackCKit, type LibraryMade } from './track-c-kit';

/**
 * The rights invariant (Track C Part 14, TC14.6 item 3; D-TC-117, OD-01 and the content licensing
 * strategy): no library asset reaches `published` or `library_designs_eligible` without a licence row
 * that allows display and commercial use. Proved as an SQL invariant over every library row this
 * suite seeds (including rows written straight into the database past the API), and as a refused
 * staff publish that leaves the asset where it was and makes no Studio design.
 */

let h: Harness;
let kit: ReturnType<typeof trackCKit>;
let cookie: string;
const REASON = 'TC14.6 rights invariant check';

const INVARIANT = {
  /** Eligible designs whose licence does not allow display and commercial use. */
  eligible: () => h.db.sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM library_designs_eligible e
      JOIN content_licences l ON l.id = e.licence_id
     WHERE NOT (l.allowed_display AND l.allowed_commercial)`,
  /** Designs the member routes can reach, by the same rule. */
  served: async (ids: string[]) => {
    const out: string[] = [];
    for (const id of ids) {
      if ((await kit.get(`${API}/studio/library-designs/${id}`)).status === 200) out.push(id);
    }
    return out;
  },
};

const transition = (assetId: string, to: string) =>
  request(kit.server())
    .post(`${API}/admin/studio/library/assets/${assetId}/transition`)
    .set('Cookie', cookie)
    .set('Origin', ADMIN_ORIGIN)
    .set('X-Action-Reason', encodeURIComponent(REASON))
    .send({ to_status: to });

const made: LibraryMade[] = [];

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 2 });
  kit = trackCKit(h, '9865');
  await kit.open();
  await kit.flag('features.licensed_content', true);
  cookie = await staffSession(h, 'rights-ops@tatva.test', 'ops');
  // Clean rows through the publish shape, and rows past the API that break the rule.
  made.push(await kit.libraryDesign({ title: 'Editorial ok', category: 'living-rooms', ago: 1 }));
  made.push(
    await kit.libraryDesign({
      title: 'Creator ok',
      category: 'living-rooms',
      ago: 2,
      channel: 'creator_direct',
      sourceName: 'Creator Studio',
    }),
  );
  const noCommercial = await kit.libraryDesign({
    title: 'No commercial use',
    category: 'living-rooms',
    ago: 3,
    allowedCommercial: false,
  });
  const noDisplay = await kit.libraryDesign({
    title: 'No display',
    category: 'living-rooms',
    ago: 4,
    allowedDisplay: false,
  });
  made.push(noCommercial, noDisplay);
});

afterAll(async () => {
  await h?.close();
});

describe('the rights invariant (D-TC-117)', () => {
  it('holds over every seeded row: nothing eligible or served without display and commercial use', async () => {
    const [bad] = await INVARIANT.eligible();
    expect(bad!.n).toBe(0);
    const ids = made.map((m) => m.design!);
    expect(await INVARIANT.served(ids)).toEqual([made[0]!.design, made[1]!.design]);
    // Published in the table, refused by the view: the two rows written past the API.
    const [published] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM library_assets a JOIN content_licences l ON l.id = a.licence_id
       WHERE a.status = 'published' AND NOT (l.allowed_display AND l.allowed_commercial)`;
    expect(published!.n).toBe(2);
    const feed = (await kit.get(`${API}/studio/feed?limit=50`).expect(200)).text;
    for (const m of made.slice(2)) expect(feed).not.toContain(m.design!);
  });

  it.each([
    ['without commercial use', { allowedCommercial: false }],
    ['without display', { allowedDisplay: false }],
  ] as const)('refuses the staff publish of an asset %s', async (_name, opts) => {
    const approved = await kit.libraryDesign({
      title: `Approved ${_name}`,
      category: 'living-rooms',
      ago: 5,
      assetStatus: 'approved',
      ...opts,
    });
    const res = await transition(approved.asset, 'published');
    expect(res.status, JSON.stringify(res.body)).toBe(409);
    const error = errorOf(res.body);
    expect(error.code).toBe('LIBRARY_TRANSITION_REFUSED');
    // Refused for the licence alone: every other publish fact holds.
    const missing = (error.details as { missing: string[] }).missing;
    expect(missing.length).toBeGreaterThan(0);
    for (const m of missing) expect(m).toMatch(/^licence/);
    const [asset] = await h.db.sql<{ status: string; studio_design_id: string | null }[]>`
      SELECT status::text, studio_design_id FROM library_assets WHERE id = ${approved.asset}`;
    expect(asset).toEqual({ status: 'approved', studio_design_id: null });
    const [bad] = await INVARIANT.eligible();
    expect(bad!.n).toBe(0);
  });

  it('publishes the same asset once its licence allows both, and only then', async () => {
    const approved = await kit.libraryDesign({
      title: 'Approved with a full licence',
      category: 'living-rooms',
      ago: 6,
      assetStatus: 'approved',
    });
    const res = await transition(approved.asset, 'published');
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const [asset] = await h.db.sql<{ status: string; studio_design_id: string | null }[]>`
      SELECT status::text, studio_design_id FROM library_assets WHERE id = ${approved.asset}`;
    expect(asset!.status).toBe('published');
    expect(asset!.studio_design_id).not.toBeNull();
    const [eligible] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM library_designs_eligible WHERE asset_id = ${approved.asset}`;
    expect(eligible!.n).toBe(1);
    const [bad] = await INVARIANT.eligible();
    expect(bad!.n).toBe(0);
  });

  it('never serves a library design on a board without display and commercial rights (TC-15)', async () => {
    const member = await kit.homeowner('Rights Board', 'homeowner');
    const created = await kit
      .post(`${API}/boards`, member.token)
      .set('Idempotency-Key', randomUUID())
      .send({ name: 'Rights board' })
      .expect(201);
    const board = (created.body as { id: string }).id;
    const add = (design: string | null) =>
      kit
        .post(`${API}/boards/${board}/items`, member.token)
        .set('Idempotency-Key', randomUUID())
        .send({ kind: 'library_design', design_id: design });
    await add(made[0]!.design).expect(201);
    for (const refused of [made[2]!, made[3]!]) {
      const res = await add(refused.design).expect(404);
      expect(errorOf(res.body).code).toBe('BOARD_ITEM_SOURCE_UNAVAILABLE');
    }
    // A row written past the API still resolves through the rule: unavailable, no design.
    const [owner] = await h.db.sql<{ owner_user_id: string }[]>`
      SELECT owner_user_id FROM boards WHERE id = ${board}`;
    await h.db
      .sql`INSERT INTO board_items (board_id, kind, studio_design_id, sort_order, added_by_user_id)
                   VALUES (${board}, 'library_design', ${made[3]!.design}, 9, ${owner!.owner_user_id})`;
    const extras = (await kit.get(`${API}/boards/${board}/extras`, member.token).expect(200))
      .body as { library_items: { state: string; design: { id: string } | null }[] };
    expect(extras.library_items.map((i) => [i.design?.id ?? null, i.state])).toEqual([
      [made[0]!.design, 'ok'],
      [null, 'unavailable'],
    ]);
  });
});
