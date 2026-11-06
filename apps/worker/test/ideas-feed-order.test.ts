import { createTempDatabase } from '@tatva/db/testing';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  IDEAS_FEED_ORDER_JOB,
  requestFeedOrderRefresh,
  runIdeasFeedOrder,
} from '../src/jobs/ideas-feed-order';

/** J-23 Ideas feed order keys (TC14.3, D-TC-106): refresh, switch, failure and debounce. */
type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
let n = 0;

/** One eligible photo: an active verified professional, a published project, a clean file. */
async function photo(publishedAt: string): Promise<string> {
  n += 1;
  const [cat] = await temp.sql<{ id: string }[]>`
    SELECT id FROM categories WHERE status = 'active' ORDER BY sort_order LIMIT 1`;
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role)
    VALUES (${`+9190380${String(n).padStart(5, '0')}`}, 'Order Pro', 'active', 'professional')
    RETURNING id`;
  const [pr] = await temp.sql<{ id: string }[]>`
    INSERT INTO professionals (user_id, slug, display_name, primary_category_id, verification_status, verified_at)
    VALUES (${u!.id}, ${`order-pro-${n}`}, 'Order Pro', ${cat!.id}, 'verified', now()) RETURNING id`;
  const [f] = await temp.sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status, exif_stripped,
                       moderation_status, variants)
    VALUES (${u!.id}, 'portfolio', ${`files/order-${n}/original.jpg`}, 'image/jpeg', 1000, 'clean', true,
            'approved', '{}'::jsonb)
    RETURNING id`;
  const [pp] = await temp.sql<{ id: string }[]>`
    INSERT INTO portfolio_projects (professional_id, title, category_id, status, rights_confirmed_at, published_at)
    VALUES (${pr!.id}, 'Order project', ${cat!.id}, 'published', now(), ${publishedAt}::timestamptz)
    RETURNING id`;
  const [pi] = await temp.sql<{ id: string }[]>`
    INSERT INTO portfolio_images (project_id, file_id) VALUES (${pp!.id}, ${f!.id}) RETURNING id`;
  return pi!.id;
}

const setOrder = (enabled: boolean) =>
  temp.sql`UPDATE settings SET value = ${JSON.stringify({ enabled, refresh_seconds: 300 })}::jsonb
            WHERE key = 'ideas.feed_order'`;
const inSet = async () =>
  (await temp.sql<{ idea_id: string }[]>`SELECT idea_id FROM ideas_feed_order`).map(
    (r) => r.idea_id,
  );

beforeAll(async () => {
  temp = await createTempDatabase();
});
afterAll(async () => {
  await temp?.drop();
});

describe('J-23 ideas feed order (TC14.3)', () => {
  it('skips the refresh while the switch is off', async () => {
    await setOrder(false);
    const id = await photo('2026-10-01T10:00:00Z');
    expect(await runIdeasFeedOrder(temp.sql)).toEqual({ refreshed: false, rows: 0, ms: 0 });
    expect(await inSet()).not.toContain(id);
  });

  it('refreshes the order keys from the ideas view while on', async () => {
    await setOrder(true);
    const id = await photo('2026-10-02T10:00:00Z');
    const result = await runIdeasFeedOrder(temp.sql);
    expect(result.refreshed).toBe(true);
    expect(await inSet()).toContain(id);
    const [same] = await temp.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM (
        SELECT idea_id, project_id, professional_id, is_main, pro_newest, published_at FROM ideas
        EXCEPT SELECT idea_id, project_id, professional_id, is_main, pro_newest, published_at FROM ideas_feed_order
      ) d`;
    expect(same!.n).toBe(0);
    expect(result.rows).toBe((await inSet()).length);
  });

  it('keeps the last set when a refresh fails', async () => {
    await setOrder(true);
    const before = await inSet();
    await temp.sql`ALTER FUNCTION refresh_ideas_feed_order() RENAME TO refresh_ideas_feed_order_off`;
    try {
      await photo('2026-10-03T10:00:00Z');
      await expect(runIdeasFeedOrder(temp.sql)).rejects.toThrow(/refresh_ideas_feed_order/);
      expect(await inSet()).toEqual(before);
    } finally {
      await temp.sql`ALTER FUNCTION refresh_ideas_feed_order_off() RENAME TO refresh_ideas_feed_order`;
    }
    expect((await runIdeasFeedOrder(temp.sql)).refreshed).toBe(true);
    expect((await inSet()).length).toBe(before.length + 1);
  });

  it('debounces on-demand requests to one pending job', async () => {
    const connection = new Redis(`${process.env.TEST_VALKEY_URL ?? 'redis://127.0.0.1:6380'}/12`, {
      maxRetriesPerRequest: null,
    });
    const queue = new Queue(`j23-test-${Date.now()}`, { connection });
    try {
      await requestFeedOrderRefresh(queue);
      await requestFeedOrderRefresh(queue);
      await requestFeedOrderRefresh(queue);
      const delayed = await queue.getDelayed();
      expect(delayed.map((j) => j.name)).toEqual([IDEAS_FEED_ORDER_JOB]);
    } finally {
      await queue.obliterate({ force: true });
      await queue.close();
      connection.disconnect();
    }
  });
});
