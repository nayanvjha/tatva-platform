// TC14.2 (D-TC-106 lever b): EXPLAIN (ANALYZE, BUFFERS) for the Ideas reads changed in TC14.2 on a LOCAL
// load database, plus their row count and a hash of the rows so a before and after run can be compared:
// the Ideas detail (`detailQuery`, guest and member), the visibility check behind "Not for me"
// (`seedVisibleQuery`) and related (`relatedQuery`). Compiled from apps/api/dist with work_mem 8MB.
// Run from the repository root after `pnpm --filter @tatva/api build`:
//   node infra/load/explain-tc14-fixes.mjs postgres://postgres@127.0.0.1:5433/tatva_tc14load full > infra/load/explain-tc14-fixes.txt
// Without `full` it prints one line per statement: execution time, rows and the row hash.
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
const require = createRequire(resolve('apps/api/package.json'));
const postgres = require('postgres');
const { PgDialect } = require('drizzle-orm/pg-core');
const q = require(resolve('apps/api/dist/modules/ideas/ideas.query.js'));
const sql = postgres(process.argv[2] ?? 'postgres://postgres@127.0.0.1:5433/tatva_tc14load', {
  max: 1,
});
const d = new PgDialect();
const [seed] =
  await sql`SELECT idea_id FROM ideas_eligible WHERE room_type IS NOT NULL ORDER BY idea_id LIMIT 1`;
const [m] = await sql`SELECT id FROM users WHERE phone = '+917100000001'`;
const cases = [
  ['detail, guest', q.detailQuery(seed.idea_id, null)],
  ['detail, member', q.detailQuery(seed.idea_id, m.id)],
  ['seed visible (hide check), member', q.seedVisibleQuery(seed.idea_id, m.id)],
  [
    'related, member',
    q.relatedQuery(seed.idea_id, m.id, { perProject: 1, perProfessional: 2, page: 8 }),
  ],
];
for (const [t, f] of cases) {
  const { sql: text, params } = d.sqlToQuery(f);
  const plan = await sql.begin(async (tx) => {
    await tx`SET LOCAL work_mem = '8MB'`;
    return tx.unsafe(`EXPLAIN (ANALYZE, BUFFERS) ${text}`, params);
  });
  const rows = await sql.begin(async (tx) => {
    await tx`SET LOCAL work_mem = '8MB'`;
    return tx.unsafe(text, params);
  });
  console.log(`=== ${t}`);
  if (process.argv[3] === 'full') for (const r of plan) console.log(r['QUERY PLAN']);
  else
    console.log(
      plan.at(-1)['QUERY PLAN'],
      '| rows',
      rows.length,
      '| hash',
      require('node:crypto')
        .createHash('sha1')
        .update(JSON.stringify(rows))
        .digest('hex')
        .slice(0, 12),
    );
}
await sql.end();
