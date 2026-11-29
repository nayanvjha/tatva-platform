import { randomUUID } from 'node:crypto';
import { LIBRARY_HOLDER_USER_ID } from '@tatva/db';
import { createTempDatabase } from '@tatva/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runCollectionsSchedule } from '../src/content/collections-schedule';

/**
 * G-06 J-49: scheduled collections publish and unpublish on time (the clock is passed in), a live
 * collection below the thin-page rule comes down, each with a system audit row, and a second run
 * changes nothing.
 */
type Temp = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: Temp;
let staff: string;
const T0 = new Date('2026-12-01T06:00:00.000Z');
const plus = (min: number) => new Date(T0.getTime() + min * 60_000).toISOString();

beforeAll(async () => {
  temp = await createTempDatabase();
  const [s] = await temp.sql<{ id: string }[]>`
    INSERT INTO staff (email, name, role) VALUES ('sched@example.test', 'Sched', 'ops') RETURNING id`;
  staff = s!.id;
  await temp.sql`UPDATE settings SET value = '2'::jsonb WHERE key = 'collections.min_live_items'`;
});
afterAll(async () => {
  await temp?.drop();
});

async function libraryItem(collection: string) {
  const [src] = await temp.sql<{ id: string }[]>`
    INSERT INTO content_sources (channel, name) VALUES ('tatva_editorial', ${`S ${randomUUID()}`}) RETURNING id`;
  const [lic] = await temp.sql<{ id: string }[]>`
    INSERT INTO content_licences (source_id, licence_type, rights_holder, allowed_commercial, allowed_edit,
                                  attribution_required, attribution_text, starts_at, review_due_at)
    VALUES (${src!.id}, 'tatva-assignment', 'Tatva', true, false, true, 'Tatva', now() - interval '1 day',
            now() + interval '100 days') RETURNING id`;
  const f = randomUUID();
  await temp.sql`
    INSERT INTO files (id, owner_user_id, purpose, storage_key, mime, size_bytes, scan_status, moderation_status,
                       exif_stripped, upload_completed_at, source_kind, rights, variants)
    VALUES (${f}, ${LIBRARY_HOLDER_USER_ID}, 'library_asset', ${`k/${f}`}, 'image/jpeg', 1, 'clean', 'approved', true, now(),
            'tatva_owned', '{"licence_id":"tatva-assignment"}'::jsonb,
            ${JSON.stringify({ display: `k/${f}/display` })}::jsonb)`;
  const [d] = await temp.sql<{ id: string }[]>`
    INSERT INTO studio_designs (source_kind, file_id, category_id, title, attribution, status, published_at)
    VALUES ('licensed', ${f}, (SELECT id FROM studio_categories WHERE slug = 'dining'), 'A dining room',
            '{"label":"tatva_editorial"}'::jsonb, 'published', now()) RETURNING id`;
  const [a] = await temp.sql<{ id: string }[]>`
    INSERT INTO library_assets (status, source_id, licence_id, file_id, title, category_id, checklist, studio_design_id, published_at)
    VALUES ('published', ${src!.id}, ${lic!.id}, ${f}, 'A dining room', (SELECT id FROM studio_categories WHERE slug = 'dining'),
            '{}'::jsonb, ${d!.id}, now()) RETURNING id`;
  await temp.sql`
    INSERT INTO collection_items (collection_id, studio_design_id, position, added_by_staff_id)
    VALUES (${collection}, ${d!.id}, 0, ${staff})`;
  return { asset: a!.id };
}

const status = async (id: string) =>
  (await temp.sql<{ status: string }[]>`SELECT status FROM collections WHERE id = ${id}`)[0]!
    .status;
const audits = async (id: string) =>
  temp.sql<{ action: string; actor_type: string; reason: string }[]>`
    SELECT action, actor_type, reason FROM audit_log WHERE entity_id = ${id} ORDER BY id`;

