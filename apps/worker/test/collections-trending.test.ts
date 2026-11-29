import { randomUUID } from 'node:crypto';
import { LIBRARY_HOLDER_USER_ID } from '@tatva/db';
import { createTempDatabase } from '@tatva/db/testing';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runCollectionsTrending, TRENDING_KEY } from '../src/content/collections-trending';

/** G-07 J-54: nothing below the activity threshold; a ranking from real views and saves above it. */
type Temp = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: Temp;
let valkey: Redis;
let staff: string;
let collection: string;
const designs: string[] = [];

beforeAll(async () => {
  temp = await createTempDatabase();
  valkey = new Redis(`${process.env.TEST_VALKEY_URL ?? 'redis://127.0.0.1:6380'}/14`);
  await valkey.flushdb();
  await temp.sql`UPDATE settings SET value = '{"window_days":14,"min_activity":6,"min_items":2}'::jsonb WHERE key = 'collections.trending'`;
  const [s] = await temp.sql<
    { id: string }[]
  >`INSERT INTO staff (email, name, role) VALUES ('t@example.test', 'T', 'ops') RETURNING id`;
  staff = s!.id;
  const [c] = await temp.sql<{ id: string }[]>`
    INSERT INTO collections (slug, title, status, published_at, created_by_staff_id) VALUES ('t', 'Trending test', 'live', now(), ${staff}) RETURNING id`;
  collection = c!.id;
  const [src] = await temp.sql<
    { id: string }[]
  >`INSERT INTO content_sources (channel, name) VALUES ('tatva_editorial', 'Trend') RETURNING id`;
  const [lic] = await temp.sql<{ id: string }[]>`
    INSERT INTO content_licences (source_id, licence_type, rights_holder, allowed_commercial, allowed_edit, attribution_required,
                                  attribution_text, starts_at, review_due_at)
    VALUES (${src!.id}, 'tatva-assignment', 'Tatva', true, false, true, 'Tatva', now() - interval '1 day', now() + interval '99 days') RETURNING id`;
  for (let i = 0; i < 3; i++) {
    const f = randomUUID();
    await temp.sql`
      INSERT INTO files (id, owner_user_id, purpose, storage_key, mime, size_bytes, scan_status, moderation_status, exif_stripped,
                         upload_completed_at, source_kind, rights, variants)
      VALUES (${f}, ${LIBRARY_HOLDER_USER_ID}, 'library_asset', ${`k/${f}`}, 'image/jpeg', 1, 'clean', 'approved', true, now(),
              'tatva_owned', '{"licence_id":"tatva-assignment"}'::jsonb,
              ${JSON.stringify({ display: `k/${f}/display` })}::jsonb)`;
    const [d] = await temp.sql<{ id: string }[]>`
      INSERT INTO studio_designs (source_kind, file_id, category_id, title, attribution, status, published_at)
      VALUES ('licensed', ${f}, (SELECT id FROM studio_categories WHERE slug = 'bedrooms'), ${`Bedroom ${i}`}, '{"label":"x"}'::jsonb,
              'published', now()) RETURNING id`;
    await temp.sql`
      INSERT INTO library_assets (status, source_id, licence_id, file_id, title, category_id, checklist, studio_design_id, published_at)
      VALUES ('published', ${src!.id}, ${lic!.id}, ${f}, ${`Bedroom ${i}`}, (SELECT id FROM studio_categories WHERE slug = 'bedrooms'),
              '{}'::jsonb, ${d!.id}, now())`;
    await temp.sql`INSERT INTO collection_items (collection_id, studio_design_id, position, added_by_staff_id) VALUES (${collection}, ${d!.id}, ${i}, ${staff})`;
    designs.push(d!.id);
  }
});
afterAll(async () => {
  await valkey?.quit();
  await temp?.drop();
});

const view = (design: string, n: number, daysAgo = 0) =>
  temp.sql`INSERT INTO design_views (design_id, viewer_key, day)
           VALUES (${design}, ${`a:${String(n).padStart(64, '0')}`}, current_date - ${daysAgo}::int)`;

describe('J-54 collections trending', () => {
  it('writes nothing below the threshold, then ranks by views and saves', async () => {
    await view(designs[0]!, 1);
    await view(designs[1]!, 2);
    expect(await runCollectionsTrending(temp.sql, valkey)).toMatchObject({
      activity: 2,
      written: false,
    });
    expect(await valkey.get(TRENDING_KEY)).toBeNull();
    for (let n = 3; n < 7; n++) await view(designs[1]!, n);
    const [u] = await temp.sql<
      { id: string }[]
    >`INSERT INTO users (phone) VALUES ('+919776088001') RETURNING id`;
    const [b] = await temp.sql<
      { id: string }[]
    >`INSERT INTO boards (owner_user_id, name) VALUES (${u!.id}, 'B') RETURNING id`;
    await temp.sql`INSERT INTO board_items (board_id, kind, studio_design_id, added_by_user_id) VALUES (${b!.id}, 'library_design', ${designs[0]!}, ${u!.id})`;
    const r = await runCollectionsTrending(temp.sql, valkey);
    expect(r).toMatchObject({ activity: 7, ranked: 2, written: true });
    expect(JSON.parse((await valkey.get(TRENDING_KEY))!)).toEqual([designs[1], designs[0]]);
  });

  it('ignores views outside the window and prunes rows older than 30 days', async () => {
    await view(designs[2]!, 90, 20);
    await view(designs[2]!, 91, 40);
    const r = await runCollectionsTrending(temp.sql, valkey);
    expect(r.pruned).toBe(1);
    expect(JSON.parse((await valkey.get(TRENDING_KEY))!)).not.toContain(designs[2]);
  });
});
