import {
  ErrorEnvelope,
  PlanDetail,
  PlanMember,
  PlanShareCreated,
  PlanShareList,
  SharedPlan,
  SharedPlanList,
  type PlanScene,
} from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan } from '@tatva/design';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { RouteCatalogue } from '../src/common/access/route-catalogue';
import type { DevLogSmsSender } from '../src/modules/auth/sms/dev-log.sender';
import { SMS_SENDER } from '../src/modules/auth/sms/sms-sender';
import { PLAN_ROUTE_NEEDS } from '../src/modules/plans/plan-access';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * BF-140 running DS-059: view-only links, invitations by phone and roles, with one permission check
 * (`planAccess`) on every plan route. Bearer sessions; the web cookie path is covered by DS-008's
 * suite and is the same guard.
 */
let h: Harness;
const PREFIX = '97510';
let make: ReturnType<typeof memberFactory>;
let owner: { token: string; userId: string };
let editor: { token: string; userId: string };
let commenter: { token: string; userId: string };
let viewer: { token: string; userId: string };
let stranger: { token: string; userId: string };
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

function scene(name: string, rooms = 1): PlanScene {
  let p = createBlankPlan(name);
  for (let i = 0; i < rooms; i++)
    p = applyPlanCommand(p, {
      type: 'add_rect_room',
      x_mm: i * 3_000,
      y_mm: 0,
      w_mm: 3_000,
      h_mm: 3_000,
      name: i === 0 ? 'Living' : `Room ${i + 1}`,
      room_type: 'living',
    });
  return p;
}

async function newPlan(token = owner.token, name = 'Shared home'): Promise<PlanDetail> {
  return PlanDetail.parse(
    (
      await as(token)
        .post('/api/v1/plans', { scene: scene(name) })
        .expect(201)
    ).body,
  );
}

function invite(planId: string, phone: string, role: string) {
  return as(owner.token).post(`/api/v1/plans/${planId}/members`, { phone, role });
}

/** Invites `who` with `role` and accepts as them. */
async function addMember(planId: string, who: { token: string }, seq: number, role: string) {
  const m = PlanMember.parse((await invite(planId, phoneOf(seq), role).expect(201)).body);
  await as(who.token).post(`/api/v1/plan-invites/${m.id}/accept`).expect(200);
  return m;
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 6 });
  make = memberFactory(h, PREFIX);
  owner = await make('Asha Rao', 'homeowner');
  await h.valkey.flushdb();
  editor = await make('Ravi Kumar', 'homeowner');
  await h.valkey.flushdb();
  commenter = await make('Meera Shah', 'homeowner');
  await h.valkey.flushdb();
  viewer = await make('Kabir Singh', 'homeowner');
  await h.valkey.flushdb();
  stranger = await make('Neha Jain', 'homeowner');
  await h.valkey.flushdb();
  await h.db
    .sql`UPDATE settings SET value = '{"enabled":true}'::jsonb WHERE key = 'features.plan_studio'`;
});
afterAll(async () => {
  await h?.close();
});

