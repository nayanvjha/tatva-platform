import { randomUUID } from 'node:crypto';
import { BlockCreated, BlockedUserPage, ErrorEnvelope } from '@tatva/contracts';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { conversationKit, errorOf } from './conversations';
import { bearer } from './member';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * P10 blocks (phase 5.2; 08 §2.13; SAFETY-002, SAFETY-004; E2E-28 at the API level; D-P10-05 to
 * D-P10-07, D-P10-27). Effects of a block on other routes are phase 5.3.
 */

const BLOCKS = '/api/v1/blocks';

let h: Harness;
let k: ReturnType<typeof conversationKit>;
let pro: { token: string; userId: string; proId: string };
const NAMES = [
  'Asha Verma',
  'Bharat Joshi',
  'Chitra Menon',
  'Deepa Nair',
  'Eshan Gupta',
  'Farida Khan',
  'Girish Rao',
  'Hina Shaikh',
  'Indu Pillai',
  'Jatin Arora',
  'Komal Sethi',
  'Lalit Bose',
  'Mira Kapoor',
];

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 8 });
  k = conversationKit(h, '9883');
  pro = await k.verifiedPro('Meera Shah');
});

afterAll(async () => {
  await h?.close();
});

const s = () => request(k.server());
const block = (token: string, body: object) => s().post(BLOCKS).set(bearer(token)).send(body);
const list = (token: string, query = '') => s().get(`${BLOCKS}${query}`).set(bearer(token));
const unblock = (token: string, userId: string) =>
  s().delete(`${BLOCKS}/${userId}`).set(bearer(token));

/** A homeowner with an enquiry to the shared professional (so each can see the other). */
async function homeownerInThread() {
  const ho = await k.homeowner(NAMES.shift()!, 'homeowner');
  await k.enquire(ho.token, pro.proId);
  return ho;
}

/** The error body without the request id, to compare two 404s. */
const bodyOf = (res: request.Response) => {
  const { error } = ErrorEnvelope.parse(res.body);
  return { code: error.code, message: error.message, details: error.details ?? null };
};

