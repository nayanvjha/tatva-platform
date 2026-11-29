import {
  BOQ_DISCLAIMER,
  FinishSchedule,
  PlanBoq,
  PlanDetail,
  PlanMaterialBoq,
  type PlanScene,
} from '@tatva/contracts';
import { BOQ_CSV_HEADER, applyPlanCommand, createBlankPlan } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * DS-056: the bill of quantities routes against the real database. The BOQ is worked out on the
 * server from the stored version; quantities only, no rates (D-AID-09). Owner only, 404 while the
 * switch is off, `?version=n` reads an older version.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
let ho: { token: string; userId: string };
let other: { token: string; userId: string };

const BASE = '/api/v1/plans';
const server = () => k.server();
const setFlag = (key: string, enabled: boolean) =>
  h.db.sql`UPDATE settings SET value = ${JSON.stringify({ enabled })}::jsonb WHERE key = ${key}`;
const get = (token: string, path: string) => request(server()).get(path).set(bearer(token));

function room(name: string, title = 'Flat 4B / "east"'): PlanScene {
  return applyPlanCommand(createBlankPlan(title), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 3_000,
    h_mm: 3_000,
    name,
    room_type: 'bedroom',
  });
}

let planId = '';

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 13 });
  k = conversationKit(h, '9896');
  await setFlag('features.plan_studio', true);
  ho = await k.homeowner('Meera Pillai', 'homeowner');
  other = await k.homeowner('Arjun Rao', 'homeowner');
  const created = PlanDetail.parse(
    (
      await request(server())
        .post(BASE)
        .set(bearer(ho.token))
        .send({ scene: room('Bedroom') })
        .expect(201)
    ).body,
  );
  planId = created.id;
  // Version 2 renames the room and adds a second one.
  const v2 = applyPlanCommand(
    applyPlanCommand(created.scene, {
      type: 'update_room',
      id: created.scene.rooms[0]!.id,
      name: '=HYPERLINK("x")',
    }),
    {
      type: 'add_rect_room',
      x_mm: 3_000,
      y_mm: 0,
      w_mm: 3_000,
      h_mm: 3_000,
      name: 'Study',
      room_type: 'study',
    },
  );
  await request(server())
    .put(`${BASE}/${planId}`)
    .set(bearer(ho.token))
    .send({ base_version: 1, scene: v2 })
    .expect(200);
});

afterAll(async () => {
  await h?.close();
});

