// TC14.1 (D-TC-105, phase step 6): EXPLAIN (ANALYZE, BUFFERS) for the statements behind GET /canvas/feed
// and GET /ideas on a LOCAL load database: the feed page for a guest, a signed-in member with 50 "Not for
// me" rows, the same member with prefs=2 (rooms, styles, materials and colour families, as
// InterestsService.scopeFor builds the scope), a studio_category page and page 3 by keyset; then the
// one-lookup design swap the canvas feed adds. The statements are compiled from the API build
// (apps/api/dist), so the plans are the real queries; the transaction setting is the one the service
// sets (FEED_WORK_MEM). TC14.3 adds the J-23 order-key pages (`feedOrderQuery`) when the build has them.
// Run from the repository root after `pnpm --filter @tatva/api build`:
//   node infra/load/explain-canvas-feed.mjs postgres://postgres@127.0.0.1:5433/tatva_tc14load > infra/load/explain-canvas-feed.txt
import { createRequire } from 'node:module';
import { resolve } from 'node:path';

const require = createRequire(resolve('apps/api/package.json'));
require('reflect-metadata');
const postgres = require('postgres');
const { PgDialect } = require('drizzle-orm/pg-core');
const q = require(resolve('apps/api/dist/modules/ideas/ideas.query.js'));
const sq = require(resolve('apps/api/dist/modules/studio/studio.query.js'));

const url = process.argv[2] ?? 'postgres://postgres@127.0.0.1:5433/tatva_tc14load';
const sql = postgres(url, { max: 1 });
const dialect = new PgDialect();
const none = { rooms: [], styles: [], category: null, localities: [], pairsOnly: false };
const workMem = dialect.sqlToQuery(q.FEED_WORK_MEM).sql;

// The first load member (seed-tc14.sql): hides, rooms, styles and interests.
const [member] = await sql`
  SELECT u.id, hp.preferred_room_types::text[] AS rooms, hp.preferred_style_ids::text[] AS styles,
         (SELECT count(*) FROM studio_hidden h WHERE h.user_id = u.id)::int AS hidden
    FROM users u JOIN homeowner_profiles hp ON hp.user_id = u.id
   WHERE u.phone = '+917100000001'`;
const tags = await sql`
  SELECT axis::text AS axis, key FROM user_interests WHERE user_id = ${member.id} AND source = 'chosen'`;
const [facets] = await sql`SELECT value FROM settings WHERE key = 'studio.facets'`;
const scope = {
  room_types: [...member.rooms].sort(),
  style_ids: [...member.styles].sort(),
  interests: {
    material_ids: tags
      .filter((t) => t.axis === 'material')
      .map((t) => t.key)
      .sort(),
    colour_family_ids: tags
      .filter((t) => t.axis === 'colour_family')
      .map((t) => t.key)
      .sort(),
    colour_min_share: facets.value.colour_derived ? facets.value.colour_min_share : null,
  },
};
const [cat] = await sql`
  SELECT slug::text AS slug FROM studio_categories WHERE status = 'active' ORDER BY sort_order LIMIT 1`;

const run = async (fragment, prefix = '') => {
  const { sql: text, params } = dialect.sqlToQuery(fragment);
  return sql.begin(async (tx) => {
    await tx.unsafe(workMem);
    return tx.unsafe(`${prefix}${text}`, params);
  });
};
// Page 3 starts after row 40 of the guest order.
const first40 = await run(q.feedQuery(none, null, null, 39));
const r40 = first40[39];
const after = {
  isMain: r40.is_main,
  proNewest: r40.pro_newest_k,
  publishedAt: r40.published_k,
  id: r40.idea_id,
};
const page1 = await run(q.feedQuery(none, null, null, 20));

const cases = [
  ['feed page 1, guest', q.feedQuery(none, null, null, 20)],
  [`feed page 1, member with ${member.hidden} hides`, q.feedQuery(none, member.id, null, 20)],
  ['feed page 1, member with prefs=2', q.feedQuery(none, member.id, null, 20, scope)],
  [
    `feed page 1, guest, studio_category=${cat.slug}`,
    q.feedQuery({ ...none, studioCategory: cat.slug }, null, null, 20),
  ],
  ['feed page 3 (keyset after row 40), guest', q.feedQuery(none, null, after, 20)],
  [
    'canvas design swap (designsForPhotosQuery, 21 photos)',
    sq.designsForPhotosQuery(page1.map((r) => r.idea_id)),
  ],
];

// TC14.3 J-23: the same pages from the materialised order keys (0035), when the build has them.
if (q.feedOrderQuery) {
  cases.push(
    ['J-23 set: feed page 1, guest', q.feedOrderQuery(none, null, null, 20)],
    [
      `J-23 set: feed page 1, member with ${member.hidden} hides`,
      q.feedOrderQuery(none, member.id, null, 20),
    ],
    [
      'J-23 set: feed page 1, member with prefs=2',
      q.feedOrderQuery(none, member.id, null, 20, scope),
    ],
    [
      `J-23 set: feed page 1, guest, studio_category=${cat.slug}`,
      q.feedOrderQuery({ ...none, studioCategory: cat.slug }, null, null, 20),
    ],
    [
      'J-23 set: feed page 1, guest, room=pooja',
      q.feedOrderQuery({ ...none, rooms: ['pooja'] }, null, null, 20),
    ],
    ['J-23 set: feed page 3 (keyset after row 40), guest', q.feedOrderQuery(none, null, after, 20)],
  );
}

for (const [title, fragment] of cases) {
  const plan = await run(fragment, 'EXPLAIN (ANALYZE, BUFFERS) ');
  console.log(`=== ${title}`);
  for (const row of plan) console.log(row['QUERY PLAN']);
  console.log();
}
await sql.end();
