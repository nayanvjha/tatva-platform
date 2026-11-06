import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';
import { API, trackCKit, type LibraryMade } from './track-c-kit';

/**
 * The eligibility sweep (Track C Part 14, TC14.6 item 1; D-TC-117, threat T1). For each condition
 * that takes an item out of what a viewer may see, and each Track C list route, the item is absent
 * and every other item keeps its relative order. "Not for me" changes the hiding member's lists only.
 * Hidden posts and muted authors: not applicable (community Phases 7 and 8). Detail routes are the
 * uniform 404 sweep (`track-c-404-sweep.e2e.test.ts`).
 */

let h: Harness;
let kit: ReturnType<typeof trackCKit>;
type Member = { token: string; userId: string };
let viewer: Member;
let bystander: Member;
let board: string;

/** TC-15 (D-EV-02): the state of each library design on the viewer's board, by design id. */
async function boardStates(): Promise<Record<string, string>> {
  const res = await kit.get(`${API}/boards/${board}/extras`, viewer.token).expect(200);
  const items = (
    res.body as {
      library_items: {
        state: string;
        design: { id: string } | null;
        snapshot: { title: string };
      }[];
    }
  ).library_items;
  return Object.fromEntries(items.map((i) => [i.snapshot.title, i.state]));
}

type Pro = Awaited<ReturnType<ReturnType<typeof trackCKit>['verifiedPro']>>;
interface Work {
  pro: Pro;
  projects: { id: string; photos: string[] }[];
}
const w = {} as Record<'p1' | 'p2' | 'p3' | 'p4', Work>;
const d = {} as Record<'a0' | 'a1' | 'a2' | 'b0' | 'c0' | 'c1' | 'd0' | 'e0' | 'e1', string>;
const lib = {} as Record<'l1' | 'l2' | 'l3' | 'l4', LibraryMade>;

async function maker(name: string, projects: [string, number, string][]): Promise<Work> {
  const pro = await kit.verifiedPro(name);
  const out: Work = { pro, projects: [] };
  for (const [title, n, day] of projects) {
    const p = await kit.kit.published(pro.token, n, title);
    await h.db
      .sql`UPDATE portfolio_projects SET published_at = ${day}::timestamptz WHERE id = ${p.id}`;
    const photos = p.images.map((i) => i.id);
    await h.db
      .sql`UPDATE portfolio_images SET room_type = 'living' WHERE id IN ${h.db.sql(photos)}`;
    out.projects.push({ id: p.id, photos });
  }
  return out;
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 14 });
  kit = trackCKit(h, '9863');
  await kit.open();
  // Each condition takes a project or photo that is never its maker's newest or a project's main
  // photo, so the order keys of everything else stay as they were.
  w.p1 = await maker('Asha Courtyard', [
    ['Courtyard home in lime', 3, '2026-10-20T10:00:00Z'],
    ['Courtyard flat in teak', 2, '2026-10-02T10:00:00Z'],
  ]);
  w.p2 = await maker('Bina Courtyard', [['Courtyard villa', 2, '2026-10-18T10:00:00Z']]);
  w.p3 = await maker('Chitra Courtyard', [['Courtyard bungalow', 2, '2026-10-16T10:00:00Z']]);
  w.p4 = await maker('Deepa Courtyard', [['Courtyard terrace', 2, '2026-10-14T10:00:00Z']]);
  const [A, B] = w.p1.projects;
  d.a0 = await kit.ideaDesign(A!.photos[0]!, 'Courtyard living room in lime', 'living-rooms', 1);
  d.a1 = await kit.ideaDesign(A!.photos[1]!, 'Courtyard reading corner', 'living-rooms', 2);
  d.a2 = await kit.ideaDesign(A!.photos[2]!, 'Courtyard lime wall', 'living-rooms', 3);
  d.b0 = await kit.ideaDesign(B!.photos[0]!, 'Courtyard teak flat', 'living-rooms', 4);
  d.c0 = await kit.ideaDesign(
    w.p2.projects[0]!.photos[0]!,
    'Courtyard villa living',
    'living-rooms',
    5,
  );
  d.c1 = await kit.ideaDesign(
    w.p2.projects[0]!.photos[1]!,
    'Courtyard villa nook',
    'living-rooms',
    6,
  );
  d.d0 = await kit.ideaDesign(
    w.p3.projects[0]!.photos[0]!,
    'Courtyard bungalow living',
    'living-rooms',
    7,
  );
  d.e0 = await kit.ideaDesign(
    w.p4.projects[0]!.photos[0]!,
    'Courtyard terrace living',
    'living-rooms',
    8,
  );
  d.e1 = await kit.ideaDesign(
    w.p4.projects[0]!.photos[1]!,
    'Courtyard terrace nook',
    'living-rooms',
    9,
  );
  for (const [key, n] of [
    ['l1', 10],
    ['l2', 11],
    ['l3', 12],
    ['l4', 13],
  ] as const) {
    lib[key] = await kit.libraryDesign({
      title: `Courtyard library room ${n}`,
      category: 'living-rooms',
      ago: n,
    });
  }
  viewer = await kit.homeowner('Sweep Viewer', 'homeowner');
  bystander = await kit.homeowner('Sweep Bystander', 'homeowner');
  // TC-15 (D-EV-02): the viewer keeps library designs l1, l2 and l3 on a board.
  const created = await kit
    .post(`${API}/boards`, viewer.token)
    .set('Idempotency-Key', randomUUID())
    .send({ name: 'Sweep board' })
    .expect(201);
  board = (created.body as { id: string }).id;
  for (const key of ['l1', 'l2', 'l3'] as const) {
    await kit
      .post(`${API}/boards/${board}/items`, viewer.token)
      .set('Idempotency-Key', randomUUID())
      .send({ kind: 'library_design', design_id: lib[key].design })
      .expect(201);
  }
  // prefs=2 reads the viewer's interests: the living room.
  await request(kit.server())
    .put(`${API}/me/interests`)
    .set(bearer(viewer.token))
    .send({ room_types: ['living'], style_ids: [], material_ids: [], colour_family_ids: [] })
    .expect(200);
});

