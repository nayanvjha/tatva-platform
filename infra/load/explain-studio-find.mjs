// TC4.6 (TC4-PLAN T22, X-4): EXPLAIN (ANALYZE, BUFFERS) for the shipped POST /studio/find SQL, the
// GET /studio/feed?category= page query and the candidate ST-04 style count query, on a LOCAL load
// database. The find and feed statements are compiled from the API build (apps/api/dist), so the plans
// are the real queries; the transaction settings are the ones the service sets (statement timeout,
// work_mem 8MB, trigram thresholds from `ideas.search`).
// Run from the repository root after `pnpm --filter @tatva/api build`:
//   node infra/load/explain-studio-find.mjs postgres://postgres@127.0.0.1:5433/tatva_tc4load > infra/load/explain-studio-find.txt
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const require = createRequire(resolve('apps/api/package.json'));
require('reflect-metadata');
const postgres = require('postgres');
const { PgDialect } = require('drizzle-orm/pg-core');
const q = require(resolve('apps/api/dist/modules/studio/studio.query.js'));
const { facetPredicate } = require(resolve('apps/api/dist/modules/studio/facets.query.js'));
const { LibraryReader } = require(resolve('apps/api/dist/modules/library/library-reader.js'));
const { styleCountsQuery } = await import(resolve('infra/load/style-counts.mjs'));

const url = process.argv[2] ?? 'postgres://postgres@127.0.0.1:5433/tatva_tc4load';
const sql = postgres(url, { max: 1 });
const dialect = new PgDialect();
const library = new LibraryReader(null, null);

const tagId = async (kind, slug) =>
  (await sql`SELECT id FROM tags WHERE kind = ${kind} AND slug = ${slug}`)[0].id;
const [cfg] = await sql`SELECT value FROM settings WHERE key = 'ideas.search'`;
const [facetCfg] = await sql`SELECT value FROM settings WHERE key = 'studio.facets'`;
const oak = await tagId('material', 'oak');
const beige = await tagId('colour_family', 'beige');

const none = { category: null, rooms: [], styles: [], trade: null, localities: [] };
const materialFacet = { material: { tagIds: [oak], words: [] }, colour: null };
const colourFacet = {
  material: null,
  colour: { tagIds: [beige], minShare: facetCfg.value.colour_min_share },
};
const lib = (filters, text, facets) =>
  library.search(
    { category: filters.category, rooms: filters.rooms },
    text,
    facets ? (file, column) => facetPredicate(facets, file, column) : null,
  );
const find = (filters, text, facets = null) =>
  q.studioFindQuery(filters, null, lib(filters, text, facets), text, null, 20, facets);

const living = { ...none, rooms: ['living'] };
const cases = [
  ['find chip-only (room living, widened)', find(living, ''), false],
  [
    'find chip-only (room living + style japandi; library branch off)',
    q.studioFindQuery({ ...living, styles: ['japandi'] }, null, null, '', null, 20, null),
    false,
  ],
  ['find text ("warm wooden")', find(none, 'warm wooden'), true],
  ['find text ("teak")', find(none, 'teak'), true],
  [
    'find chips + material facet (room living, material oak)',
    find(living, '', materialFacet),
    false,
  ],
  [
    'find chips + derived colour facet (room living, colour beige, measured share >= floor)',
    find(living, '', colourFacet),
    false,
  ],
  [
    'GET /studio/feed?category=pooja-corners (page query)',
    q.studioMixedPageQuery(
      { category: 'pooja-corners', rooms: [], styles: [] },
      null,
      library.candidates({ category: 'pooja-corners', rooms: [] }),
      null,
      20,
    ),
    false,
  ],
];

const run = async (title, text, params, trigram) => {
  const plan = await sql.begin(async (tx) => {
    await tx`SELECT set_config('statement_timeout', ${String(cfg.value.statement_timeout_ms)}, true)`;
    await tx`SET LOCAL work_mem = '8MB'`;
    if (trigram) {
      await tx`SELECT set_config('pg_trgm.word_similarity_threshold', ${String(cfg.value.word_similarity_threshold)}, true),
                      set_config('pg_trgm.similarity_threshold', ${String(cfg.value.similarity_threshold)}, true)`;
    }
    return tx.unsafe(`EXPLAIN (ANALYZE, BUFFERS) ${text}`, params);
  });
  console.log(`=== ${title}`);
  for (const row of plan) console.log(row['QUERY PLAN']);
  console.log();
};

for (const [title, fragment, trigram] of cases) {
  const { sql: text, params } = dialect.sqlToQuery(fragment);
  await run(title, text, params, trigram);
}
// The facet EXISTS alone, as the planner sees it with a tag filter first (X-4).
await run(
  'facet EXISTS probe (files with a visible oak row among eligible photos)',
  `SELECT count(*) FROM ideas_eligible i
    WHERE EXISTS (SELECT 1 FROM file_tags ft WHERE ft.file_id = i.file_id AND ft.tag_id IN ($1::uuid)
                    AND ft.source <> 'model_suggested')`,
  [oak],
  false,
);
await run(
  'ST-04 style counts, capped (pooja-corners, not shipped unless under 50 ms p95)',
  styleCountsQuery,
  ['pooja-corners'],
  false,
);
await sql.end();
