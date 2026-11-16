import {
  ErrorEnvelope,
  PlanDetail,
  PlanMember,
  PlanShareCreated,
  PlanThread,
  PlanThreadList,
  type PlanScene,
} from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * BF-140 running DS-060: comments pinned to an element, a point or the plan, for the owner, editors
 * and commenters only. Comment text is screened, never logged and never in a notice.
 */
let h: Harness;
const PREFIX = '97520';
let owner: { token: string; userId: string };
let editor: { token: string; userId: string };
let commenter: { token: string; userId: string };
let viewer: { token: string; userId: string };
let plan: PlanDetail;
let link: PlanShareCreated;
const phoneOf = (seq: number) => `${PREFIX}${String(seq).padStart(5, '0')}`;
const server = () => h.app.getHttpServer();
const as = (t: string) => ({
  get: (p: string) => request(server()).get(p).set(bearer(t)),
  post: (p: string, b: object = {}) => request(server()).post(p).set(bearer(t)).send(b),
  put: (p: string, b: object) => request(server()).put(p).set(bearer(t)).send(b),
  patch: (p: string, b: object) => request(server()).patch(p).set(bearer(t)).send(b),
  del: (p: string) => request(server()).delete(p).set(bearer(t)),
});
const codeOf = (body: unknown) => ErrorEnvelope.parse(body).error.code;
const threads = (_unused = '') => `/api/v1/plans/${plan.id}/threads`;

function scene(name: string, rooms = 2): PlanScene {
  let p = createBlankPlan(name);
  for (let i = 0; i < rooms; i++)
    p = applyPlanCommand(p, {
      type: 'add_rect_room',
      x_mm: i * 3_000,
      y_mm: 0,
      w_mm: 3_000,
      h_mm: 3_000,
      name: i === 0 ? 'Living' : 'Pooja',
      room_type: 'living',
    });
  return p;
}

async function list(token: string, q = ''): Promise<PlanThreadList> {
  return PlanThreadList.parse(
    (
      await as(token)
        .get(`${threads(token)}${q}`)
        .expect(200)
    ).body,
  );
}

async function notices(userId: string) {
  return h.db.sql<{ event_code: string; title: string; body: string | null }[]>`
    SELECT event_code, title, body FROM notifications WHERE user_id = ${userId} AND event_code = 'NTF-78'
     ORDER BY created_at`;
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 7 });
  const make = memberFactory(h, PREFIX);
  owner = await make('Asha Rao', 'homeowner');
  await h.valkey.flushdb();
  editor = await make('Ravi Kumar', 'homeowner');
  await h.valkey.flushdb();
  commenter = await make('Meera Shah', 'homeowner');
  await h.valkey.flushdb();
  viewer = await make('Kabir Singh', 'homeowner');
  await h.valkey.flushdb();
  await h.db
    .sql`UPDATE settings SET value = '{"enabled":true}'::jsonb WHERE key = 'features.plan_studio'`;
  plan = PlanDetail.parse(
    (
      await as(owner.token)
        .post('/api/v1/plans', { scene: scene('Comment home') })
        .expect(201)
    ).body,
  );
  for (const [who, seq, role] of [
    [editor, 1, 'editor'],
    [commenter, 2, 'commenter'],
    [viewer, 3, 'viewer'],
  ] as const) {
    const m = PlanMember.parse(
      (
        await as(owner.token)
          .post(`/api/v1/plans/${plan.id}/members`, { phone: phoneOf(seq), role })
          .expect(201)
      ).body,
    );
    await as(who.token).post(`/api/v1/plan-invites/${m.id}/accept`).expect(200);
  }
  link = PlanShareCreated.parse(
    (await as(owner.token).post(`/api/v1/plans/${plan.id}/shares`, {}).expect(201)).body,
  );
});
afterAll(async () => {
  await h?.close();
});