afterAll(async () => {
  await h?.close();
});

// ---- the list routes, each as the ids it lists, in order -------------------------------------

type Ids = (token?: string) => Promise<string[]>;

async function walk(path: string, token: string | undefined, idsOf: (body: unknown) => string[]) {
  const out: string[] = [];
  let cursor: string | null = null;
  for (let i = 0; i < 30; i += 1) {
    const sep = path.includes('?') ? '&' : '?';
    const res = await kit.get(
      cursor ? `${path}${sep}cursor=${encodeURIComponent(cursor)}` : path,
      token,
    );
    expect(res.status, `${path} ${JSON.stringify(res.body)}`).toBe(200);
    out.push(...idsOf(res.body));
    cursor = (res.body as { next_cursor: string | null }).next_cursor;
    if (!cursor) break;
  }
  return out;
}
const tiles = (b: unknown) =>
  (b as { data: { kind: string; idea?: { id: string }; design?: { id: string } }[] }).data.map(
    (t) => (t.kind === 'idea' ? t.idea!.id : t.design!.id),
  );
const ideaIds = (b: unknown) => (b as { data: { id: string }[] }).data.map((i) => i.id);
const designIds = (b: unknown) =>
  (b as { data: { design: { id: string } }[] }).data.map((i) => i.design.id);
const postIds = async (
  path: string,
  body: object,
  token: string | undefined,
  idsOf: (b: unknown) => string[],
) => {
  const res = await kit.post(path, token).send(body);
  expect(res.status, `${path} ${JSON.stringify(res.body)}`).toBe(200);
  return idsOf(res.body);
};

const ROUTES: Record<string, Ids> = {
  'GET /canvas/feed': (t) => walk(`${API}/canvas/feed?limit=5`, t, tiles),
  'GET /canvas/feed?studio_category': (t) =>
    walk(`${API}/canvas/feed?limit=5&studio_category=living-rooms`, t, tiles),
  'GET /ideas': (t) => walk(`${API}/ideas?limit=5`, t, ideaIds),
  'GET /ideas?prefs=2': (t) => walk(`${API}/ideas?limit=5&prefs=2`, t, ideaIds),
  'POST /ideas/search': (t) =>
    postIds(`${API}/ideas/search`, { q: 'courtyard', limit: 50 }, t, ideaIds),
  'GET /ideas/:id/related': async (t) =>
    ideaIds(
      (await kit.get(`${API}/ideas/${w.p1.projects[0]!.photos[0]!}/related`, t).expect(200)).body,
    ),
  'GET /studio/feed': (t) => walk(`${API}/studio/feed?limit=5`, t, designIds),
  // TC-15 (D-EV-03): "Real projects only" obeys every condition too.
  'GET /studio/feed?real_projects_only': (t) =>
    walk(`${API}/studio/feed?limit=5&real_projects_only=true`, t, designIds),
  'POST /studio/find (real projects only)': (t) =>
    postIds(
      `${API}/studio/find`,
      { q: 'courtyard', category: 'living-rooms', real_projects_only: true },
      t,
      designIds,
    ),
  'POST /studio/search': (t) =>
    postIds(`${API}/studio/search`, { q: 'courtyard' }, t, (b) => ideaIds(b)),
  'POST /studio/find': (t) =>
    postIds(`${API}/studio/find`, { q: 'courtyard', category: 'living-rooms' }, t, designIds),
  'GET /studio/designs/:id/same-maker': async (t) =>
    ideaIds((await kit.get(`${API}/studio/designs/${d.a0}/same-maker`, t).expect(200)).body),
  'ST-02 related (idea design)': async (t) =>
    ideaIds({ data: (await kit.get(`${API}/studio/designs/${d.a0}`, t).expect(200)).body.related }),
  'ST-02 related (library design)': async (t) =>
    (
      (await kit.get(`${API}/studio/library-designs/${lib.l4.design}`, t).expect(200)).body as {
        related: { design: { id: string } }[];
      }
    ).related.map((r) => r.design.id),
};

