import { randomUUID } from 'node:crypto';
import {
  CreateRoomLinkResult,
  ErrorEnvelope,
  PlanDetail,
  PlanLinkForDesign,
  PlanRoomLink,
  PlanRoomLinkList,
  RoomChangesApplied,
  RoomLinkDifferences,
  type PlanScene,
} from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * EC-012 stage 1 = DS-037 (home design ecosystem Prompt 012, D-EC-04, ADR 0009): a plan room opened
 * in the room designer becomes an ordinary design project, linked to the plan. Either side may
 * change; the differences are shown, never applied (D-EC-1202).
 */

let h: Harness;
let ho: { token: string; userId: string };
let other: { token: string; userId: string };
const server = () => h.app.getHttpServer();
const code = (body: unknown) => ErrorEnvelope.parse(body).error.code;
const setFlag = (key: string, enabled: boolean) =>
  h.db
    .sql`INSERT INTO settings (key, value, description) VALUES (${key}, ${JSON.stringify({ enabled })}::jsonb, 'test')
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`;
const api = (method: 'get' | 'post' | 'put' | 'delete', path: string, token: string) => {
  const agent = request(server());
  return agent[method](`/api/v1${path}`)
    .set(bearer(token))
    .set('Idempotency-Key', randomUUID())
    .set('x-tatva-scene-versions', '1,2');
};

function rectPlan(w = 3_600, d = 3_000): PlanScene {
  return applyPlanCommand(createBlankPlan('Flat 4B'), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: w,
    h_mm: d,
    name: 'Bedroom',
    room_type: 'bedroom',
  });
}

async function newPlan(token: string, scene = rectPlan()) {
  const plan = PlanDetail.parse(
    (await api('post', '/plans', token).send({ scene }).expect(201)).body,
  );
  return { id: plan.id, roomId: plan.scene.rooms[0]!.id, plan };
}

const open = (token: string, planId: string, roomId: string) =>
  api('post', `/plans/${planId}/rooms/${roomId}/design-project`, token);

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 12 });
  const member = memberFactory(h, '9884');
  ho = await member('Kavya Menon', 'homeowner');
  other = await member('Rohan Das', 'homeowner');
});

afterAll(async () => {
  await h?.close();
});

beforeEach(async () => {
  const rl = await h.valkey.keys('rl:*');
  if (rl.length) await h.valkey.del(...rl);
  await setFlag('features.plan_studio', true);
  await setFlag('features.design_studio', true);
});

