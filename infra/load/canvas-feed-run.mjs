// TC14.1 one Canvas feed load (D-TC-105; budget D-TC-06, p95 under 500 ms at 20 clients): concurrent
// clients for N seconds against a LOCAL API on the TC14 seed (seed-10k*, seed-studio-*, seed-tc14.sql).
// Viewers, a third each: guest; signed-in member (50 "Not for me" rows apply); signed-in member with
// prefs=2 (rooms, styles, materials and colour families). Requests: 50% page 1, 25% page 3 by cursor
// (the viewer's own cursor chain, fetched before the timed run), 25% ?studio_category= (each active
// category in turn). 5% of member requests add a "Not for me" POST and DELETE pair on a page idea.
// Without --members every viewer is a guest. Local only.
// Run from the repository root, with the API's environment (members.mjs):
//   node --env-file=<env> infra/load/canvas-feed-run.mjs [baseUrl] [seconds] [clients] [--members N]
import {
  auth,
  maybeHidePair,
  membersArg,
  positional,
  recorder,
  signInMembers,
} from './members.mjs';

const [BASE = 'http://127.0.0.1:4010/api/v1', S = '60', C = '20'] = positional();
const SECONDS = Number(S);
const CLIENTS = Number(C);
const pick = (a) => a[Math.floor(Math.random() * a.length)];

const members = membersArg() > 0 ? await signInMembers(membersArg()) : [];
const cats = (await (await fetch(`${BASE}/studio/categories`)).json()).data.map((c) => c.slug);
if (cats.length === 0) throw new Error('no active Studio categories');

/** The page-3 cursor for one viewer and query (two untimed pages first). */
async function page3(member, prefs) {
  let cursor = null;
  for (let i = 0; i < 2; i += 1) {
    const qs = new URLSearchParams();
    if (prefs) qs.set('prefs', '2');
    if (cursor) qs.set('cursor', cursor);
    const res = await fetch(`${BASE}/canvas/feed?${qs}`, { headers: auth(member) });
    if (!res.ok) throw new Error(`canvas feed ${res.status}`);
    cursor = (await res.json()).next_cursor;
  }
  return cursor;
}
const first = await (await fetch(`${BASE}/canvas/feed`)).json();
const ideaIds = first.data.filter((i) => i.kind === 'idea').map((i) => i.idea.id);
const guestCursor = await page3(null, false);
for (let i = 0; i < members.length; i += 10) {
  await Promise.all(
    members.slice(i, i + 10).map(async (m) => {
      m.cursor = await page3(m, false);
      m.cursorPrefs = await page3(m, true);
    }),
  );
}

const rec = recorder(SECONDS);
const end = Date.now() + SECONDS * 1000;

async function client() {
  while (Date.now() < end) {
    const v = members.length > 0 ? Math.floor(Math.random() * 3) : 0;
    const viewer = v === 0 ? 'guest' : v === 1 ? 'member' : 'prefs2';
    const member = v === 0 ? null : pick(members);
    const r = Math.random();
    const kind = r < 0.5 ? 'page1' : r < 0.75 ? 'page3' : 'category';
    const qs = new URLSearchParams();
    if (viewer === 'prefs2') qs.set('prefs', '2');
    if (kind === 'page3') {
      const cursor = !member
        ? guestCursor
        : viewer === 'prefs2'
          ? member.cursorPrefs
          : member.cursor;
      if (cursor) qs.set('cursor', cursor);
    }
    if (kind === 'category') qs.set('studio_category', pick(cats));
    await rec.fetch(`${viewer}_${kind}`, `${BASE}/canvas/feed?${qs}`, { headers: auth(member) });
    await maybeHidePair(rec, BASE, member, `ideas/${pick(ideaIds)}`);
  }
}

await Promise.all(Array.from({ length: CLIENTS }, client));
console.log(
  JSON.stringify(
    {
      route: 'GET /canvas/feed',
      clients: CLIENTS,
      seconds: SECONDS,
      members: members.length,
      categories: cats.length,
      ...rec.summary(),
    },
    null,
    2,
  ),
);