describe('plan bill of quantities API (DS-056)', () => {
  it('1. the owner reads the current version as JSON, with no money fields', async () => {
    const res = await get(ho.token, `${BASE}/${planId}/boq`).expect(200);
    const boq = PlanBoq.parse(res.body);
    expect(boq).toMatchObject({ plan_id: planId, version: 2, unit_preference: 'metric' });
    expect(boq.disclaimer).toBe(BOQ_DISCLAIMER);
    expect(boq.rooms.map((r) => r.room_name).sort()).toEqual(['=HYPERLINK("x")', 'Study']);
    expect(JSON.stringify(res.body)).not.toMatch(/"(rate|price|amount|currency)[a-z_]*":/i);
    // The same version gives the same answer (generated_at is the version's save time).
    const again = await get(ho.token, `${BASE}/${planId}/boq`).expect(200);
    expect(again.body).toEqual(res.body);
  });

  it('2. reads an older version with ?version and feet with ?units', async () => {
    const v1 = PlanBoq.parse(
      (await get(ho.token, `${BASE}/${planId}/boq?version=1`).expect(200)).body,
    );
    expect(v1.version).toBe(1);
    expect(v1.rooms.map((r) => r.room_name)).toEqual(['Bedroom']);
    const ft = PlanBoq.parse(
      (await get(ho.token, `${BASE}/${planId}/boq?units=imperial`).expect(200)).body,
    );
    expect(ft.unit_preference).toBe('imperial');
    expect(ft.rooms[0]!.lines.find((l) => l.category === 'flooring')!.unit).toBe('sq_ft');
    expect((await get(ho.token, `${BASE}/${planId}/boq?version=9`)).status).toBe(404);
    expect((await get(ho.token, `${BASE}/${planId}/boq?version=0`)).status).toBe(400);
    expect((await get(ho.token, `${BASE}/${planId}/boq?units=cubits`)).status).toBe(400);
  });

  it('3. downloads the CSV with a safe file name and a formula-safe cell', async () => {
    const res = await get(ho.token, `${BASE}/${planId}/boq.csv`).expect(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toBe(
      'attachment; filename="Flat-4B--east-v2-boq.csv"',
    );
    const text = res.text;
    expect(text.split('\r\n')[0]).toBe(BOQ_CSV_HEADER.join(','));
    expect(text).toContain(`"'=HYPERLINK(""x"")"`);
    expect(text).not.toMatch(/₹|\bINR\b|\brates?\b|\bprices?\b|\bamounts?\b/i);
    const v1 = await get(ho.token, `${BASE}/${planId}/boq.csv?version=1&units=imperial`).expect(
      200,
    );
    expect(v1.headers['content-disposition']).toContain('-v1-boq.csv');
    expect(v1.text).toContain('sq ft');
  });

  it('4. another member, a deleted plan and a bad id get 404; no session gets 401', async () => {
    expect((await get(other.token, `${BASE}/${planId}/boq`)).status).toBe(404);
    expect((await get(other.token, `${BASE}/${planId}/boq.csv`)).status).toBe(404);
    expect((await get(ho.token, `${BASE}/not-a-uuid/boq`)).status).toBe(404);
    expect((await request(server()).get(`${BASE}/${planId}/boq`)).status).toBe(401);
    const gone = PlanDetail.parse(
      (
        await request(server())
          .post(BASE)
          .set(bearer(ho.token))
          .send({ scene: room('Hall', 'Gone') })
          .expect(201)
      ).body,
    );
    await request(server()).delete(`${BASE}/${gone.id}`).set(bearer(ho.token)).expect(204);
    expect((await get(ho.token, `${BASE}/${gone.id}/boq`)).status).toBe(404);
  });

  it('5. answers 404 on both routes while the switch is off', async () => {
    await setFlag('features.plan_studio', false);
    try {
      expect((await get(ho.token, `${BASE}/${planId}/boq`)).status).toBe(404);
      expect((await get(ho.token, `${BASE}/${planId}/boq.csv`)).status).toBe(404);
    } finally {
      await setFlag('features.plan_studio', true);
    }
  });
});

describe('W2.08 finish schedule and material BOQ', () => {
  it('answers the finish schedule of a version with surface references and areas', async () => {
    const res = await get(ho.token, `${BASE}/${planId}/versions/2/finish-schedule`).expect(200);
    const sched = FinishSchedule.parse(res.body);
    expect(sched).toMatchObject({ schema: 'finish-schedule-1', plan_id: planId, version: 2 });
    const r = sched.rooms.find((x) => x.room_name === 'Study')!;
    expect(r.status).toBe('measured');
    const floor = r.surfaces.find((s) => s.surface === 'floor')!;
    expect(floor.surface_ref).toBe(`room:${r.room_id}:floor`);
    expect(floor.finish_id).not.toBeNull();
    expect(r.surfaces.filter((s) => s.surface === 'wall').length).toBeGreaterThanOrEqual(4);
    // Version 1 of the plan, and an unknown version.
    await get(ho.token, `${BASE}/${planId}/versions/1/finish-schedule`).expect(200);
    await get(ho.token, `${BASE}/${planId}/versions/9/finish-schedule`).expect(404);
  });

  it('answers 403 and no data to a member without access to the plan (AC-07)', async () => {
    const res = await get(other.token, `${BASE}/${planId}/versions/2/finish-schedule`).expect(403);
    expect(JSON.stringify(res.body)).not.toContain('surface_ref');
    await request(server()).get(`${BASE}/${planId}/versions/2/finish-schedule`).expect(401);
  });

  it('groups the BOQ by material with totals equal to the room lines', async () => {
    const m = PlanMaterialBoq.parse(
      (await get(ho.token, `${BASE}/${planId}/boq?group=material`).expect(200)).body,
    );
    const rooms = PlanBoq.parse((await get(ho.token, `${BASE}/${planId}/boq`).expect(200)).body);
    const floors = rooms.rooms.flatMap((r) => r.lines).filter((l) => l.category === 'flooring');
    const byFinish = new Map<string, number>();
    for (const l of floors)
      byFinish.set(l.finish_id ?? '', (byFinish.get(l.finish_id ?? '') ?? 0) + l.quantity);
    for (const l of m.lines.filter((x) => x.category === 'flooring')) {
      expect(l.rooms.reduce((s, r) => s + r.raw_mm, 0)).toBe(l.raw_mm);
      expect(Math.abs(l.quantity - byFinish.get(l.finish_id ?? '')!)).toBeLessThanOrEqual(0.02);
    }
    const csv = await get(ho.token, `${BASE}/${planId}/boq.csv?group=material`).expect(200);
    expect(csv.text.split('\r\n')[0]).toBe('Category,Finish,Room,Quantity,Unit,Surfaces');
    expect(csv.headers['content-disposition']).toContain('-boq-by-material.csv');
    expect(csv.text).not.toMatch(/rate|amount|price|currency|wastage/i);
  });

  it('refuses group=colour with a validation error (AC-06)', async () => {
    for (const path of [
      `${BASE}/${planId}/boq?group=colour`,
      `${BASE}/${planId}/boq.csv?group=colour`,
    ]) {
      const res = await get(ho.token, path).expect(400);
      expect(errorOf(JSON.parse(res.text)).code).toBe('VALIDATION_FAILED');
    }
  });

  it('refuses a saved face finish that is not a wall finish, and a dado above the ceiling', async () => {
    const detail = PlanDetail.parse((await get(ho.token, `${BASE}/${planId}`).expect(200)).body);
    const scene = detail.scene;
    const roomId = scene.rooms[0]!.id;
    const wallId = scene.walls[0]!.id;
    const withFace = {
      ...scene,
      rooms: scene.rooms.map((r) =>
        r.id === roomId ? { ...r, face_finishes: { [`${wallId}:0`]: 'marble-white' } } : r,
      ),
    };
    const bad = await request(server())
      .put(`${BASE}/${planId}`)
      .set(bearer(ho.token))
      .send({ base_version: detail.current_version, scene: withFace })
      .expect(400);
    expect(errorOf(bad.body)).toMatchObject({
      code: 'VALIDATION_FAILED',
      details: { field: `rooms.${roomId}.face_finishes.${wallId}:0` },
    });
    const withDado = {
      ...scene,
      rooms: scene.rooms.map((r) =>
        r.id === roomId ? { ...r, dado: { height_mm: 5_000, finish: 'paint-ivory' } } : r,
      ),
    };
    await request(server())
      .put(`${BASE}/${planId}`)
      .set(bearer(ho.token))
      .send({ base_version: detail.current_version, scene: withDado })
      .expect(400)
      .expect((r) =>
        expect(errorOf(r.body).details).toEqual({ field: `rooms.${roomId}.dado.height_mm` }),
      );
    const good = {
      ...scene,
      rooms: scene.rooms.map((r) =>
        r.id === roomId
          ? {
              ...r,
              face_finishes: { [`${wallId}:0`]: 'paint-terracotta' },
              dado: { height_mm: 1_200, finish: 'paint-olive' },
            }
          : r,
      ),
    };
    await request(server())
      .put(`${BASE}/${planId}`)
      .set(bearer(ho.token))
      .send({ base_version: detail.current_version, scene: good })
      .expect((r) => expect(r.status, JSON.stringify(r.body)).toBe(200));
  });
});
