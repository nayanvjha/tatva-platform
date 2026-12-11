import { randomUUID } from 'node:crypto';
import {
  ApplyPartCommandsResult,
  PartsView,
  PlanComparison,
  PlanDetail,
  type PlanFurniture,
  PlanScene,
} from '@tatva/contracts';
import { applyPlanCommands, createBlankPlan } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * AHS-P02.5 part B: the part routes against the real database. Idempotent replay, 409 on a stale
 * base, 404 with the switch off, FORBIDDEN for a viewer, the allow-list, and a plain save that
 * cannot write a part spec.
 */
let h: Harness;
let k: ReturnType<typeof conversationKit>;
let owner: { token: string; userId: string };
let viewer: { token: string; userId: string };
let stranger: { token: string; userId: string };

const server = () => k.server();
const setSwitch = (key: string, value: object) =>
  h.db.sql`UPDATE settings SET value = value || ${JSON.stringify(value)}::jsonb WHERE key = ${key}`;

function scene(): PlanScene {
  const p = applyPlanCommands(createBlankPlan('Dining flat'), [
    {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 5_000,
      h_mm: 4_000,
      name: 'Dining',
      room_type: 'living',
    },
  ]);
  const table: PlanFurniture = {
    id: 'table_1',
    level_id: p.levels[0]!.id,
    item: { kind: 'generic', ref: 'dining_table', variant_ref: null, label: 'Table' },
    category: 'dining_table',
    x_mm: 2_500,
    y_mm: 2_000,
    rotation_deg: 0,
    size: {
      width_mm: 1_200,
      depth_mm: 600,
      height_mm: 750,
      source: 'generic_standard',
      note: null,
    },
    elevation_mm: 0,
    front_access: 'none',
    floor_layer: false,
    layer_id: null,
    locked: false,
  };
  return PlanScene.parse({ ...p, furniture: [table] });
}

async function plan(): Promise<string> {
  const p = PlanDetail.parse(
    (
      await request(server())
        .post('/api/v1/plans')
        .set(bearer(owner.token))
        .send({ scene: scene() })
        .expect(201)
    ).body,
  );
  await h.db.sql`INSERT INTO plan_members (plan_id, user_id, role, status, invited_by)
                 VALUES (${p.id}, ${viewer.userId}, 'viewer', 'active', ${owner.userId})`;
  return p.id;
}

const SET = {
  type: 'set_part_spec',
  furniture_id: 'table_1',
  family: 'table',
  params: { overall_width: 1200, overall_depth: 600, table_height: 450 },
};
const apply = (token: string, planId: string, body: object, key: string = randomUUID()) =>
  request(server())
    .post(`/api/v1/plans/${planId}/parts/apply`)
    .set(bearer(token))
    .set('Idempotency-Key', key)
    .send(body);
const head = async (planId: string) =>
  Number(
    (
      await h.db.sql<
        { v: number }[]
      >`SELECT current_version AS v FROM home_plans WHERE id = ${planId}`
    )[0]!.v,
  );

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 13 });
  k = conversationKit(h, '98134');
  await setSwitch('features.plan_studio', { enabled: true });
  await setSwitch('features.part_model', { enabled: true });
  owner = await k.homeowner('Asha Rao', 'homeowner');
  viewer = await k.homeowner('Kabir Shah', 'homeowner');
  stranger = await k.homeowner('Ravi Kumar', 'homeowner');
});
afterAll(async () => {
  await setSwitch('features.part_model', { enabled: false });
  await h?.close();
});

