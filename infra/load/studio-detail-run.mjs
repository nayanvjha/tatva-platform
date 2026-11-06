// TC5.5 Studio detail load (TC5-PLAN T16, D-TC-06 budget 500 ms p95): concurrent guest clients for N
// seconds against a LOCAL API on the 10k seed plus seed-studio-find.sql and seed-studio-detail.sql.
// Each request picks a published idea design and one of the three ST-02 reads, in equal shares:
//   GET /studio/designs/{id}/attribution
//   GET /studio/designs/{id}/community
//   GET /studio/designs/{id}/same-maker
// Nine in ten designs are drawn from all published idea designs; one in ten from the maker with the
// most designs, reported apart as `same_maker_busy` (and in the other two kinds as usual).
// p50, p95, p99 and errors per kind. Local only.
// Run from the repository root: node infra/load/studio-detail-run.mjs [baseUrl] [databaseUrl] [seconds] [clients] [--members N]
// TC14.1: with --members N (with the API's environment, members.mjs) half the requests are signed in,
// so blocks apply and `community` runs the saved check; their kinds end in `_member`, and 5% of member
// requests add a hide POST and DELETE pair.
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

const ARGS = positional();
const BASE = ARGS[0] ?? 'http://127.0.0.1:4010/api/v1';
const DB = ARGS[1] ?? 'postgres://postgres@127.0.0.1:5433/tatva_tc5load';
const SECONDS = Number(ARGS[2] ?? 60);
const CLIENTS = Number(ARGS[3] ?? 20);
const members = membersArg() > 0 ? await signInMembers(membersArg()) : [];
const viewer = viewerPicker(members);
const hides = recorder(SECONDS);

const pick = (a) => a[Math.floor(Math.random() * a.length)];
const q = (a, p) => {
  if (a.length === 0) return 0;
  const s = [...a].sort((x, y) => x - y);
  return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]);
};

const sql = postgres(DB, { max: 1 });
const all = (
  await sql`SELECT id FROM studio_designs WHERE status = 'published' AND source_kind = 'idea'`
).map((r) => r.id);
const busy = (
  await sql`
    WITH m AS (
      SELECT e.professional_id, count(*) AS n FROM studio_designs d
        JOIN ideas_eligible e ON e.idea_id = d.portfolio_image_id
       WHERE d.status = 'published' AND d.source_kind = 'idea' GROUP BY 1
       ORDER BY n DESC, e.professional_id LIMIT 1)
    SELECT d.id FROM studio_designs d JOIN ideas_eligible e ON e.idea_id = d.portfolio_image_id
     JOIN m ON m.professional_id = e.professional_id
     WHERE d.status = 'published' AND d.source_kind = 'idea'`
).map((r) => r.id);
await sql.end();

const status = await (await fetch(`${BASE}/studio/status`)).json();
if (!status.enabled) throw new Error('features.studio is off on this API');

const kinds = ['attribution', 'community', 'same_maker', 'same_maker_busy'];
const times = Object.fromEntries(kinds.map((k) => [k, []]));
const errors = Object.fromEntries(kinds.map((k) => [k, 0]));
const statuses = {};
const end = Date.now() + SECONDS * 1000;

async function client() {
  while (Date.now() < end) {
    const fromBusy = Math.random() < 0.1;
    const id = pick(fromBusy ? busy : all);
    const route = pick(['attribution', 'community', 'same-maker']);
    const member = viewer();
    const base = route === 'same-maker' ? (fromBusy ? 'same_maker_busy' : 'same_maker') : route;
    const kind = member ? `${base}_member` : base;
    times[kind] ??= [];
    errors[kind] ??= 0;
    const t0 = performance.now();
    try {
      const res = await fetch(`${BASE}/studio/designs/${id}/${route}`, { headers: auth(member) });
      await res.arrayBuffer();
      if (!res.ok) {
        errors[kind] += 1;
        statuses[`${kind}:${res.status}`] = (statuses[`${kind}:${res.status}`] ?? 0) + 1;
      } else times[kind].push(performance.now() - t0);
    } catch {
      errors[kind] += 1;
    }
    await maybeHidePair(hides, BASE, member, `studio/designs/${id}`);
  }
}

await Promise.all(Array.from({ length: CLIENTS }, client));
const out = {
  clients: CLIENTS,
  seconds: SECONDS,
  designs: all.length,
  busy_designs: busy.length,
  members: members.length,
  hides: hides.summary().kinds,
  requests_per_second: Math.round(
    Object.keys(times).reduce((n, k) => n + times[k].length + errors[k], 0) / SECONDS,
  ),
};
for (const k of Object.keys(times)) {
  out[k] = {
    n: times[k].length,
    p50: q(times[k], 50),
    p95: q(times[k], 95),
    p99: q(times[k], 99),
    errors: errors[k],
  };
}
console.log(JSON.stringify({ ...out, error_statuses: statuses }, null, 2));
