// TC14.1 library design reads (D-TC-105; budget D-TC-06): concurrent clients for N seconds against a
// LOCAL API on the TC14 seed (500 synthetic library designs, features.licensed_content on in the
// throwaway database only). Mix, in equal shares:
//   GET  /studio/library-designs/{id}           library detail (colours and its related rail)
//   GET  /studio/designs/{id}/attribution       a library design's attribution
//   GET  /studio/feed                           page 1 of the mixed feed (idea and library designs)
//   GET  /studio/feed?category=                 the mixed feed per active category
//   POST /studio/find                           room chips (no style, so the library branch runs)
// With --members N half the requests are signed in (hides apply) and 5% of member requests add a
// "Not for me" POST and DELETE pair on a library design. Local only.
// Run from the repository root, with the API's environment (members.mjs):
//   node --env-file=<env> infra/load/library-run.mjs [baseUrl] [databaseUrl] [seconds] [clients] [--members N]
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import {
  auth,
  maybeHidePair,
  membersArg,
  positional,
  recorder,
  signInMembers,
  viewerPicker,
} from './members.mjs';

const require = createRequire(resolve('apps/api/package.json'));
const postgres = require('postgres');

const [
  BASE = 'http://127.0.0.1:4010/api/v1',
  DB = 'postgres://postgres@127.0.0.1:5433/tatva_tc14load',
  S = '60',
  C = '20',
] = positional();
const SECONDS = Number(S);
const CLIENTS = Number(C);
const pick = (a) => a[Math.floor(Math.random() * a.length)];

const sql = postgres(DB, { max: 1 });
const ids = (await sql`SELECT design_id FROM library_designs_eligible`).map((r) => r.design_id);
await sql.end();
if (ids.length === 0) throw new Error('no eligible library designs: run seed-tc14.sql');

const members = membersArg() > 0 ? await signInMembers(membersArg()) : [];
const viewer = viewerPicker(members);
const cats = (await (await fetch(`${BASE}/studio/categories`)).json()).data.map((c) => c.slug);
const rooms = [
  'living',
  'bedroom',
  'kitchen',
  'dining',
  'bathroom',
  'balcony',
  'study',
  'pooja',
  'foyer',
];

const rec = recorder(SECONDS);
const end = Date.now() + SECONDS * 1000;

async function client() {
  while (Date.now() < end) {
    const member = viewer();
    const who = member ? 'member' : 'guest';
    const headers = auth(member);
    const r = Math.floor(Math.random() * 5);
    if (r === 0)
      await rec.fetch(`${who}_library_detail`, `${BASE}/studio/library-designs/${pick(ids)}`, {
        headers,
      });
    else if (r === 1)
      await rec.fetch(
        `${who}_library_attribution`,
        `${BASE}/studio/designs/${pick(ids)}/attribution`,
        { headers },
      );
    else if (r === 2) await rec.fetch(`${who}_studio_feed`, `${BASE}/studio/feed`, { headers });
    else if (r === 3)
      await rec.fetch(`${who}_studio_feed_category`, `${BASE}/studio/feed?category=${pick(cats)}`, {
        headers,
      });
    else {
      await rec.fetch(`${who}_find_library_branch`, `${BASE}/studio/find`, {
        method: 'POST',
        headers: { ...headers, 'content-type': 'application/json' },
        body: JSON.stringify({ chips: [{ kind: 'room', slug: pick(rooms) }] }),
      });
    }
    await maybeHidePair(rec, BASE, member, `studio/designs/${pick(ids)}`);
  }
}

await Promise.all(Array.from({ length: CLIENTS }, client));
console.log(
  JSON.stringify(
    {
      route: 'library reads',
      clients: CLIENTS,
      seconds: SECONDS,
      members: members.length,
      library_designs: ids.length,
      ...rec.summary(),
    },
    null,
    2,
  ),
);