describe('the permission check (DS-059 item 2)', () => {
  it('lists every plans route in the route table, and no other route', () => {
    const routes = h.app
      .get(RouteCatalogue)
      .routes()
      .filter((r) => /^\/api\/v1\/(plans|plan-invites)(\/|$)/.test(r.path))
      .map((r) => `${r.method} ${r.path.replace('/api/v1', '')}`)
      .sort();
    expect(routes).toEqual(Object.keys(PLAN_ROUTE_NEEDS).sort());
  });

  it('has no owner-only loader left in the plans module but planAccess', () => {
    const dir = join(__dirname, '..', 'src', 'modules', 'plans');
    for (const f of readdirSync(dir).filter((x) => x.endsWith('.ts') && !x.endsWith('.test.ts'))) {
      const text = readFileSync(join(dir, f), 'utf8');
      expect({ f, owned: /\bowned\(/.test(text), head: /\bthis\.head\(/.test(text) }).toEqual({
        f,
        owned: false,
        head: false,
      });
    }
  });
});

describe('view-only links (DS-059 items 6 and 7)', () => {
  it('creates a 43 character token once, reads the current version only, and stops it', async () => {
    const plan = await newPlan();
    const made = PlanShareCreated.parse(
      (await as(owner.token).post(`/api/v1/plans/${plan.id}/shares`, {}).expect(201)).body,
    );
    expect(made.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // Default 30 days (D-BF-1402).
    const days = (new Date(made.expires_at!).getTime() - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(29.9);
    expect(days).toBeLessThan(30.1);
    const [stored] = await h.db.sql<{ token_hash: string }[]>`
      SELECT token_hash FROM plan_shares WHERE id = ${made.share_id}`;
    expect(stored!.token_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(stored!.token_hash).not.toContain(made.token);

    await as(owner.token)
      .put(`/api/v1/plans/${plan.id}`, { base_version: 1, scene: scene('Shared home', 2) })
      .expect(200);
    const read = await request(server()).get(`/api/v1/plans/shared/${made.token}`).expect(200);
    const shared = SharedPlan.parse(read.body);
    expect(shared.version).toBe(2);
    expect(JSON.stringify(read.body)).not.toContain(owner.userId);
    expect(read.body).not.toHaveProperty('id');
    expect(read.body).not.toHaveProperty('versions');

    const list = PlanShareList.parse(
      (await as(owner.token).get(`/api/v1/plans/${plan.id}/shares`).expect(200)).body,
    );
    expect(list.links.map((l) => l.id)).toEqual([made.share_id]);
    expect(JSON.stringify(list)).not.toContain(made.token);

    await as(owner.token).del(`/api/v1/plans/${plan.id}/shares/${made.share_id}`).expect(204);
    const gone = await request(server()).get(`/api/v1/plans/shared/${made.token}`).expect(404);
    expect(codeOf(gone.body)).toBe('PLAN_SHARE_NOT_FOUND');
  });

  it('answers expired, deleted, switched off and malformed links with the same code', async () => {
    const plan = await newPlan();
    const link = async (expiry = 'never') =>
      PlanShareCreated.parse(
        (await as(owner.token).post(`/api/v1/plans/${plan.id}/shares`, { expiry }).expect(201))
          .body,
      );
    const never = await link('never');
    expect(never.expires_at).toBeNull();
    const week = await link('7_days');
    await h.db.sql`UPDATE plan_shares SET expires_at = now() - interval '1 minute'
                    WHERE id = ${week.share_id}`;
    const expect404 = async (token: string) =>
      expect(
        codeOf((await request(server()).get(`/api/v1/plans/shared/${token}`).expect(404)).body),
      ).toBe('PLAN_SHARE_NOT_FOUND');
    await expect404(week.token);
    await expect404('short');
    await expect404('A'.repeat(43));
    await h.db
      .sql`UPDATE settings SET value = '{"enabled":false}'::jsonb WHERE key = 'features.plan_studio'`;
    await expect404(never.token);
    await h.db
      .sql`UPDATE settings SET value = '{"enabled":true}'::jsonb WHERE key = 'features.plan_studio'`;
    await request(server()).get(`/api/v1/plans/shared/${never.token}`).expect(200);
    await as(owner.token).del(`/api/v1/plans/${plan.id}`).expect(204);
    await expect404(never.token);
  });

  it('limits the shared read per address (L-PLAN-SHARE)', async () => {
    await h.valkey.flushdb();
    await h.db.sql`UPDATE settings SET value = value || '{"plan_share_read_per_ip_min":2}'::jsonb
                    WHERE key = 'limits.rate'`;
    try {
      const token = 'B'.repeat(43);
      await request(server()).get(`/api/v1/plans/shared/${token}`).expect(404);
      await request(server()).get(`/api/v1/plans/shared/${token}`).expect(404);
      await request(server()).get(`/api/v1/plans/shared/${token}`).expect(429);
    } finally {
      await h.db.sql`UPDATE settings SET value = value || '{"plan_share_read_per_ip_min":30}'::jsonb
                      WHERE key = 'limits.rate'`;
      await h.valkey.flushdb();
    }
  });

  it('keeps links to the per-plan limit', async () => {
    const plan = await newPlan();
    await h.db.sql`UPDATE settings SET value = value || '{"links_per_plan":1}'::jsonb
                    WHERE key = 'limits.plan_shares'`;
    try {
      await as(owner.token).post(`/api/v1/plans/${plan.id}/shares`, {}).expect(201);
      const res = await as(owner.token).post(`/api/v1/plans/${plan.id}/shares`, {}).expect(429);
      expect(codeOf(res.body)).toBe('PLAN_SHARE_LIMIT_REACHED');
    } finally {
      await h.db.sql`UPDATE settings SET value = value || '{"links_per_plan":5}'::jsonb
                      WHERE key = 'limits.plan_shares'`;
    }
  });
});

describe('invitations and roles (DS-059 items 1, 3, 4, 11, 12)', () => {
  let plan: PlanDetail;
  beforeAll(async () => {
    plan = await newPlan(owner.token, 'Family home');
    await addMember(plan.id, editor, 1, 'editor');
    await addMember(plan.id, commenter, 2, 'commenter');
    await addMember(plan.id, viewer, 3, 'viewer');
  });

  it('lists the plan as shared with each member, with the owner first name only', async () => {
    const mine = SharedPlanList.parse(
      (await as(editor.token).get('/api/v1/plans/shared-with-me').expect(200)).body,
    );
    expect(mine.items).toEqual([
      expect.objectContaining({
        plan_id: plan.id,
        role: 'editor',
        status: 'active',
        owner_first_name: 'Asha',
      }),
    ]);
    const list = PlanShareList.parse(
      (await as(owner.token).get(`/api/v1/plans/${plan.id}/shares`).expect(200)).body,
    );
    expect(list.members.map((m) => [m.role, m.first_name, m.phone_last4])).toEqual([
      ['editor', 'Ravi', null],
      ['commenter', 'Meera', null],
      ['viewer', 'Kabir', null],
    ]);
  });

  it('lets each role read, and gives the role back on the plan', async () => {
    for (const [who, role] of [
      [editor, 'editor'],
      [commenter, 'commenter'],
      [viewer, 'viewer'],
    ] as const) {
      const d = PlanDetail.parse(
        (await as(who.token).get(`/api/v1/plans/${plan.id}`).expect(200)).body,
      );
      expect(d.my_role).toBe(role);
    }
    await as(stranger.token).get(`/api/v1/plans/${plan.id}`).expect(404);
  });

  it('lets an editor save a new version (named in history) but not a viewer or commenter', async () => {
    const current = PlanDetail.parse(
      (await as(owner.token).get(`/api/v1/plans/${plan.id}`).expect(200)).body,
    );
    await as(viewer.token)
      .put(`/api/v1/plans/${plan.id}`, {
        base_version: current.current_version,
        scene: scene('Viewer edit', 2),
      })
      .expect(404);
    await as(commenter.token)
      .put(`/api/v1/plans/${plan.id}`, {
        base_version: current.current_version,
        scene: scene('Commenter edit', 2),
      })
      .expect(404);
    const saved = PlanDetail.parse(
      (
        await as(editor.token)
          .put(`/api/v1/plans/${plan.id}`, {
            base_version: current.current_version,
            scene: scene('Renamed by editor', 2),
          })
          .expect(200)
      ).body,
    );
    expect(saved.current_version).toBe(current.current_version + 1);
    // An editor cannot rename (DS-059 item 1, proposal).
    expect(saved.title).toBe('Family home');
    const history = (await as(owner.token).get(`/api/v1/plans/${plan.id}/versions`).expect(200))
      .body as { items: { author: { label: string } }[] };
    expect(history.items[0]!.author.label).toBe('Ravi');
    // The conflict answer still works for an editor.
    const conflict = await as(editor.token)
      .put(`/api/v1/plans/${plan.id}`, { base_version: 1, scene: scene('Stale', 2) })
      .expect(409);
    expect(codeOf(conflict.body)).toBe('DESIGN_VERSION_CONFLICT');
  });

  it('lets a viewer read the current version and the list, but not older versions', async () => {
    await as(viewer.token).get(`/api/v1/plans/${plan.id}/versions`).expect(200);
    await as(viewer.token).get(`/api/v1/plans/${plan.id}/versions/1`).expect(404);
    await as(commenter.token).get(`/api/v1/plans/${plan.id}/versions/1`).expect(200);
    await as(viewer.token).get(`/api/v1/plans/${plan.id}/compare?a=1&b=2`).expect(404);
  });

  it('keeps every owner-only action owner only, each tested for an editor (DS-059 item 12)', async () => {
    const id = plan.id;
    const tries: [string, () => request.Test][] = [
      ['delete', () => as(editor.token).del(`/api/v1/plans/${id}`)],
      ['list shares', () => as(editor.token).get(`/api/v1/plans/${id}/shares`)],
      ['make a link', () => as(editor.token).post(`/api/v1/plans/${id}/shares`, {})],
      [
        'invite',
        () =>
          as(editor.token).post(`/api/v1/plans/${id}/members`, {
            phone: phoneOf(4),
            role: 'viewer',
          }),
      ],
      [
        'alternative',
        () => as(editor.token).post(`/api/v1/plans/${id}/alternatives`, { from_version: 1 }),
      ],
      [
        'sheets',
        () =>
          as(editor.token).post(`/api/v1/plans/${id}/exports/sheets`, {
            paper: 'A4',
            schedules: { doors: true, windows: true, furniture: false, materials: false },
          }),
      ],
      [
        'send',
        () =>
          as(editor.token).post(`/api/v1/plans/${id}/send`, {
            conversation_id: '6f1c2f9e-6c5b-4e8a-9a51-3a1d1b2c4d5e',
          }),
      ],
    ];
    // Sheets switched on for this check, so the 404 is the role's, not the switch's.
    await h.db.sql`UPDATE settings SET value = value || '{"enabled":true}'::jsonb
                    WHERE key = 'features.plan_sheets'`;
    try {
      for (const [name, run] of tries) {
        const res = await run();
        expect({ name, status: res.status }).toEqual({ name, status: 404 });
      }
    } finally {
      await h.db.sql`UPDATE settings SET value = value || '{"enabled":false}'::jsonb
                      WHERE key = 'features.plan_sheets'`;
    }
    const list = PlanShareList.parse(
      (await as(owner.token).get(`/api/v1/plans/${id}/shares`).expect(200)).body,
    );
    const m = list.members.find((x) => x.first_name === 'Kabir')!;
    await as(editor.token)
      .patch(`/api/v1/plans/${id}/members/${m.id}`, { role: 'editor' })
      .expect(404);
    await as(editor.token).del(`/api/v1/plans/${id}/members/${m.id}`).expect(404);
  });

  it('refuses a second invitation, the owner own number and a blocked pair', async () => {
    const again = await invite(plan.id, phoneOf(1), 'viewer').expect(409);
    expect(codeOf(again.body)).toBe('PLAN_MEMBER_EXISTS');
    const own = await invite(plan.id, phoneOf(0), 'viewer').expect(422);
    expect(codeOf(own.body)).toBe('PLAN_INVITE_OWN_NUMBER');
    await h.db.sql`INSERT INTO blocks (blocker_user_id, blocked_user_id)
                    VALUES (${stranger.userId}, ${owner.userId})`;
    try {
      await invite(plan.id, phoneOf(4), 'viewer').expect(404);
    } finally {
      await h.db.sql`DELETE FROM blocks WHERE blocker_user_id = ${stranger.userId}`;
    }
  });

  it('changes a role at once and ends access when removed or when a member leaves', async () => {
    const list = PlanShareList.parse(
      (await as(owner.token).get(`/api/v1/plans/${plan.id}/shares`).expect(200)).body,
    );
    const v = list.members.find((x) => x.first_name === 'Kabir')!;
    await as(owner.token)
      .patch(`/api/v1/plans/${plan.id}/members/${v.id}`, { role: 'commenter' })
      .expect(200);
    await as(viewer.token).get(`/api/v1/plans/${plan.id}/versions/1`).expect(200);
    await as(owner.token).del(`/api/v1/plans/${plan.id}/members/${v.id}`).expect(204);
    await as(viewer.token).get(`/api/v1/plans/${plan.id}`).expect(404);
    const c = list.members.find((x) => x.first_name === 'Meera')!;
    await as(commenter.token).del(`/api/v1/plans/${plan.id}/members/${c.id}`).expect(204);
    await as(commenter.token).get(`/api/v1/plans/${plan.id}`).expect(404);
  });
});

describe('pending invitations by phone (DS-059 item 3)', () => {
  it('keeps only a hash and four digits, sends no SMS, and attaches at sign-in', async () => {
    const plan = await newPlan(owner.token, 'For later');
    const sms = h.app.get<DevLogSmsSender>(SMS_SENDER);
    const before = sms.sent.length;
    // The factory's next number (seq 5) has no account yet.
    const pending = PlanMember.parse(
      (await invite(plan.id, phoneOf(5), 'commenter').expect(201)).body,
    );
    expect(pending).toMatchObject({ pending_account: true, phone_last4: phoneOf(5).slice(-4) });
    const [row] = await h.db.sql<{ user_id: string | null; invited_phone_hash: string }[]>`
      SELECT user_id, invited_phone_hash FROM plan_members WHERE id = ${pending.id}`;
    expect(row!.user_id).toBeNull();
    expect(row!.invited_phone_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(row)).not.toContain(phoneOf(5));
    expect(sms.sent.length).toBe(before);

    await h.valkey.flushdb();
    const late = await make('Lata Iyer', 'homeowner');
    const mine = SharedPlanList.parse(
      (await as(late.token).get('/api/v1/plans/shared-with-me').expect(200)).body,
    );
    expect(mine.items).toEqual([
      expect.objectContaining({ plan_id: plan.id, status: 'invited', role: 'commenter' }),
    ]);
    await as(late.token).get(`/api/v1/plans/${plan.id}`).expect(404);
    await as(late.token)
      .post(`/api/v1/plan-invites/${mine.items[0]!.member_id}/accept`)
      .expect(200);
    await as(late.token).get(`/api/v1/plans/${plan.id}`).expect(200);
    const [after] = await h.db.sql<{ invited_phone_hash: string | null }[]>`
      SELECT invited_phone_hash FROM plan_members WHERE id = ${pending.id}`;
    expect(after!.invited_phone_hash).toBeNull();
  });

  it('lets an invitee decline, and nobody else answer', async () => {
    const plan = await newPlan(owner.token, 'Declined');
    const m = PlanMember.parse((await invite(plan.id, phoneOf(4), 'viewer').expect(201)).body);
    await as(editor.token).post(`/api/v1/plan-invites/${m.id}/accept`).expect(404);
    await as(stranger.token).post(`/api/v1/plan-invites/${m.id}/decline`).expect(200);
    await as(stranger.token).get(`/api/v1/plans/${plan.id}`).expect(404);
  });

  it('revokes every share and membership when the plan is deleted', async () => {
    const plan = await newPlan(owner.token, 'Gone');
    await addMember(plan.id, editor, 1, 'editor');
    await as(owner.token).post(`/api/v1/plans/${plan.id}/shares`, {}).expect(201);
    await as(owner.token).del(`/api/v1/plans/${plan.id}`).expect(204);
    const [n] = await h.db.sql<{ live: number; members: number }[]>`
      SELECT (SELECT count(*)::int FROM plan_shares WHERE plan_id = ${plan.id} AND revoked_at IS NULL) AS live,
             (SELECT count(*)::int FROM plan_members WHERE plan_id = ${plan.id} AND status IN ('invited', 'active')) AS members`;
    expect(n).toEqual({ live: 0, members: 0 });
  });
});
