// MB-5-T09: EXPLAIN (ANALYZE, BUFFERS) for the shipped search and related SQL on a LOCAL load database.
// The statements are compiled from the API build (apps/api/dist), so the plans are the real queries.
// Run from the repository root after `pnpm --filter @tatva/api build`:
//   node infra/load/explain-search.mjs postgres://postgres@127.0.0.1:5433/tatva_load > infra/load/explain-search.txt
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const require = createRequire(resolve('apps/api/package.json'));
const postgres = require('postgres');
const { PgDialect } = require('drizzle-orm/pg-core');
const q = require(resolve('apps/api/dist/modules/ideas/ideas.query.js'));

const url = process.argv[2] ?? 'postgres://postgres@127.0.0.1:5433/tatva_load';
const sql = postgres(url, { max: 1 });
const dialect = new PgDialect();
const none = { rooms: [], styles: [], category: null, localities: [], pairsOnly: false };

const [seed] =
  await sql`SELECT idea_id FROM ideas WHERE room_type IS NOT NULL ORDER BY idea_id LIMIT 1`;
const cases = [
  [
    'search chip-only (room kitchen, style japandi)',
    q.searchQuery({ ...none, rooms: ['kitchen'], styles: ['japandi'] }, null, '', null, 20),
  ],
  ['search text-only ("marble storage")', q.searchQuery(none, null, 'marble storage', null, 20)],
  [
    'search mixed (room bedroom + "warm wooden")',
    q.searchQuery({ ...none, rooms: ['bedroom'] }, null, 'warm wooden', null, 20),
  ],
  [
    'related (8, caps 1 and 2)',
    q.relatedQuery(seed.idea_id, null, { perProject: 1, perProfessional: 2, page: 8 }),
  ],
];

for (const [title, fragment] of cases) {
  const { sql: text, params } = dialect.sqlToQuery(fragment);
  const plan = await sql.begin(async (tx) => {
    await tx`SELECT set_config('pg_trgm.word_similarity_threshold', '0.6', true)`;
    await tx`SET LOCAL work_mem = '8MB'`;
    return tx.unsafe(`EXPLAIN (ANALYZE, BUFFERS) ${text}`, params);
  });
  console.log(`=== ${title}`);
  for (const row of plan) console.log(row['QUERY PLAN']);
  console.log();
}
await sql.end();
