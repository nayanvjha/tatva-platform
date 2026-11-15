import {
  InspirationBands,
  IdeaList,
  LibraryAsset,
  RecentIdeas,
  TrendingIdeas,
  RECENTLY_VIEWED_KEEP,
} from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conversationKit } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * EC-007 inspiration engine: tag filters that never guess (spec 12.2 item 2), a member's recently
 * viewed Ideas (own, newest first, capped, clearable), and Trending (different people, a floor, no
 * padding). Real database, Valkey and the S3 stand-in.
 */
let h: Harness;
let k: ReturnType<typeof conversationKit>;
const IDEAS = '/api/v1/ideas';
const server = () => k.server();

let tagged: { token: string; projectId: string; images: string[] };
let plain: { images: string[] };
const members: { token: string; userId: string }[] = [];

const setting = (key: string, value: unknown) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify(value)}::jsonb WHERE key = ${key}`;
const asUser = (token: string, path: string) => request(server()).get(path).set(bearer(token));
const ids = (list: { id: string }[]) => list.map((i) => i.id);

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 6 });
  k = conversationKit(h, '9878');
  await setting('features.canvas', { enabled: true });
  await h.db
    .sql`UPDATE settings SET value = value || '{"thin_supply_min_per_room":0}' WHERE key = 'ideas.feed'`;
  const a = await k.verifiedPro('Meera Shah');
  const pa = await k.kit.published(a.token, 2, 'Warm 2BHK living');
  tagged = { token: a.token, projectId: pa.id, images: pa.images.map((i) => i.id) };
  const b = await k.verifiedPro('Arjun Rao');
  const pb = await k.kit.published(b.token, 1, 'Untagged kitchen');
  plain = { images: pb.images.map((i) => i.id) };
  for (const name of ['Priya Mehta', 'Asha Verma', 'Ravi Kumar']) {
    members.push(await k.homeowner(name, 'homeowner'));
  }
});
afterAll(async () => {
  await h?.close();
});

describe('inspiration tags (EC-007, spec 12.2 item 2)', () => {
  it('a professional tags a project and reads the tags back', async () => {
    const path = `/api/v1/professionals/me/portfolio-projects/${tagged.projectId}`;
    expect(
      InspirationBands.parse(
        (await asUser(tagged.token, `${path}/inspiration-tags`).expect(200)).body,
      ),
    ).toEqual({ home_type: null, budget: null, room_size: null });
    await request(server())
      .patch(path)
      .set(bearer(tagged.token))
      .send({ home_type_band: '2bhk', budget_band: 'comfort', room_size_band: 'medium' })
      .expect(200);
    expect(
      InspirationBands.parse(
        (await asUser(tagged.token, `${path}/inspiration-tags`).expect(200)).body,
      ),
    ).toEqual({ home_type: '2bhk', budget: 'comfort', room_size: 'medium' });
  });

  it('filters return only tagged Ideas; untagged ones are never guessed in', async () => {
    const all = IdeaList.parse((await request(server()).get(IDEAS).expect(200)).body);
    expect(ids(all.data)).toEqual(expect.arrayContaining([...tagged.images, ...plain.images]));
    for (const q of ['home_type=2bhk', 'budget=comfort', 'room_size=medium']) {
      const page = IdeaList.parse((await request(server()).get(`${IDEAS}?${q}`).expect(200)).body);
      expect(ids(page.data).sort()).toEqual([...tagged.images].sort());
    }
    const none = IdeaList.parse(
      (await request(server()).get(`${IDEAS}?home_type=villa`).expect(200)).body,
    );
    expect(none.data).toEqual([]);
    await request(server()).get(`${IDEAS}?budget=cheap`).expect(400);
  });

  it('clearing a tag takes the project out of the filter', async () => {
    const path = `/api/v1/professionals/me/portfolio-projects/${tagged.projectId}`;
    await request(server())
      .patch(path)
      .set(bearer(tagged.token))
      .send({ budget_band: null })
      .expect(200);
    const page = IdeaList.parse(
      (await request(server()).get(`${IDEAS}?budget=comfort`).expect(200)).body,
    );
    expect(page.data).toEqual([]);
    await request(server())
      .patch(path)
      .set(bearer(tagged.token))
      .send({ budget_band: 'comfort' })
      .expect(200);
  });
});

describe('recently viewed (EC-007)', () => {
  it('records a member opening an Idea, newest first, and never a guest', async () => {
    const me = members[0]!;
    await request(server()).get(`${IDEAS}/${plain.images[0]}`).expect(200);
    await asUser(me.token, `${IDEAS}/${tagged.images[0]}`).expect(200);
    await asUser(me.token, `${IDEAS}/${plain.images[0]}`).expect(200);
    const recent = RecentIdeas.parse(
      (await asUser(me.token, `${IDEAS}/recently-viewed`).expect(200)).body,
    );
    expect(ids(recent.data)).toEqual([plain.images[0], tagged.images[0]]);
    const [guestRows] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM idea_views WHERE user_id NOT IN (SELECT id FROM users)`;
    expect(guestRows?.n).toBe(0);
    await request(server()).get(`${IDEAS}/recently-viewed`).expect(401);
  });

  it('keeps only the newest views per member', async () => {
    const me = members[0]!;
    // Fill past the cap with old views straight in the table, then open one more.
    await h.db.sql`
      INSERT INTO idea_views (user_id, portfolio_image_id, viewed_at)
      SELECT ${me.userId}, pi.id, now() - interval '30 days'
        FROM portfolio_images pi
       WHERE pi.id NOT IN (${tagged.images[1]!}::uuid)
      ON CONFLICT DO NOTHING`;
    await asUser(me.token, `${IDEAS}/${tagged.images[1]}`).expect(200);
    const [row] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM idea_views WHERE user_id = ${me.userId}`;
    expect(row!.n).toBeLessThanOrEqual(RECENTLY_VIEWED_KEEP);
  });

  it('the member clears their own history; others keep theirs', async () => {
    const [me, other] = [members[0]!, members[1]!];
    await asUser(other.token, `${IDEAS}/${tagged.images[0]}`).expect(200);
    await request(server()).delete(`${IDEAS}/recently-viewed`).set(bearer(me.token)).expect(204);
    expect(
      RecentIdeas.parse((await asUser(me.token, `${IDEAS}/recently-viewed`).expect(200)).body).data,
    ).toEqual([]);
    expect(
      RecentIdeas.parse((await asUser(other.token, `${IDEAS}/recently-viewed`).expect(200)).body)
        .data.length,
    ).toBe(1);
  });
});

describe('trending (EC-007)', () => {
  it('is empty until enough different people reach an Idea, never padded', async () => {
    await h.db.sql`DELETE FROM idea_views`;
    await asUser(members[0]!.token, `${IDEAS}/${tagged.images[0]}`).expect(200);
    await asUser(members[0]!.token, `${IDEAS}/${tagged.images[0]}`).expect(200);
    await asUser(members[1]!.token, `${IDEAS}/${tagged.images[0]}`).expect(200);
    const two = TrendingIdeas.parse(
      (await request(server()).get(`${IDEAS}/trending`).expect(200)).body,
    );
    expect(two).toEqual({ data: [], window_days: 14 });
    await asUser(members[2]!.token, `${IDEAS}/${tagged.images[0]}`).expect(200);
    const three = TrendingIdeas.parse(
      (await request(server()).get(`${IDEAS}/trending`).expect(200)).body,
    );
    expect(ids(three.data)).toEqual([tagged.images[0]]);
    expect(JSON.stringify(three)).not.toMatch(/"people"|"count"/);
  });

  it('views outside the window do not count', async () => {
    await h.db.sql`UPDATE idea_views SET viewed_at = now() - interval '30 days'`;
    const res = TrendingIdeas.parse(
      (await request(server()).get(`${IDEAS}/trending`).expect(200)).body,
    );
    expect(res.data).toEqual([]);
  });

  it('follows the Ideas switch', async () => {
    await setting('features.flags', { overrides: { inspiration_feed: false } });
    try {
      await request(server()).get(`${IDEAS}/trending`).expect(404);
    } finally {
      await setting('features.flags', { overrides: {} });
    }
  });
});

describe('library tags (EC-A-07)', () => {
  it('the asset shape carries the three tags', () => {
    expect(Object.keys(LibraryAsset.shape)).toEqual(
      expect.arrayContaining(['home_type_band', 'budget_band', 'room_size_band']),
    );
  });
});