describe('plan room in the room designer (EC-012 stage 1, DS-037)', () => {
  it('opening a plan room makes an ordinary room design at version 1, with the link and the notes', async () => {
    const p = await newPlan(ho.token);
    const made = CreateRoomLinkResult.parse(
      (await open(ho.token, p.id, p.roomId).expect(201)).body,
    );
    expect(made.link).toMatchObject({
      plan_id: p.id,
      plan_room_id: p.roomId,
      linked_plan_version: 1,
      linked_design_version: 1,
      plan_changed: false,
      room_changed: false,
    });
    // Old phones open it as any room: the existing project route, unchanged.
    const project = await api('get', `/design/projects/${made.design_project_id}`, ho.token).expect(
      200,
    );
    expect(project.body.title).toBe('Flat 4B: Bedroom');
    expect(project.body.version).toBe(1);
    expect(project.body.scene.room.width.value_mm).toBeGreaterThan(0);
    expect(made.notes.every((n) => n.message.length > 0)).toBe(true);
    // W0.03: the room design is filed under the plan's home project.
    const [dp] = await h.db.sql<{ hp: string | null; plan_hp: string | null }[]>`
      SELECT d.home_project_id AS hp, p.project_id AS plan_hp FROM design_projects d, home_plans p
       WHERE d.id = ${made.design_project_id} AND p.id = ${p.id}`;
    expect(dp!.hp).not.toBeNull();
    expect(dp!.hp).toBe(dp!.plan_hp);

    const second = await open(ho.token, p.id, p.roomId).expect(409);
    expect(code(second.body)).toBe('ROOM_ALREADY_LINKED');
    expect(second.body.error.details.design_project_id).toBe(made.design_project_id);

    const list = PlanRoomLinkList.parse(
      (await api('get', `/plans/${p.id}/room-links`, ho.token).expect(200)).body,
    );
    expect(list.items.map((l) => l.id)).toEqual([made.link.id]);
  });

  it('the phone reads the link on its own route; nothing to review until a side changes', async () => {
    const p = await newPlan(ho.token);
    const made = CreateRoomLinkResult.parse(
      (await open(ho.token, p.id, p.roomId).expect(201)).body,
    );
    const link = PlanLinkForDesign.parse(
      (
        await api('get', `/design/projects/${made.design_project_id}/plan-link`, ho.token).expect(
          200,
        )
      ).body,
    );
    expect(link).toMatchObject({
      plan_id: p.id,
      plan_title: 'Flat 4B',
      room_name: 'Bedroom',
      needs_review: false,
      differences: [],
    });
  });

  it('a plan change shows as differences, is never applied, and hides once reviewed', async () => {
    const p = await newPlan(ho.token);
    const made = CreateRoomLinkResult.parse(
      (await open(ho.token, p.id, p.roomId).expect(201)).body,
    );
    await api('put', `/plans/${p.id}`, ho.token)
      .send({ base_version: 1, scene: rectPlan(4_200, 3_000) })
      .expect(200);

    const diff = RoomLinkDifferences.parse(
      (
        await api('get', `/plans/${p.id}/room-links/${made.link.id}/differences`, ho.token).expect(
          200,
        )
      ).body,
    );
    expect(diff.status).toBe('changed');
    expect(diff.link.plan_changed).toBe(true);
    expect(diff.differences.some((d) => d.kind === 'size' && d.changed_in === 'plan')).toBe(true);
    expect(diff.differences.every((d) => !/sync|automatic/i.test(d.message))).toBe(true);

    const phone = PlanLinkForDesign.parse(
      (
        await api('get', `/design/projects/${made.design_project_id}/plan-link`, ho.token).expect(
          200,
        )
      ).body,
    );
    expect(phone.needs_review).toBe(true);
    expect(phone.differences_count).toBe(phone.differences.length);
    // The room design itself did not move.
    const project = await api('get', `/design/projects/${made.design_project_id}`, ho.token).expect(
      200,
    );
    expect(project.body.version).toBe(1);

    // Ahead of current is refused; at current, the banner hides.
    await api('post', `/plans/${p.id}/room-links/${made.link.id}/reviewed`, ho.token)
      .send({ plan_version: 3, design_version: 1 })
      .expect(409);
    const reviewed = PlanRoomLink.parse(
      (
        await api('post', `/plans/${p.id}/room-links/${made.link.id}/reviewed`, ho.token)
          .send({ plan_version: 2, design_version: 1 })
          .expect(200)
      ).body,
    );
    expect(reviewed.plan_changed).toBe(false);
    const after = PlanLinkForDesign.parse(
      (
        await api('get', `/design/projects/${made.design_project_id}/plan-link`, ho.token).expect(
          200,
        )
      ).body,
    );
    expect(after.needs_review).toBe(false);
  });

  it('stage 2: room designer changes are previewed, then written to the plan only when asked', async () => {
    const p = await newPlan(ho.token);
    const made = CreateRoomLinkResult.parse(
      (await open(ho.token, p.id, p.roomId).expect(201)).body,
    );
    const project = await api('get', `/design/projects/${made.design_project_id}`, ho.token).expect(
      200,
    );
    const scene = project.body.scene as { room: { width: { value_mm: number } } };
    const wider = {
      ...scene,
      room: { ...scene.room, width: { ...scene.room.width, value_mm: 4_000 } },
    };
    await api('put', `/design/projects/${made.design_project_id}/scene`, ho.token)
      .send({ base_version: 1, scene: wider })
      .expect(200);
    const url = `/plans/${p.id}/room-links/${made.link.id}/apply-room-changes`;

    // Stale versions are refused.
    await api('post', url, ho.token)
      .send({ plan_version: 1, design_version: 1, preview: true })
      .expect(409);

    // A preview lists the change and writes nothing.
    const preview = RoomChangesApplied.parse(
      (
        await api('post', url, ho.token)
          .send({ plan_version: 1, design_version: 2, preview: true })
          .expect(200)
      ).body,
    );
    expect(preview.preview).toBe(true);
    expect(preview.applied.map((d) => d.key)).toEqual(['width']);
    expect(preview.plan_version).toBe(1);
    const still = PlanDetail.parse((await api('get', `/plans/${p.id}`, ho.token).expect(200)).body);
    expect(still.current_version).toBe(1);

    // Applying writes one plan version; the width is then in step.
    const applied = RoomChangesApplied.parse(
      (
        await api('post', url, ho.token)
          .send({ plan_version: 1, design_version: 2, preview: false })
          .expect(200)
      ).body,
    );
    expect(applied.plan_version).toBe(2);
    expect(applied.link.plan_changed).toBe(false);
    expect(applied.link.room_changed).toBe(false);
    const diff = RoomLinkDifferences.parse(
      (
        await api('get', `/plans/${p.id}/room-links/${made.link.id}/differences`, ho.token).expect(
          200,
        )
      ).body,
    );
    expect(diff.differences.filter((d) => d.kind === 'size')).toEqual([]);

    // Another member cannot apply.
    await api('post', url, other.token)
      .send({ plan_version: 2, design_version: 2, preview: true })
      .expect(404);
  });

  it('a room that is not closed by walls is refused with the reason, and nothing is made', async () => {
    const blank = createBlankPlan('Open plot');
    const scene: PlanScene = {
      ...blank,
      rooms: [
        {
          id: 'loose',
          level_id: 'l1',
          name: 'Hall',
          type: 'living',
          anchor: { x_mm: 1_000, y_mm: 1_000 },
          finishes: null,
        },
      ],
    };
    const p = await newPlan(ho.token, scene);
    const before = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM design_projects WHERE owner_user_id = ${ho.userId}`;
    const res = await open(ho.token, p.id, 'loose').expect(422);
    expect(code(res.body)).toBe('ROOM_NOT_PROJECTABLE');
    expect(res.body.error.details.reason).toBe('ROOM_NOT_CLOSED');
    const after = await h.db.sql<{ n: number }[]>`
      SELECT count(*)::int AS n FROM design_projects WHERE owner_user_id = ${ho.userId}`;
    expect(after[0]!.n).toBe(before[0]!.n);
    await open(ho.token, p.id, 'no-such-room').expect(404);
  });

  it('unlink removes only the link; deleting the room design removes the link', async () => {
    const p = await newPlan(ho.token);
    const made = CreateRoomLinkResult.parse(
      (await open(ho.token, p.id, p.roomId).expect(201)).body,
    );
    await api('delete', `/plans/${p.id}/room-links/${made.link.id}`, ho.token).expect(204);
    await api('get', `/design/projects/${made.design_project_id}`, ho.token).expect(200);
    await api('get', `/plans/${p.id}`, ho.token).expect(200);
    await api('get', `/design/projects/${made.design_project_id}/plan-link`, ho.token).expect(404);

    const again = CreateRoomLinkResult.parse(
      (await open(ho.token, p.id, p.roomId).expect(201)).body,
    );
    await h.db.sql`DELETE FROM design_projects WHERE id = ${again.design_project_id}`;
    const left = await h.db.sql`SELECT 1 FROM plan_room_links WHERE id = ${again.link.id}`;
    expect(left).toHaveLength(0);
  });

  it('another member sees nothing; a switch off answers 404', async () => {
    const p = await newPlan(ho.token);
    const made = CreateRoomLinkResult.parse(
      (await open(ho.token, p.id, p.roomId).expect(201)).body,
    );
    await open(other.token, p.id, p.roomId).expect(404);
    await api('get', `/plans/${p.id}/room-links`, other.token).expect(404);
    await api('get', `/plans/${p.id}/room-links/${made.link.id}/differences`, other.token).expect(
      404,
    );
    await api('post', `/plans/${p.id}/room-links/${made.link.id}/reviewed`, other.token)
      .send({ plan_version: 1, design_version: 1 })
      .expect(404);
    await api('delete', `/plans/${p.id}/room-links/${made.link.id}`, other.token).expect(404);
    await api('get', `/design/projects/${made.design_project_id}/plan-link`, other.token).expect(
      404,
    );

    await setFlag('features.design_studio', false);
    await open(ho.token, p.id, p.roomId).expect(404);
    await api('get', `/design/projects/${made.design_project_id}/plan-link`, ho.token).expect(404);
    await setFlag('features.design_studio', true);
    await setFlag('features.plan_studio', false);
    await api('get', `/design/projects/${made.design_project_id}/plan-link`, ho.token).expect(404);
    await api('get', `/plans/${p.id}/room-links`, ho.token).expect(404);
  });
});
