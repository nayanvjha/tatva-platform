// TC4.6 Studio search load (TC4-PLAN T22, D-TC-06 budget 500 ms p95): concurrent guest clients for N
// seconds against a LOCAL API on the 10k seed plus seed-studio-find.sql (`features.studio` and
// `features.studio_facets` on, Studio buckets opened). Mix (TC4.0 item 10, weights chosen here):
//   20% POST /studio/find chip-only (room, room + style, style)
//   20% POST /studio/find text (eight phrases, some with room words, one with no match)
//   15% POST /studio/find chips plus a facet (half material, half colour family)
//   10% POST /studio/find people scope (business-name words)
//   20% GET  /studio/search/suggest?q= (prefixes); TC14.1: 10% suggest and 10% POST /studio/search
//            (the same eight phrases as find text) when --members is given
//   15% GET  /studio/feed?category= (each active category)
// p50, p95, p99 and errors per kind. Local only.
// Run: node infra/load/studio-find-run.mjs [baseUrl] [seconds] [clients] [--members N]
// TC14.1: with --members N (run from the repository root with the API's environment, members.mjs) half
// the requests are signed in, so blocks and "Not for me" apply; their kinds end in `_member`, and 5%
// of member requests add a hide POST and DELETE pair on a design from the category feed.
//
// Style counts (D-TC-68), measured on the database directly with the candidate query in
// style-counts.mjs, one connection per client, nothing else running:
//      node infra/load/studio-find-run.mjs styles [databaseUrl] [seconds] [clients]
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

const pick = (a) => a[Math.floor(Math.random() * a.length)];
const q = (a, p) => {
  if (a.length === 0) return 0;
  const s = [...a].sort((x, y) => x - y);
  return Math.round(s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))]);
};
const summary = (times, errors) => {
  const out = {};
  for (const k of Object.keys(times)) {
    out[k] = {
      n: times[k].length,
      p50: q(times[k], 50),
      p95: q(times[k], 95),
      p99: q(times[k], 99),
      errors: errors[k],
    };
  }
  return out;
};

if (process.argv[2] === 'styles') {
  const require = createRequire(resolve('apps/api/package.json'));
  const postgres = require('postgres');
  const { styleCountsQuery } = await import(resolve('infra/load/style-counts.mjs'));
  const url = process.argv[3] ?? 'postgres://postgres@127.0.0.1:5433/tatva_tc4load';
  const SECONDS = Number(process.argv[4] ?? 60);
  const CLIENTS = Number(process.argv[5] ?? 20);
  const sql = postgres(url, { max: CLIENTS });
  const cats = (
    await sql`SELECT slug::text AS slug FROM studio_categories WHERE status = 'active'`
  ).map((r) => r.slug);
  const times = { style_counts: [] };
  const errors = { style_counts: 0 };
  const end = Date.now() + SECONDS * 1000;
  await Promise.all(
    Array.from({ length: CLIENTS }, async () => {
      while (Date.now() < end) {
        const t0 = performance.now();
        try {
          await sql.unsafe(styleCountsQuery, [pick(cats)]);
          times.style_counts.push(performance.now() - t0);
        } catch {
          errors.style_counts += 1;
        }
      }
    }),
  );
  await sql.end();
  console.log(
    JSON.stringify({ clients: CLIENTS, seconds: SECONDS, ...summary(times, errors) }, null, 2),
  );
  process.exit(0);
}

const ARGS = positional();
const BASE = ARGS[0] ?? 'http://127.0.0.1:4010/api/v1';
const SECONDS = Number(ARGS[1] ?? 60);
const CLIENTS = Number(ARGS[2] ?? 20);
const members = membersArg() > 0 ? await signInMembers(membersArg()) : [];
const viewer = viewerPicker(members);
const hides = recorder(SECONDS);