/** The rails with a fixed length (related, same-maker): a freed place is filled from beyond. */
const CAPPED = new Set([
  'GET /ideas/:id/related',
  'GET /studio/designs/:id/same-maker',
  'ST-02 related (idea design)',
  'ST-02 related (library design)',
]);

async function lists(token?: string): Promise<Record<string, string[]>> {
  const out: Record<string, string[]> = {};
  for (const [name, read] of Object.entries(ROUTES)) out[name] = await read(token);
  return out;
}

/** After `apply`, each list is the list before without `gone`, in the same order. */
async function expectGone(
  apply: () => Promise<unknown>,
  /** Null when the change cannot be undone (a licence expiry only moves earlier). */
  undo: (() => Promise<unknown>) | null,
  gone: () => string[],
  who: { viewer: boolean; bystander: boolean } = { viewer: true, bystander: true },
) {
  const before = { viewer: await lists(viewer.token), bystander: await lists(bystander.token) };
  const ids = gone();
  // Every item was really listed to begin with.
  const listed = new Set(Object.values(before.viewer).flat());
  for (const id of ids) expect(listed.has(id), id).toBe(true);
  await apply();
  try {
    for (const side of ['viewer', 'bystander'] as const) {
      const after = await lists(side === 'viewer' ? viewer.token : bystander.token);
      for (const [name, list] of Object.entries(before[side])) {
        const expected = who[side] ? list.filter((id) => !ids.includes(id)) : list;
        // A capped rail fills the freed places from beyond its cap: the kept items stay first and
        // in order, and nothing that left comes back.
        const got = CAPPED.has(name) ? after[name]!.slice(0, expected.length) : after[name];
        expect({ side, route: name, ids: got }).toEqual({ side, route: name, ids: expected });
        for (const id of who[side] ? ids : [])
          expect(after[name], `${side} ${name}`).not.toContain(id);
      }
    }
  } finally {
    await undo?.();
  }
  // And back as before once undone.
  if (undo) expect(await lists(viewer.token)).toEqual(before.viewer);
}

