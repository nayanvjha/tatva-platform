import type { Sql } from 'postgres';

/**
 * J-49 collections schedule (G-06 task 3), every 15 minutes on the maintenance queue (TD-15: that
 * queue is crowded; G-26 may move it). In one transaction per collection, claimed with
 * `FOR UPDATE SKIP LOCKED` so two workers never act on the same row:
 * 1. a `scheduled` collection whose `published_at` has come goes `live`;
 * 2. a `live` or `scheduled` collection whose `unpublished_at` has come goes `unpublished`;
 * 3. a `live` collection that fell below the thin-page rule (an expired licence hid items) goes
 *    `unpublished`, so the public never sees a near-empty page.
 * Each change writes a system audit row with the reason. A second run finds nothing to do.
 */
export const COLLECTIONS_SCHEDULE_JOB = 'collections-schedule';

export interface CollectionsScheduleResult {
  published: number;
  unpublished: number;
  thin: number;
}

async function minLive(sql: Sql): Promise<number> {
  const [r] = await sql<
    { value: unknown }[]
  >`SELECT value FROM settings WHERE key = 'collections.min_live_items'`;
  const n = Number(r?.value);
  return Number.isInteger(n) && n > 0 ? n : 12;
}

export async function runCollectionsSchedule(
  sql: Sql,
  now = new Date(),
): Promise<CollectionsScheduleResult> {
  const at = now.toISOString();
  const min = await minLive(sql);
  const result: CollectionsScheduleResult = { published: 0, unpublished: 0, thin: 0 };
  const move = async (
    pick: (tx: Sql) => Promise<{ id: string }[]>,
    to: 'live' | 'unpublished',
    action: string,
    reason: string,
    key: keyof CollectionsScheduleResult,
  ) => {
    await sql.begin(async (tx) => {
      const due = await pick(tx as unknown as Sql);
      for (const { id } of due) {
        if (to === 'live') await tx`UPDATE collections SET status = 'live' WHERE id = ${id}`;
        else
          await tx`UPDATE collections SET status = 'unpublished', unpublished_at = coalesce(unpublished_at, ${at}::timestamptz) WHERE id = ${id}`;
        await tx`
          INSERT INTO audit_log (actor_type, action, entity_type, entity_id, after, reason)
          VALUES ('system', ${action}, 'collection', ${id}, ${JSON.stringify({ status: to })}::jsonb, ${reason})`;
        result[key] += 1;
      }
    });
  };
  await move(
    (tx) => tx<{ id: string }[]>`
      SELECT id FROM collections WHERE status = 'scheduled' AND published_at <= ${at}::timestamptz
         AND (unpublished_at IS NULL OR unpublished_at > ${at}::timestamptz)
       ORDER BY id FOR UPDATE SKIP LOCKED`,
    'live',
    'collections.publish',
    'Scheduled publish time reached (J-49)',
    'published',
  );
  await move(
    (tx) => tx<{ id: string }[]>`
      SELECT id FROM collections WHERE status IN ('live', 'scheduled') AND unpublished_at <= ${at}::timestamptz
       ORDER BY id FOR UPDATE SKIP LOCKED`,
    'unpublished',
    'collections.unpublish',
    'Scheduled unpublish time reached (J-49)',
    'unpublished',
  );
  await move(
    (tx) => tx<{ id: string }[]>`
      SELECT c.id FROM collections c WHERE c.status = 'live'
         AND (c.starts_at IS NULL OR c.starts_at <= ${at}::timestamptz)
         -- 0085: counted by the licence rules only; a picture still being processed takes nothing down.
         AND (SELECT count(*) FROM collection_items_listed v WHERE v.collection_id = c.id) < ${min}
       ORDER BY c.id FOR UPDATE OF c SKIP LOCKED`,
    'unpublished',
    'collections.unpublish',
    'Fewer live items than the thin-page rule after licences expired (J-49)',
    'thin',
  );
  return result;
}