describe('J-49 collections schedule', () => {
  it('publishes at published_at and unpublishes at unpublished_at, with system audit rows', async () => {
    const [c] = await temp.sql<{ id: string }[]>`
      INSERT INTO collections (slug, title, status, published_at, unpublished_at, created_by_staff_id)
      VALUES ('monsoon', 'Monsoon homes', 'scheduled', ${plus(10)}, ${plus(60)}, ${staff}) RETURNING id`;
    await libraryItem(c!.id);
    await libraryItem(c!.id);
    expect(await runCollectionsSchedule(temp.sql, new Date(plus(5)))).toEqual({
      published: 0,
      unpublished: 0,
      thin: 0,
    });
    expect(await status(c!.id)).toBe('scheduled');
    expect((await runCollectionsSchedule(temp.sql, new Date(plus(11)))).published).toBe(1);
    expect(await status(c!.id)).toBe('live');
    expect((await runCollectionsSchedule(temp.sql, new Date(plus(61)))).unpublished).toBe(1);
    expect(await status(c!.id)).toBe('unpublished');
    expect((await audits(c!.id)).map((a) => [a.action, a.actor_type])).toEqual([
      ['collections.publish', 'system'],
      ['collections.unpublish', 'system'],
    ]);
    expect(await runCollectionsSchedule(temp.sql, new Date(plus(120)))).toEqual({
      published: 0,
      unpublished: 0,
      thin: 0,
    });
  });

  it('takes down a live collection that fell below the thin-page rule when a licence expired', async () => {
    const [c] = await temp.sql<{ id: string }[]>`
      INSERT INTO collections (slug, title, status, published_at, created_by_staff_id)
      VALUES ('dining-rooms', 'Dining rooms', 'live', now(), ${staff}) RETURNING id`;
    const a = await libraryItem(c!.id);
    await libraryItem(c!.id);
    expect((await runCollectionsSchedule(temp.sql)).thin).toBe(0);
    await temp.sql`UPDATE library_assets SET expires_at = now() - interval '1 minute' WHERE id = ${a.asset}`;
    expect((await runCollectionsSchedule(temp.sql)).thin).toBe(1);
    expect(await status(c!.id)).toBe('unpublished');
    expect((await audits(c!.id))[0]!.reason).toContain('thin-page rule');
  });

  it('0085: keeps a live collection whose pictures are still being processed', async () => {
    const [c] = await temp.sql<{ id: string }[]>`
      INSERT INTO collections (slug, title, status, published_at, created_by_staff_id)
      VALUES ('processing-rooms', 'Processing rooms', 'live', now(), ${staff}) RETURNING id`;
    await libraryItem(c!.id);
    await libraryItem(c!.id);
    // Both pictures lose their display variant (as before J-12 has made it): hidden from the public,
    // but the licence rules still hold, so J-49 takes nothing down.
    await temp.sql`
      UPDATE files SET variants = '{}'::jsonb
       WHERE id IN (SELECT file_id FROM collection_items_visible WHERE collection_id = ${c!.id})`;
    const [row] = await temp.sql<
      { n: number }[]
    >`SELECT count(*)::int AS n FROM collection_items_visible WHERE collection_id = ${c!.id}`;
    expect(row!.n).toBe(0);
    expect((await runCollectionsSchedule(temp.sql)).thin).toBe(0);
    expect(await status(c!.id)).toBe('live');
  });

  it('leaves a seasonal collection alone before its season starts', async () => {
    const [c] = await temp.sql<{ id: string }[]>`
      INSERT INTO collections (slug, title, kind, status, published_at, starts_at, ends_at, created_by_staff_id)
      VALUES ('diwali', 'Diwali lighting', 'seasonal', 'live', now(), now() + interval '5 days', now() + interval '20 days', ${staff})
      RETURNING id`;
    await runCollectionsSchedule(temp.sql);
    expect(await status(c!.id)).toBe('live');
  });
});