describe('the eligibility sweep (D-TC-117)', () => {
  it('a hidden project leaves every list', async () => {
    const B = w.p1.projects[1]!;
    await expectGone(
      () =>
        h.db
          .sql`UPDATE portfolio_projects SET status = 'hidden', moderation_hidden_at = now() WHERE id = ${B.id}`,
      () =>
        h.db
          .sql`UPDATE portfolio_projects SET status = 'published', moderation_hidden_at = NULL WHERE id = ${B.id}`,
      () => [...B.photos, d.b0],
    );
  });

  it('a suspended professional leaves every list', async () => {
    await expectGone(
      () => h.db.sql`UPDATE users SET status = 'suspended', suspended_at = now(),
                       suspension_reason_code = 'fraud_suspected' WHERE id = ${w.p2.pro.userId}`,
      () => h.db
        .sql`UPDATE users SET status = 'active', suspended_at = NULL, suspension_reason_code = NULL
                      WHERE id = ${w.p2.pro.userId}`,
      () => [...w.p2.projects[0]!.photos, d.c0, d.c1],
    );
  });

  it('an excluded photo leaves every list', async () => {
    const photo = w.p1.projects[0]!.photos[1]!;
    await expectGone(
      () => h.db.sql`UPDATE portfolio_images SET ideas_excluded_at = now() WHERE id = ${photo}`,
      () => h.db.sql`UPDATE portfolio_images SET ideas_excluded_at = NULL WHERE id = ${photo}`,
      () => [photo, d.a1],
    );
  });

  it('a removed library asset leaves every list and reads as unavailable on a board', async () => {
    await expectGone(
      async () => {
        await h.db
          .sql`UPDATE library_assets SET status = 'removed', removed_at = now() WHERE id = ${lib.l1.asset}`;
        expect((await boardStates())['Courtyard library room 10']).toBe('unavailable');
      },
      async () => {
        await h.db
          .sql`UPDATE library_assets SET status = 'published', removed_at = NULL WHERE id = ${lib.l1.asset}`;
        expect((await boardStates())['Courtyard library room 10']).toBe('ok');
      },
      () => [lib.l1.design!],
    );
  });

  it('a library design taken down by staff (file removed) reads as unavailable on a board', async () => {
    await expectGone(
      async () => {
        await h.db.sql`UPDATE files SET moderation_status = 'removed' WHERE id = ${lib.l3.file}`;
        expect((await boardStates())['Courtyard library room 12']).toBe('unavailable');
      },
      () => h.db.sql`UPDATE files SET moderation_status = 'approved' WHERE id = ${lib.l3.file}`,
      () => [lib.l3.design!],
    );
  });

  it('a removed library asset leaves every list (TC-14 form)', async () => {
    await expectGone(
      () =>
        h.db
          .sql`UPDATE library_assets SET status = 'removed', removed_at = now() WHERE id = ${lib.l1.asset}`,
      () =>
        h.db
          .sql`UPDATE library_assets SET status = 'published', removed_at = NULL WHERE id = ${lib.l1.asset}`,
      () => [lib.l1.design!],
    );
  });

  it('an expired licence takes its library design out of every list', async () => {
    await expectGone(
      () =>
        h.db
          .sql`UPDATE content_licences SET expires_at = now() - interval '1 minute' WHERE id = ${lib.l2.licence}`,
      // The trigger lets an expiry move earlier only, so this one stays (D-TC-41).
      null,
      () => [lib.l2.design!],
    );
    expect((await boardStates())['Courtyard library room 11']).toBe('unavailable');
  });

  it.each(['the professional blocks the viewer', 'the viewer blocks the professional'] as const)(
    "a blocked pair (%s) leaves the viewer's lists only",
    async (way) => {
      const [blocker, blocked] =
        way === 'the professional blocks the viewer'
          ? [w.p3.pro.userId, viewer.userId]
          : [viewer.userId, w.p3.pro.userId];
      await expectGone(
        () =>
          h.db
            .sql`INSERT INTO blocks (blocker_user_id, blocked_user_id) VALUES (${blocker}, ${blocked})`,
        () =>
          h.db
            .sql`DELETE FROM blocks WHERE blocker_user_id = ${blocker} AND blocked_user_id = ${blocked}`,
        () => [...w.p3.projects[0]!.photos, d.d0],
        { viewer: true, bystander: false },
      );
    },
  );

  it('"Not for me" on a photo and on a design hides them for that member only', async () => {
    // One photo, one choice (D-TC-93): hiding a photo also hides the idea design over it, and
    // hiding an idea design also hides its photo; a library design goes alone.
    const photo = w.p4.projects[0]!.photos[1]!;
    const hide = (path: string, method: 'post' | 'delete') =>
      request(kit.server())[method](path).set(bearer(viewer.token));
    await expectGone(
      async () => {
        await hide(`${API}/ideas/${photo}/hide`, 'post').expect(201);
        await hide(`${API}/studio/designs/${d.e0}/hide`, 'post').expect(201);
        await hide(`${API}/studio/designs/${lib.l3.design}/hide`, 'post').expect(201);
      },
      async () => {
        await hide(`${API}/ideas/${photo}/hide`, 'delete').expect(200);
        await hide(`${API}/studio/designs/${d.e0}/hide`, 'delete').expect(200);
        await hide(`${API}/studio/designs/${lib.l3.design}/hide`, 'delete').expect(200);
      },
      () => [photo, d.e1, d.e0, w.p4.projects[0]!.photos[0]!, lib.l3.design!],
      { viewer: true, bystander: false },
    );
  });

  it('suggestions list words and categories only, never an item, before and after every condition', async () => {
    const all = [
      ...Object.values(d),
      ...Object.values(lib).map((l) => l.design!),
      ...Object.values(w).flatMap((x) => x.projects.flatMap((p) => p.photos)),
    ];
    const res = await kit.get(`${API}/studio/search/suggest?q=court`, viewer.token).expect(200);
    for (const id of all) expect(res.text).not.toContain(id);
  });
});
