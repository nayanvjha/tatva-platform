// MB-5-T14 related-ideas rating round generator (21/12 section 6.2). Picks 30 seed Ideas stratified by
// room type, takes the first 20 related ideas of each with the shipped related SQL (compiled from the
// API build, page widened to 20 for rating only), and writes pairs.csv plus two blank rating sheets.
// Run from the repository root after `pnpm --filter @tatva/api build`:
//   node scripts/ideas-related-round.mjs <DATABASE_URL> <outDir>
// The database must be a read replica or a local copy; the script only reads.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

const require = createRequire(resolve('apps/api/package.json'));
const postgres = require('postgres');
const { PgDialect } = require('drizzle-orm/pg-core');
const { relatedQuery } = require(resolve('apps/api/dist/modules/ideas/ideas.query.js'));

const [url, outDir] = process.argv.slice(2);
if (!url || !outDir) {
  console.error('usage: node scripts/ideas-related-round.mjs <DATABASE_URL> <outDir>');
  process.exit(2);
}
const sql = postgres(url, { max: 1 });
const dialect = new PgDialect();
const SEEDS = 30;

// Stratified by room type: a fixed share per room, the main photo of a project, deterministic order.
const rooms =
  await sql`SELECT room_type::text AS room, count(*)::int AS n FROM ideas WHERE is_main GROUP BY 1 ORDER BY 1`;
const per = Math.max(1, Math.floor(SEEDS / Math.max(1, rooms.length)));
const seeds = [];
for (const r of rooms) {
  const rows =
    r.room === null
      ? await sql`SELECT idea_id, room_type::text AS room FROM ideas WHERE is_main AND room_type IS NULL ORDER BY md5(idea_id::text) LIMIT ${per}`
      : await sql`SELECT idea_id, room_type::text AS room FROM ideas WHERE is_main AND room_type::text = ${r.room} ORDER BY md5(idea_id::text) LIMIT ${per}`;
  seeds.push(...rows);
}
const extra =
  await sql`SELECT idea_id, room_type::text AS room FROM ideas WHERE is_main ORDER BY md5(idea_id::text || 'x') LIMIT ${SEEDS * 2}`;
for (const e of extra) {
  if (seeds.length >= SEEDS) break;
  if (!seeds.some((s) => s.idea_id === e.idea_id)) seeds.push(e);
}
seeds.length = Math.min(seeds.length, SEEDS);

const lines = ['seed_id,seed_room,related_id,tier,rank'];
const blank = ['seed_id,related_id,score'];
for (const s of seeds) {
  const { sql: text, params } = dialect.sqlToQuery(
    relatedQuery(s.idea_id, null, { perProject: 1, perProfessional: 2, page: 20 }),
  );
  const rows = await sql.unsafe(text, params);
  rows.forEach((r, i) => {
    lines.push(`${s.idea_id},${s.room ?? ''},${r.idea_id},${r.tier},${i + 1}`);
    blank.push(`${s.idea_id},${r.idea_id},`);
  });
}
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'pairs.csv'), `${lines.join('\n')}\n`);
writeFileSync(join(outDir, 'rater-A.csv'), `${blank.join('\n')}\n`);
writeFileSync(join(outDir, 'rater-B.csv'), `${blank.join('\n')}\n`);
console.log(JSON.stringify({ seeds: seeds.length, pairs: lines.length - 1, rooms: rooms.length }));
await sql.end();