describe('plan comments (DS-060)', () => {
  it('lets owner, editor and commenter write on each anchor kind; viewers get 404', async () => {
    const room = plan.scene.rooms[1]!;
    const onRoom = PlanThread.parse(
      (
        await as(commenter.token)
          .post(threads(''), {
            anchor: { kind: 'element', element_kind: 'room', element_id: room.id },
            body: 'Pooja room should face east',
          })
          .expect(201)
      ).body,
    );
    expect(onRoom).toMatchObject({ x_mm: room.anchor.x_mm, y_mm: room.anchor.y_mm });
    await as(editor.token)
      .post(threads(''), { anchor: { kind: 'point', x_mm: 1500, y_mm: 900 }, body: 'Window here?' })
      .expect(201);
    await as(owner.token)
      .post(threads(''), { anchor: { kind: 'plan' }, body: 'Looks good overall' })
      .expect(201);
    const bad = await as(owner.token)
      .post(threads(''), {
        anchor: { kind: 'element', element_kind: 'wall', element_id: 'missing' },
        body: 'Nope',
      })
      .expect(400);
    expect(codeOf(bad.body)).toBe('VALIDATION_FAILED');
    await as(viewer.token).get(threads('')).expect(404);
    await as(viewer.token)
      .post(threads(''), { anchor: { kind: 'plan' }, body: 'Viewer' })
      .expect(404);
    // A link holder has no session: the comment routes need one.
    await request(server()).get(threads('')).expect(401);
    expect(link.token).toHaveLength(43);
    const all = await list(owner.token);
    expect(all.items).toHaveLength(3);
    expect(all.people.map((p) => p.first_name).sort()).toEqual(['Asha', 'Kabir', 'Meera', 'Ravi']);
  });

  it('notifies the owner of a new thread, a mention once, and never carries the text', async () => {
    const before = (await notices(owner.userId)).length;
    const t = PlanThread.parse(
      (
        await as(editor.token)
          .post(threads(''), {
            anchor: { kind: 'plan' },
            body: 'Canary text that must not travel',
            mentions: [commenter.userId, owner.userId],
          })
          .expect(201)
      ).body,
    );
    const ownerNotices = await notices(owner.userId);
    expect(ownerNotices.length).toBe(before + 1);
    expect(ownerNotices.at(-1)!.title).toBe('Ravi mentioned you in a comment on a plan');
    const mention = await notices(commenter.userId);
    expect(mention.at(-1)!.title).toBe('Ravi mentioned you in a comment on a plan');
    const [all] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM notifications WHERE title LIKE '%Canary%' OR body LIKE '%Canary%'`;
    expect(all!.n).toBe(0);
    const [audit] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM audit_log WHERE after::text LIKE '%Canary%'`;
    expect(audit!.n).toBe(0);
    const [events] = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM analytics_events WHERE props::text LIKE '%Canary%'`;
    expect(events!.n).toBe(0);
    // A reply reaches the people who wrote in the thread, once each.
    await as(commenter.token)
      .post(`${threads('')}/${t.id}/comments`, { body: 'Agreed' })
      .expect(201);
    expect((await notices(editor.userId)).at(-1)!.title).toBe(
      'Meera replied to a comment on a plan',
    );
  });

  it('refuses mentions of people not on the plan and screened text', async () => {
    const res = await as(owner.token)
      .post(threads(''), {
        anchor: { kind: 'plan' },
        body: 'Hello',
        mentions: ['6f1c2f9e-6c5b-4e8a-9a51-3a1d1b2c4d5e'],
      })
      .expect(422);
    expect(codeOf(res.body)).toBe('PLAN_MENTION_NOT_ALLOWED');
    for (const body of ['Call me on 9812345670', 'See https://example.com/plan']) {
      const r = await as(owner.token)
        .post(threads(''), { anchor: { kind: 'plan' }, body })
        .expect(422);
      expect(codeOf(r.body)).toBe('BLOCKED_TEXT');
      expect(JSON.stringify(r.body)).not.toContain('9812345670');
    }
  });

  it('edits within the window, removes, resolves, reopens on reply and tracks unread', async () => {
    const t = PlanThread.parse(
      (
        await as(owner.token)
          .post(threads(''), { anchor: { kind: 'plan' }, body: 'First thought' })
          .expect(201)
      ).body,
    );
    const c = t.comments[0]!;
    expect(c.can_edit).toBe(true);
    await as(owner.token)
      .patch(`/api/v1/plans/${plan.id}/comments/${c.id}`, { body: 'Second thought' })
      .expect(200);
    await as(editor.token)
      .patch(`/api/v1/plans/${plan.id}/comments/${c.id}`, { body: 'Not mine' })
      .expect(404);
    await h.db
      .sql`UPDATE plan_comments SET created_at = now() - interval '16 minutes' WHERE id = ${c.id}`;
    const closed = await as(owner.token)
      .patch(`/api/v1/plans/${plan.id}/comments/${c.id}`, { body: 'Third' })
      .expect(409);
    expect(codeOf(closed.body)).toBe('PLAN_COMMENT_EDIT_CLOSED');

    const unread = await list(editor.token);
    expect(unread.items.find((x) => x.id === t.id)!.unread).toBe(true);
    await as(editor.token)
      .post(`${threads('')}/read`, { at: new Date().toISOString() })
      .expect(204);
    expect((await list(editor.token)).items.find((x) => x.id === t.id)!.unread).toBe(false);

    await as(commenter.token)
      .post(`${threads('')}/${t.id}/resolve`)
      .expect(200);
    expect((await list(owner.token, '?status=open')).items.map((x) => x.id)).not.toContain(t.id);
    expect((await list(owner.token, '?status=resolved')).items.map((x) => x.id)).toContain(t.id);
    await as(editor.token)
      .post(`${threads('')}/${t.id}/comments`, { body: 'Reopening' })
      .expect(201);
    expect((await list(owner.token, '?status=open')).items.map((x) => x.id)).toContain(t.id);

    await as(owner.token).del(`/api/v1/plans/${plan.id}/comments/${c.id}`).expect(204);
    const after = (await list(editor.token)).items.find((x) => x.id === t.id)!;
    expect(after.comments[0]).toMatchObject({ body: null, state: 'removed' });
  });

  it('keeps a thread on a removed room as an orphan of the new version', async () => {
    const victim = plan.scene.rooms[0]!;
    const t = PlanThread.parse(
      (
        await as(owner.token)
          .post(threads(''), {
            anchor: { kind: 'element', element_kind: 'room', element_id: victim.id },
            body: 'Bigger living room',
          })
          .expect(201)
      ).body,
    );
    const current = PlanDetail.parse(
      (await as(owner.token).get(`/api/v1/plans/${plan.id}`).expect(200)).body,
    );
    const without = {
      ...current.scene,
      rooms: current.scene.rooms.filter((r) => r.id !== victim.id),
    };
    await as(owner.token)
      .put(`/api/v1/plans/${plan.id}`, { base_version: current.current_version, scene: without })
      .expect(200);
    const after = (await list(owner.token)).items.find((x) => x.id === t.id)!;
    expect(after.orphaned_in_version).toBe(current.current_version + 1);
    expect(after).toMatchObject({ x_mm: victim.anchor.x_mm, y_mm: victim.anchor.y_mm });
  });

  it('hides comments between a blocked pair and refuses mentions between them', async () => {
    await h.db.sql`INSERT INTO blocks (blocker_user_id, blocked_user_id)
                    VALUES (${commenter.userId}, ${editor.userId})`;
    try {
      const seen = await list(commenter.token);
      const authors = seen.items.flatMap((t) => t.comments.map((c) => c.author.first_name));
      expect(authors).not.toContain('Ravi');
      const r = await as(commenter.token)
        .post(threads(''), { anchor: { kind: 'plan' }, body: 'Hi', mentions: [editor.userId] })
        .expect(422);
      expect(codeOf(r.body)).toBe('PLAN_MENTION_NOT_ALLOWED');
    } finally {
      await h.db.sql`DELETE FROM blocks WHERE blocker_user_id = ${commenter.userId}`;
    }
  });

  it('keeps comments to the per-hour limit', async () => {
    await h.db.sql`UPDATE settings SET value = value || '{"comments_per_user_per_hour":1}'::jsonb
                    WHERE key = 'limits.plan_comments'`;
    try {
      const r = await as(viewer.token).get(threads('')).expect(404);
      expect(r.status).toBe(404);
      const res = await as(commenter.token)
        .post(threads(''), { anchor: { kind: 'plan' }, body: 'One more' })
        .expect(429);
      expect(codeOf(res.body)).toBe('PLAN_COMMENT_LIMIT_REACHED');
    } finally {
      await h.db.sql`UPDATE settings SET value = value || '{"comments_per_user_per_hour":60}'::jsonb
                      WHERE key = 'limits.plan_comments'`;
    }
  });
});

describe('reporting a plan comment (DS-060 item 10)', () => {
  it('lets a reader report, refuses the author and non-readers, and hides after the threshold', async () => {
    const t = PlanThread.parse(
      (
        await as(editor.token)
          .post(threads(''), { anchor: { kind: 'plan' }, body: 'Rude words' })
          .expect(201)
      ).body,
    );
    const target = { target_type: 'plan_comment', target_id: t.comments[0]!.id, reason: 'abuse' };
    const report = (token: string) =>
      request(server())
        .post('/api/v1/reports')
        .set(bearer(token))
        .set('Idempotency-Key', crypto.randomUUID())
        .send(target);
    expect(codeOf((await report(editor.token).expect(422)).body)).toBe('SELF_TARGET');
    await report(viewer.token).expect(404);
    await h.db.sql`UPDATE settings SET value = value || '{"auto_hide_distinct_reporters":2}'::jsonb
                    WHERE key = 'limits.safety'`;
    await report(owner.token).expect(201);
    await report(commenter.token).expect(201);
    const forOwner = (await list(owner.token)).items.find((x) => x.id === t.id)!;
    expect(forOwner.comments[0]).toMatchObject({ body: null, state: 'hidden' });
    const forAuthor = (await list(editor.token)).items.find((x) => x.id === t.id)!;
    expect(forAuthor.comments[0]).toMatchObject({ body: 'Rude words', state: 'visible' });
  });
});
