// MB-7-T12 preference-profile rating round generator (prompt 08 section 5.5). For each profile in
// apps/api/test/ideas/eval/feed-prefs-v1.json it runs the shipped feed SQL with the profile as the
// scope (compiled from the API build, guest viewer, no widening) and writes the first 20 idea ids as
// pairs.csv in the related-round layout (seed_id is the profile id), two blank rating sheets, and
// M-07 (distinct professionals in the 20) per profile. Score with scripts/ideas-related-score.mjs.
// Run from the repository root after `pnpm --filter @tatva/api build`:
//   node scripts/ideas-feed-prefs-round.mjs <DATABASE_URL> <outDir>
// The database must be a read replica or a local copy; the script only reads.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

const require = createRequire(resolve('apps/api/package.json'));
const postgres = require('postgres');
const { PgDialect } = require('drizzle-orm/pg-core');
const { feedQuery } = require(resolve('apps/api/dist/modules/ideas/ideas.query.js'));

const [url, outDir] = process.argv.slice(2);
if (!url || !outDir) {
  console.error('usage: node scripts/ideas-feed-prefs-round.mjs <DATABASE_URL> <outDir>');
  process.exit(2);
}
const set = JSON.parse(readFileSync('apps/api/test/ideas/eval/feed-prefs-v1.json', 'utf8'));
const sql = postgres(url, { max: 1 });
const dialect = new PgDialect();
const TILES = 20;
const NONE = { rooms: [], styles: [], category: null, localities: [], pairsOnly: false };

const styles = new Map(
  (await sql`SELECT slug, id::text AS id FROM styles WHERE status = 'active'`).map((s) => [
    s.slug,
    s.id,
  ]),
);
const lines = ['seed_id,seed_room,related_id,tier,rank'];
const blank = ['seed_id,related_id,score'];
const profiles = [];
for (const p of set.profiles) {
  const style_ids = p.styles
    .map((slug) => styles.get(slug))
    .filter(Boolean)
    .sort();
  const scope = { room_types: [...p.room_types].sort(), style_ids };
  const { sql: text, params } = dialect.sqlToQuery(feedQuery(NONE, null, null, TILES, scope));
  const rows = (await sql.unsafe(text, params)).slice(0, TILES);
  rows.forEach((r, i) => {
    lines.push(`${p.id},${p.room_types.join('+')},${r.idea_id},feed,${i + 1}`);
    blank.push(`${p.id},${r.idea_id},`);
  });
  profiles.push({
    id: p.id,
    tiles: rows.length,
    styles_resolved: style_ids.length,
    styles_wanted: p.styles.length,
    m07_distinct_professionals: new Set(rows.map((r) => r.professional_id)).size,
    total_in_scope: Number(rows[0]?.total ?? 0),
  });
}
mkdirSync(outDir, { recursive: true });
writeFileSync(join(outDir, 'pairs.csv'), `${lines.join('\n')}\n`);
writeFileSync(join(outDir, 'rater-A.csv'), `${blank.join('\n')}\n`);
writeFileSync(join(outDir, 'rater-B.csv'), `${blank.join('\n')}\n`);
writeFileSync(
  join(outDir, 'profiles.json'),
  `${JSON.stringify({ set: set.set, profiles }, null, 2)}\n`,
);
console.log(JSON.stringify({ profiles: profiles.length, pairs: lines.length - 1 }));
await sql.end();