describe('POST, GET and DELETE /blocks (P10)', () => {
  it('blocks both ways, lists only your own, and unblocks one side (E2E-28, SRS rule 8)', async () => {
    const ho = await homeownerInThread();
    const created = BlockCreated.parse(
      (await block(ho.token, { professional_id: pro.proId, source_screen_id: 'H-32' }).expect(201))
        .body,
    );
    expect(created.blocked_user_id).toBe(pro.userId);
    expect(created.blocked_user).toMatchObject({
      user_id: pro.userId,
      display_name: 'Meera Shah',
      is_professional: true,
    });

    // The professional blocks back by user id (MSG-010: a professional names a homeowner by user).
    const back = BlockCreated.parse(
      (await block(pro.token, { user_id: ho.userId, source_screen_id: 'M-02' }).expect(201)).body,
    );
    expect(back.blocked_user).toMatchObject({
      user_id: ho.userId,
      display_name: 'Asha',
      is_professional: false,
      avatar: null,
    });

    // Each lists only the block they placed, never the one placed on them.
    const mine = BlockedUserPage.parse((await list(ho.token).expect(200)).body);
    expect(mine.data.map((b) => b.user_id)).toEqual([pro.userId]);
    const theirs = BlockedUserPage.parse((await list(pro.token).expect(200)).body);
    expect(theirs.data.map((b) => b.user_id)).toContain(ho.userId);
    expect(theirs.data.map((b) => b.user_id)).not.toContain(pro.userId);

    // One unblock removes only that side; the other block stays (a mutual block needs two).
    await unblock(ho.token, pro.userId).expect(204);
    expect(BlockedUserPage.parse((await list(ho.token).expect(200)).body).data).toEqual([]);
    const [still] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM blocks
       WHERE blocker_user_id = ${pro.userId} AND blocked_user_id = ${ho.userId}`;
    expect(still!.n).toBe(1);
    await unblock(ho.token, pro.userId).expect(404);
    await block(ho.token, { professional_id: pro.proId }).expect(201);
    await unblock(pro.token, ho.userId).expect(204);
  });

  it('refuses a bad body, unknown and invisible people alike, oneself and a repeat', async () => {
    const ho = await homeownerInThread();
    const stranger = await k.homeowner(NAMES.shift()!, 'homeowner');

    for (const body of [
      {},
      { user_id: pro.userId, professional_id: pro.proId },
      { user_id: 'x' },
    ]) {
      const res = await block(ho.token, body).expect(400);
      expect(errorOf(res.body).code).toBe('VALIDATION_FAILED');
    }

    // A member the caller shares nothing with reads exactly like an unknown id (10 §3.6 rule 5).
    const unknown = await block(ho.token, { user_id: randomUUID() }).expect(404);
    const invisible = await block(ho.token, { user_id: stranger.userId }).expect(404);
    expect(bodyOf(invisible)).toEqual(bodyOf(unknown));
    const unknownPro = await block(ho.token, { professional_id: randomUUID() }).expect(404);
    expect(bodyOf(unknownPro)).toEqual(bodyOf(unknown));

    // Self is 422 in both forms, whatever the caller's own profile shows (D-P10-07).
    expect(errorOf((await block(ho.token, { user_id: ho.userId }).expect(422)).body).code).toBe(
      'SELF_TARGET',
    );
    expect(
      errorOf((await block(pro.token, { professional_id: pro.proId }).expect(422)).body).code,
    ).toBe('SELF_TARGET');

    // A public professional can be blocked without a conversation (D-P10-27).
    await block(stranger.token, { professional_id: pro.proId }).expect(201);
    const again = await block(stranger.token, { professional_id: pro.proId }).expect(409);
    expect(errorOf(again.body).code).toBe('BLOCK_EXISTS');

    // DELETE: no block, or a malformed id, is the unknown-id 404.
    expect(bodyOf(await unblock(ho.token, randomUUID()).expect(404))).toEqual(bodyOf(unknown));
    await unblock(ho.token, 'not-a-uuid').expect(404);
  });

  it('names the other person of a conversation by conversation_id (D-P10-55)', async () => {
    const ho = await k.homeowner(NAMES.shift()!, 'homeowner');
    const created = await k.enquire(ho.token, pro.proId);
    const stranger = await k.homeowner(NAMES.shift()!, 'homeowner');
    // Someone else's conversation reads as unknown.
    const unknown = await block(stranger.token, { user_id: randomUUID() }).expect(404);
    const foreign = await block(stranger.token, {
      conversation_id: created.conversation.id,
    }).expect(404);
    expect(bodyOf(foreign)).toEqual(bodyOf(unknown));
    const res = BlockCreated.parse(
      (await block(pro.token, { conversation_id: created.conversation.id }).expect(201)).body,
    );
    expect(res.blocked_user_id).toBe(ho.userId);
    await unblock(pro.token, ho.userId).expect(204);
    // And from the homeowner's side, the professional.
    const back = BlockCreated.parse(
      (await block(ho.token, { conversation_id: created.conversation.id }).expect(201)).body,
    );
    expect(back.blocked_user_id).toBe(pro.userId);
    await unblock(ho.token, pro.userId).expect(204);
  });

  it('limits blocks per day from limits.safety with Retry-After (L-23, D-P10-05)', async () => {
    const ho = await homeownerInThread();
    const others = [];
    for (let i = 0; i < 2; i++) {
      const p = await k.verifiedPro(`Studio ${['Alpha', 'Beta'][i]} Kapoor`);
      others.push(p);
    }
    await h.db.sql`UPDATE settings SET value = jsonb_set(value, '{blocks_per_day}', '2')
                   WHERE key = 'limits.safety'`;
    h.settings.invalidate();
    try {
      await block(ho.token, { professional_id: others[0]!.proId }).expect(201);
      await block(ho.token, { professional_id: others[1]!.proId }).expect(201);
      const res = await block(ho.token, { professional_id: pro.proId }).expect(429);
      expect(errorOf(res.body)).toMatchObject({ code: 'RATE_LIMITED', details: { limit: 2 } });
      expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
      expect(Number(res.headers['retry-after'])).toBeLessThanOrEqual(86_400);
      // An unblock frees its place: removed blocks no longer count.
      await unblock(ho.token, others[0]!.userId).expect(204);
      await block(ho.token, { professional_id: pro.proId }).expect(201);
    } finally {
      await h.db.sql`UPDATE settings SET value = jsonb_set(value, '{blocks_per_day}', '20')
                     WHERE key = 'limits.safety'`;
      h.settings.invalidate();
    }
  });

  it('pages the list newest first with a signed cursor', async () => {
    const ho = await homeownerInThread();
    const ids: string[] = [];
    for (let i = 0; i < 3; i++) {
      const p = await k.verifiedPro(`Page ${['One', 'Two', 'Three'][i]} Interiors`);
      await block(ho.token, { professional_id: p.proId }).expect(201);
      ids.push(p.userId);
    }
    const first = BlockedUserPage.parse((await list(ho.token, '?limit=2').expect(200)).body);
    expect(first.data.map((b) => b.user_id)).toEqual([ids[2], ids[1]]);
    expect(first.next_cursor).not.toBeNull();
    const second = BlockedUserPage.parse(
      (
        await list(ho.token, `?limit=2&cursor=${encodeURIComponent(first.next_cursor!)}`).expect(
          200,
        )
      ).body,
    );
    expect(second.data.map((b) => b.user_id)).toEqual([ids[0]]);
    expect(second.next_cursor).toBeNull();
    expect(errorOf((await list(ho.token, '?cursor=forged.token').expect(400)).body).code).toBe(
      'INVALID_CURSOR',
    );
  });

  it('names an erased person "Former member"', async () => {
    const ho = await homeownerInThread();
    await block(pro.token, { user_id: ho.userId }).expect(201);
    await h.db
      .sql`UPDATE users SET status = 'deleted', deleted_at = now(), phone = NULL, name = NULL,
                   email = NULL WHERE id = ${ho.userId}`;
    const page = BlockedUserPage.parse((await list(pro.token).expect(200)).body);
    expect(page.data.find((b) => b.user_id === ho.userId)).toMatchObject({
      display_name: 'Former member',
      avatar: null,
    });
  });
});

describe('blocks access (P10, SRS rule 7, MVP-D-080)', () => {
  it('signed out is 401 on every route', async () => {
    for (const res of [
      await s().post(BLOCKS).send({ user_id: pro.userId }),
      await s().get(BLOCKS),
      await s().delete(`${BLOCKS}/${pro.userId}`),
    ]) {
      expect(res.status).toBe(401);
      expect(errorOf(res.body).code).toBe('UNAUTHENTICATED');
    }
  });

  it('a suspended member may block, list and unblock', async () => {
    const ho = await homeownerInThread();
    await h.db.sql`UPDATE users SET status = 'suspended', suspended_at = now(),
                   suspension_reason_code = 'other' WHERE id = ${ho.userId}`;
    await block(ho.token, { professional_id: pro.proId }).expect(201);
    await list(ho.token).expect(200);
    await unblock(ho.token, pro.userId).expect(204);
  });

  it('deletion pending is refused on every route', async () => {
    const ho = await homeownerInThread();
    await h.db.sql`UPDATE users SET status = 'deletion_pending' WHERE id = ${ho.userId}`;
    for (const res of [
      await block(ho.token, { professional_id: pro.proId }),
      await list(ho.token),
      await unblock(ho.token, pro.userId),
    ]) {
      expect(res.status).toBe(403);
      expect(errorOf(res.body).code).toBe('DELETION_PENDING');
    }
  });

  it('a staff session is not a member', async () => {
    await h.valkey.flushdb();
    const cookie = await staffSession(h, 'p10-blocks-ops@tatva.test', 'ops');
    const staff = (r: request.Test) => r.set('Cookie', cookie).set('Origin', ADMIN_ORIGIN);
    for (const res of [
      await staff(s().post(BLOCKS)).send({ user_id: pro.userId }),
      await staff(s().get(BLOCKS)),
      await staff(s().delete(`${BLOCKS}/${pro.userId}`)),
    ]) {
      expect(res.status).toBe(401);
    }
  });
});

describe('blocks privacy (SAFETY-012, 13 §2.3.7)', () => {
  it('audits ids only and records events without the blocked person', async () => {
    const ho = await homeownerInThread();
    await block(ho.token, { professional_id: pro.proId, source_screen_id: 'M-02' }).expect(201);
    await unblock(ho.token, pro.userId).expect(204);
    const audit = await h.db.sql<
      { action: string; entity_id: string; before: unknown; after: unknown }[]
    >`SELECT action, entity_id, before, after FROM audit_log
       WHERE actor_id = ${ho.userId} AND action LIKE 'block.%' ORDER BY id`;
    expect(audit).toEqual([
      { action: 'block.create', entity_id: pro.userId, before: null, after: null },
      { action: 'block.remove', entity_id: pro.userId, before: null, after: null },
    ]);
    const events = await h.db.sql<{ name: string; props: Record<string, unknown> }[]>`
      SELECT name, props FROM analytics_events
       WHERE user_id = ${ho.userId} AND name IN ('block_created', 'block_removed')
       ORDER BY occurred_at`;
    expect(events).toEqual([
      { name: 'block_created', props: { source_screen_id: 'M-02', blocker_role: 'homeowner' } },
      { name: 'block_removed', props: {} },
    ]);
    expect(JSON.stringify(events)).not.toContain(pro.userId);
    // Blocks are silent (SRS rule 5): nobody is notified.
    const [notices] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM notifications WHERE user_id = ${pro.userId}
         AND created_at > now() - interval '1 minute' AND event_code NOT IN ('NTF-16', 'NTF-17')`;
    expect(notices!.n).toBe(0);
  });
});