const status = await (await fetch(`${BASE}/studio/status`)).json();
if (!status.enabled) throw new Error('features.studio is off on this API');
const facetRes = await fetch(`${BASE}/studio/facets`);
if (facetRes.status !== 200) throw new Error('features.studio_facets is off on this API');
const facetGroups = (await facetRes.json()).groups;
const materials = facetGroups.find((g) => g.kind === 'material')?.options.map((o) => o.slug) ?? [];
const colours = facetGroups.find((g) => g.kind === 'colour')?.options.map((o) => o.slug) ?? [];
const cats = (await (await fetch(`${BASE}/studio/categories`)).json()).data.map((c) => c.slug);
const styles = ['japandi', 'minimal', 'contemporary', 'warm-modern', 'modern-indian'];
const rooms = ['living', 'bedroom', 'kitchen', 'pooja', 'bathroom', 'dining', 'study', 'balcony'];
const texts = [
  'warm wooden',
  'teak',
  'marble storage',
  'modern living room',
  'compact kitchen',
  'brass',
  'olive cane',
  'xylophone',
];
const people = ['interiors', 'woodworks', 'kapoor', 'stone works', 'modular', 'das homes'];
const prefixes = ['jap', 'liv', 'kit', 'po', 'mar', 'oak', 'be', 'min', 'bath', 'wa'];
const room = (slug) => ({ kind: 'room', slug });

const kinds = ['find_chips', 'find_text', 'find_facet', 'find_people', 'suggest', 'category'];
if (members.length > 0) kinds.push('search');
const times = Object.fromEntries(kinds.map((k) => [k, []]));
const errors = Object.fromEntries(kinds.map((k) => [k, 0]));
const designIds = (await (await fetch(`${BASE}/studio/designs`)).json()).data.map((d) => d.id);
const statuses = {};
const end = Date.now() + SECONDS * 1000;

function request() {
  const r = Math.random();
  const find = (body) => ({
    url: `${BASE}/studio/find`,
    init: {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
    },
  });
  if (r < 0.2) {
    const v = Math.random();
    const chips =
      v < 0.4
        ? [room(pick(rooms))]
        : v < 0.8
          ? [room(pick(rooms)), { kind: 'style', slug: pick(styles) }]
          : [{ kind: 'style', slug: pick(styles) }];
    return ['find_chips', find({ chips })];
  }
  if (r < 0.4) return ['find_text', find({ q: pick(texts) })];
  if (r < 0.55) {
    const facet =
      Math.random() < 0.5
        ? { kind: 'material', slug: pick(materials) }
        : { kind: 'colour_family', slug: pick(colours) };
    return ['find_facet', find({ chips: [room(pick(rooms)), facet] })];
  }
  if (r < 0.65) return ['find_people', find({ q: pick(people), scope: 'people' })];
  if (members.length > 0 && r < 0.75) {
    return [
      'search',
      {
        url: `${BASE}/studio/search`,
        init: {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ q: pick(texts) }),
        },
      },
    ];
  }
  if (r < 0.85) {
    return [
      'suggest',
      { url: `${BASE}/studio/search/suggest?q=${encodeURIComponent(pick(prefixes))}` },
    ];
  }
  return ['category', { url: `${BASE}/studio/feed?category=${pick(cats)}` }];
}

async function client() {
  while (Date.now() < end) {
    const [base, { url, init = {} }] = request();
    const member = viewer();
    const kind = member ? `${base}_member` : base;
    times[kind] ??= [];
    errors[kind] ??= 0;
    const t0 = performance.now();
    try {
      const res = await fetch(url, { ...init, headers: { ...init.headers, ...auth(member) } });
      await res.arrayBuffer();
      if (!res.ok) {
        errors[kind] += 1;
        statuses[`${kind}:${res.status}`] = (statuses[`${kind}:${res.status}`] ?? 0) + 1;
      } else times[kind].push(performance.now() - t0);
    } catch {
      errors[kind] += 1;
    }
    await maybeHidePair(hides, BASE, member, `studio/designs/${pick(designIds)}`);
  }
}

await Promise.all(Array.from({ length: CLIENTS }, client));
console.log(
  JSON.stringify(
    {
      clients: CLIENTS,
      seconds: SECONDS,
      materials: materials.length,
      colours: colours.length,
      categories: cats.length,
      members: members.length,
      requests_per_second: Math.round(
        Object.keys(times).reduce((n, k) => n + times[k].length + errors[k], 0) / SECONDS,
      ),
      ...summary(times, errors),
      hides: hides.summary().kinds,
      error_statuses: statuses,
    },
    null,
    2,
  ),
);