describe('plan parts (AHS-P02.5 part B)', () => {
  it('applies set_part_spec as one new version, and a replay with the same key answers the same', async () => {
    const id = await plan();
    const key = randomUUID();
    const body = { base_version: 1, object_id: 'table_1', commands: [SET] };
    const res = await apply(owner.token, id, body, key);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const first = ApplyPartCommandsResult.parse(res.body);
    expect(first).toMatchObject({ version: 2, validation_record_ids: [] });
    // AHS-P03.2: every part is new, so every row is `added`; the replay recomputes the same rows.
    expect(first.diff.map((r) => r.change)).toEqual(Array(5).fill('added'));
    expect(first.piece).toMatchObject({ envelope_before: null, envelope_after: [1200, 600, 450] });
    const again = await apply(owner.token, id, body, key);
    expect(again.status).toBe(200);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.body).toEqual(res.body);
    expect(await head(id)).toBe(2);
    const view = PartsView.parse(
      (
        await request(server())
          .get(`/api/v1/plans/${id}/parts`)
          .set(bearer(viewer.token))
          .expect(200)
      ).body,
    );
    expect(view.version).toBe(2);
    expect(view.pieces.map((p) => p.object_id)).toEqual(['table_1']);
    expect(view.pieces[0]!.part_spec.envelope).toEqual([1200, 600, 450]);
    // The older version had none.
    const v1 = PartsView.parse(
      (
        await request(server())
          .get(`/api/v1/plans/${id}/parts?version=1`)
          .set(bearer(owner.token))
          .expect(200)
      ).body,
    );
    expect(v1.pieces).toEqual([]);
  });

  it('answers 409 on a stale base version and saves nothing', async () => {
    const id = await plan();
    await apply(owner.token, id, { base_version: 1, object_id: 'table_1', commands: [SET] }).expect(
      200,
    );
    const res = await apply(owner.token, id, {
      base_version: 1,
      object_id: 'table_1',
      commands: [SET],
    });
    expect(res.status).toBe(409);
    expect(errorOf(res.body).code).toBe('DESIGN_VERSION_CONFLICT');
    expect(await head(id)).toBe(2);
  });

  it('a viewer is FORBIDDEN, a stranger NOT_FOUND', async () => {
    const id = await plan();
    const body = { base_version: 1, object_id: 'table_1', commands: [SET] };
    const v = await apply(viewer.token, id, body);
    expect(v.status).toBe(403);
    expect(errorOf(v.body).code).toBe('FORBIDDEN');
    const s = await apply(stranger.token, id, body);
    expect(s.status).toBe(404);
    await request(server())
      .get(`/api/v1/plans/${id}/parts`)
      .set(bearer(stranger.token))
      .expect(404);
    expect(await head(id)).toBe(1);
  });

  it('only part commands and the two transforms: other placement is pointed at the plan commands; an unknown piece is 404', async () => {
    const id = await plan();
    const move = await apply(owner.token, id, {
      base_version: 1,
      object_id: 'table_1',
      commands: [{ type: 'resize_furniture', id: 'table_1', width_mm: 900, depth_mm: 900 }],
    });
    expect(move.status).toBe(422);
    expect(errorOf(move.body).code).toBe('PART_SPEC_INVALID');
    expect(errorOf(move.body).details).toEqual({ rule: 'part.route_placement', param: null });
    const odd = await apply(owner.token, id, {
      base_version: 1,
      object_id: 'table_1',
      commands: [{ type: 'delete_plan' }],
    });
    expect(errorOf(odd.body).details).toMatchObject({ rule: 'part.unknown_command' });
    const other = await apply(owner.token, id, {
      base_version: 1,
      object_id: 'table_1',
      commands: [{ ...SET, furniture_id: 'sofa_9' }],
    });
    expect(errorOf(other.body).details).toMatchObject({ rule: 'part.object_mismatch' });
    const missing = await apply(owner.token, id, {
      base_version: 1,
      object_id: 'sofa_9',
      commands: [{ ...SET, furniture_id: 'sofa_9' }],
    });
    expect(missing.status).toBe(404);
    const bad = await apply(owner.token, id, {
      base_version: 1,
      object_id: 'table_1',
      commands: [{ ...SET, params: { ...SET.params, table_height: 5 } }],
    });
    expect(bad.status).toBe(422);
    expect(errorOf(bad.body).code).toBe('PART_SPEC_INVALID');
    expect(JSON.stringify(errorOf(bad.body).details)).not.toContain('"5"');
    expect(await head(id)).toBe(1);
  });

  it('a locked piece is PLAN_LOCKED; clearing a piece with no parts writes no version', async () => {
    const id = await plan();
    const none = await apply(owner.token, id, {
      base_version: 1,
      object_id: 'table_1',
      commands: [{ type: 'clear_part_spec', furniture_id: 'table_1' }],
    });
    expect(none.status).toBe(200);
    expect(none.body).toEqual({ version: 1, validation_record_ids: [], diff: [], piece: null });
    expect(await head(id)).toBe(1);
    const locked = {
      ...scene(),
      furniture: scene().furniture.map((f) => ({ ...f, locked: true })),
    };
    await request(server())
      .put(`/api/v1/plans/${id}`)
      .set(bearer(owner.token))
      .send({ base_version: 1, scene: locked })
      .expect(200);
    const res = await apply(owner.token, id, {
      base_version: 2,
      object_id: 'table_1',
      commands: [SET],
    });
    expect(res.status).toBe(409);
    expect(errorOf(res.body).code).toBe('PLAN_LOCKED');
    expect(await head(id)).toBe(2);
  });

  it('AHS-P03.2: set_part_dimension and a turn answer the diff; a replay answers the same; a leg height is refused', async () => {
    const id = await plan();
    await apply(owner.token, id, { base_version: 1, object_id: 'table_1', commands: [SET] }).expect(
      200,
    );
    const key = randomUUID();
    const body = {
      base_version: 2,
      object_id: 'table_1',
      commands: [
        {
          type: 'set_part_dimension',
          furniture_id: 'table_1',
          part_id: 'top',
          axis: 'x',
          value_mm: 1400,
        },
        { type: 'rotate_furniture', id: 'table_1', rotation_deg: 90 },
      ],
    };
    const res = await apply(owner.token, id, body, key);
    expect(res.status, JSON.stringify(res.body)).toBe(200);
    const out = ApplyPartCommandsResult.parse(res.body);
    expect(out.version).toBe(3);
    expect(out.diff.map((r) => r.part_id)).toEqual(['top', 'leg_br', 'leg_fr']);
    expect(out.diff[0]).toMatchObject({
      change: 'changed',
      params_changed: ['overall_width'],
      bbox_after: { min: [0, 0, 425], max: [1400, 600, 450] },
    });
    expect(out.piece).toMatchObject({
      envelope_before: [1200, 600, 450],
      envelope_after: [1400, 600, 450],
      at_after: { rotation_deg: 90 },
      spec_changed: true,
      footprint_changed: true,
    });
    const again = await apply(owner.token, id, body, key);
    expect(again.headers['idempotent-replayed']).toBe('true');
    expect(again.body).toEqual(res.body);
    const leg = await apply(owner.token, id, {
      base_version: 3,
      object_id: 'table_1',
      commands: [
        {
          type: 'set_part_dimension',
          furniture_id: 'table_1',
          part_id: 'leg_fl',
          axis: 'z',
          value_mm: 700,
        },
      ],
    });
    expect(leg.status).toBe(422);
    expect(errorOf(leg.body).details).toEqual({ rule: 'part.no_driving_param', param: 'axis' });
    expect(await head(id)).toBe(3);
  });

  it('a plain save cannot write a part spec, and keeps the stored one', async () => {
    const id = await plan();
    // A crafted save carrying a spec the server never made.
    const crafted = applyPlanCommands(scene(), [SET as never]);
    const saved = PlanDetail.parse(
      (
        await request(server())
          .put(`/api/v1/plans/${id}`)
          .set(bearer(owner.token))
          .send({ base_version: 1, scene: crafted })
          .expect(200)
      ).body,
    );
    expect(saved.scene.furniture[0]!.part_spec).toBeUndefined();
    // Made by the part commands, then a plain save without it: the stored spec stays.
    await apply(owner.token, id, { base_version: 2, object_id: 'table_1', commands: [SET] }).expect(
      200,
    );
    const after = PlanDetail.parse(
      (
        await request(server())
          .put(`/api/v1/plans/${id}`)
          .set(bearer(owner.token))
          .send({ base_version: 3, scene: scene() })
          .expect(200)
      ).body,
    );
    expect(after.scene.furniture[0]!.part_spec?.family).toBe('table');
  });

  it('404 on both routes while the switch is off', async () => {
    const id = await plan();
    await setSwitch('features.part_model', { enabled: false });
    try {
      await request(server()).get(`/api/v1/plans/${id}/parts`).set(bearer(owner.token)).expect(404);
      const res = await apply(owner.token, id, {
        base_version: 1,
        object_id: 'table_1',
        commands: [SET],
      });
      expect(res.status).toBe(404);
    } finally {
      await setSwitch('features.part_model', { enabled: true });
    }
  });

  it('AHS-P03.6: compare carries parts only while the switch is on; a stranger gets 404', async () => {
    const id = await plan();
    await apply(owner.token, id, { base_version: 1, object_id: 'table_1', commands: [SET] }).expect(
      200,
    );
    const edit = {
      type: 'edit_part_params',
      furniture_id: 'table_1',
      params: { table_height: 500 },
    };
    await apply(owner.token, id, {
      base_version: 2,
      object_id: 'table_1',
      commands: [edit],
    }).expect(200);
    const get = (token: string) =>
      request(server()).get(`/api/v1/plans/${id}/compare?a=2&b=3`).set(bearer(token));
    const on = PlanComparison.parse((await get(owner.token).expect(200)).body);
    expect(on.parts).toHaveLength(1);
    expect(on.parts![0]).toMatchObject({ object_id: 'table_1', change: 'changed' });
    expect(on.parts![0]!.spec_hash_before).toMatch(/^[0-9a-f]{64}$/);
    expect(on.parts![0]!.spec_hash_after).not.toBe(on.parts![0]!.spec_hash_before);
    await get(stranger.token).expect(404);
    await setSwitch('features.part_model', { enabled: false });
    try {
      const off = PlanComparison.parse((await get(owner.token).expect(200)).body);
      expect('parts' in off).toBe(false);
    } finally {
      await setSwitch('features.part_model', { enabled: true });
    }
  });
});
