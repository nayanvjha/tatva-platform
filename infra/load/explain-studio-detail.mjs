// TC5.5 (TC5-PLAN section 5.3, T16): EXPLAIN (ANALYZE, BUFFERS) for the reads behind the three ST-02
// detail routes on a LOCAL load database: `studioSameMakerQuery` for the maker with the most designs
// and for a maker with one design, plus the small reads `GET .../attribution` and `GET .../community`
// add (`studioDesignKindQuery`, `studioSavedQuery`) and the detail query all three start from. The
// statements are compiled from the API build (apps/api/dist), so the plans are the real queries; the
// transaction setting is the one the service sets (work_mem 8MB).
// Run from the repository root after `pnpm --filter @tatva/api build`:
//   node infra/load/explain-studio-detail.mjs postgres://postgres@127.0.0.1:5433/tatva_tc5load > infra/load/explain-studio-same-maker.txt
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const require = createRequire(resolve('apps/api/package.json'));
require('reflect-metadata');
const postgres = require('postgres');
const { PgDialect } = require('drizzle-orm/pg-core');
const q = require(resolve('apps/api/dist/modules/studio/studio.query.js'));

const url = process.argv[2] ?? 'postgres://postgres@127.0.0.1:5433/tatva_tc5load';
const sql = postgres(url, { max: 1 });
const dialect = new PgDialect();

// One design of the maker with the most designs, and one of a maker with exactly one design.
const makers = await sql`
  WITH m AS (
    SELECT e.professional_id, count(*) AS n, min(d.id::text)::uuid AS design_id
      FROM studio_designs d JOIN ideas_eligible e ON e.idea_id = d.portfolio_image_id
     WHERE d.status = 'published' AND d.source_kind = 'idea'
     GROUP BY e.professional_id)
  (SELECT 'most' AS which, n, design_id FROM m ORDER BY n DESC, professional_id LIMIT 1)
  UNION ALL
  (SELECT 'one', n, design_id FROM m WHERE n = 1 ORDER BY professional_id LIMIT 1)`;
const most = makers.find((m) => m.which === 'most');
const one = makers.find((m) => m.which === 'one');
const [photo] =
  await sql`SELECT portfolio_image_id FROM studio_designs WHERE id = ${most.design_id}`;
const viewer = '00000000-0000-4000-8000-000000000001';
const caps = { perProject: 1, limit: 6 };

const cases = [
  [
    `same-maker, the maker with the most designs (${most.n})`,
    q.studioSameMakerQuery(most.design_id, null, caps),
  ],
  [`same-maker, a maker with one design`, q.studioSameMakerQuery(one.design_id, null, caps)],
  [
    `same-maker, the busiest maker, signed-in viewer (blocks applied)`,
    q.studioSameMakerQuery(most.design_id, viewer, caps),
  ],
  ['detail row (visibleKind, every route)', q.studioDetailQuery(most.design_id, null)],
  ['attribution: studioDesignKindQuery', q.studioDesignKindQuery(most.design_id)],
  ['community: studioSavedQuery', q.studioSavedQuery(viewer, photo.portfolio_image_id)],
];

for (const [title, fragment] of cases) {
  const { sql: text, params } = dialect.sqlToQuery(fragment);
  const plan = await sql.begin(async (tx) => {
    await tx`SET LOCAL work_mem = '8MB'`;
    return tx.unsafe(`EXPLAIN (ANALYZE, BUFFERS) ${text}`, params);
  });
  console.log(`=== ${title}`);
  for (const row of plan) console.log(row['QUERY PLAN']);
  console.log();
}
await sql.end();
