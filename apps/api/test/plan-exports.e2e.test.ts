import { randomUUID } from 'node:crypto';
import { PlanDetail, PlanExport, type PlanScene } from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan } from '@tatva/design';
import { PLAN_SHEETS_JOB, type Storage } from '@tatva/storage';
import type { Queue } from 'bullmq';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EXPORT_JOBS, STORAGE } from '../src/infra/infra.module';
import { conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * DS-063 drawing sheets routes (D-DS-250 to D-DS-256) against the real database, Valkey and the
 * SeaweedFS stand-in. J-39 itself is proved in the worker's plan-sheets test (stages, cancellation,
 * plan_gone, sweep); here the worker's progress and "ready" are written directly, as the board
 * export e2e does for J-25.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
let storage: Storage;
let jobs: Queue;
let ho: { token: string; userId: string };
let other: { token: string; userId: string };

const BASE = '/api/v1/plans';
const server = () => k.server();
const setSwitch = (key: string, value: object) =>
  h.db.sql`UPDATE settings SET value = value || ${JSON.stringify(value)}::jsonb WHERE key = ${key}`;
const body = {
  paper: 'A3',
  schedules: { doors: true, windows: true, furniture: true, materials: true },
};
const start = (token: string, id: string, b: object = body) =>
  request(server()).post(`${BASE}/${id}/exports/sheets`).set(bearer(token)).send(b);

function twoLevels(name = 'Our house'): PlanScene {
  const p = applyPlanCommand(createBlankPlan(name), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 8_000,
    h_mm: 6_000,
    name: 'Living',
    room_type: 'living',
  });
  return applyPlanCommand(p, {
    type: 'add_level',
    name: 'First floor',
    height_mm: 3_000,
    copy_from: 'l1',
    copy: 'all',
  });
}

async function plan(token: string, name?: string): Promise<PlanDetail> {
  return PlanDetail.parse(
    (
      await request(server())
        .post(BASE)
        .set(bearer(token))
        .send({ scene: twoLevels(name) })
        .expect(201)
    ).body,
  );
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 13 });
  k = conversationKit(h, '9890');
  storage = h.app.get<Storage>(STORAGE);
  jobs = h.app.get<Queue>(EXPORT_JOBS);
  await setSwitch('features.plan_studio', { enabled: true });
  await setSwitch('features.plan_sheets', { enabled: true });
  ho = await k.homeowner('Meera Pillai', 'homeowner');
  other = await k.homeowner('Arjun Rao', 'homeowner');
});

afterAll(async () => {
  await h?.close();
});

describe('plan drawing sheets API (DS-063)', () => {
  it('creates one export, returns the active one again, reports real stages, hands out a signed URL and deletes it after delivery', async () => {
    const p = await plan(ho.token, 'Flat 4B / "east"');
    const first = await start(ho.token, p.id).expect(201);
    const exp = PlanExport.parse(first.body);
    expect(exp).toMatchObject({
      plan_id: p.id,
      version: 1,
      kind: 'sheets',
      status: 'queued',
      stage: 'queued',
      url: null,
      file_name: 'Flat 4B east, drawing sheets v1 A3.pdf',
    });
    expect(JSON.stringify(first.body)).not.toContain('exports/plans');
    // Queued on the exports queue with the J-39 id.
    const job = await jobs.getJob(`j39-${exp.id}`);
    expect(job?.name).toBe(PLAN_SHEETS_JOB);
    expect(job?.data).toEqual({ export_id: exp.id });
    // A second request returns the active one with 200.
    const again = await start(ho.token, p.id).expect(200);
    expect(again.body.id).toBe(exp.id);
    const events = await h.db.sql<{ props: Record<string, unknown> }[]>`
      SELECT props FROM analytics_events WHERE name = 'plan_sheets_requested' AND entity_id = ${p.id}`;
    expect(events.map((e) => e.props)).toEqual([{ plan_id: p.id, paper: 'A3', level_count: 2 }]);

    // The stages J-39 writes, read back through GET in order.
    const seen: string[] = [];
    const read = async () =>
      PlanExport.parse(
        (
          await request(server())
            .get(`${BASE}/${p.id}/exports/${exp.id}`)
            .set(bearer(ho.token))
            .expect(200)
        ).body,
      );
    seen.push((await read()).stage);
    for (const [stage, done, total] of [
      ['reading_plan', 0, 0],
      ['drawing_sheets', 1, 3],
      ['drawing_sheets', 2, 3],
      ['writing_file', 3, 3],
    ] as const) {
      await h.db.sql`UPDATE plan_exports SET status = 'preparing', stage = ${stage},
                       progress_done = ${done}, progress_total = ${total} WHERE id = ${exp.id}`;
      const v = await read();
      seen.push(`${v.stage}${v.progress_total ? ` ${v.progress_done}/${v.progress_total}` : ''}`);
      expect(v.url).toBeNull();
    }
    const key = `exports/plans/${exp.id}.pdf`;
    await storage.write(key, Buffer.from('%PDF-1.7 test'), 'application/pdf');
    const [file] = await h.db.sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status, exif_stripped, moderation_status, derivation)
      VALUES (${ho.userId}, 'plan_export', ${key}, 'application/pdf', 13, 'clean', true, 'approved', 'plan_export') RETURNING id`;
    await h.db.sql`UPDATE plan_exports SET status = 'ready', stage = 'ready', file_id = ${file!.id},
                     page_count = 3, byte_size = 13 WHERE id = ${exp.id}`;
    const ready = await read();
    seen.push(ready.stage);
    expect(seen).toEqual([
      'queued',
      'reading_plan',
      'drawing_sheets 1/3',
      'drawing_sheets 2/3',
      'writing_file 3/3',
      'ready',
    ]);
    expect(ready).toMatchObject({ status: 'ready', page_count: 3, byte_size: 13 });
    expect(ready.url).toMatch(/^https?:\/\//);
    const life = Date.parse(ready.url_expires_at!) - Date.now();
    expect(life).toBeGreaterThan(200_000);
    expect(life).toBeLessThanOrEqual(300_000);

    await request(server())
      .delete(`${BASE}/${p.id}/exports/${exp.id}`)
      .set(bearer(ho.token))
      .expect(204);
    expect(await h.db.sql`SELECT 1 FROM plan_exports WHERE id = ${exp.id}`).toHaveLength(0);
    const [gone] = await h.db.sql<{ deleted: boolean }[]>`
      SELECT deleted_at IS NOT NULL AS deleted FROM files WHERE id = ${file!.id}`;
    expect(gone!.deleted).toBe(true);
    expect(await storage.head(key)).toBeNull();
    const [delivered] = await h.db.sql<{ props: Record<string, unknown> }[]>`
      SELECT props FROM analytics_events WHERE name = 'plan_sheets_delivered' AND entity_id = ${p.id}`;
    expect(delivered!.props).toEqual({ plan_id: p.id, page_count: 3 });
    await request(server())
      .get(`${BASE}/${p.id}/exports/${exp.id}`)
      .set(bearer(ho.token))
      .expect(404);
  });

  it('queues sheets for a plan with stored dimension lines (W1.04)', async () => {
    let scene = twoLevels('Dimensioned');
    const [a, b] = scene.nodes.filter((n) => n.level_id === 'l1');
    scene = applyPlanCommand(scene, {
      type: 'add_dimension',
      a: { type: 'node', node_id: a!.id },
      b: { type: 'node', node_id: b!.id },
      offset_mm: -900,
    });
    scene = applyPlanCommand(scene, {
      type: 'add_dimension',
      a: { type: 'point', x_mm: 1_000, y_mm: 1_500 },
      b: { type: 'point', x_mm: 3_450, y_mm: 1_500 },
      offset_mm: 300,
    });
    const p = PlanDetail.parse(
      (await request(server()).post(BASE).set(bearer(ho.token)).send({ scene }).expect(201)).body,
    );
    expect(p.scene.dimensions).toHaveLength(2);
    const exp = PlanExport.parse((await start(ho.token, p.id).expect(201)).body);
    expect(exp).toMatchObject({ plan_id: p.id, kind: 'sheets', status: 'queued' });
    expect((await jobs.getJob(`j39-${exp.id}`))?.data).toEqual({ export_id: exp.id });
  });

  it('cancels a running export, keeps it as cancelled for the sweep, and lets a new one start', async () => {
    const p = await plan(ho.token);
    const exp = PlanExport.parse((await start(ho.token, p.id).expect(201)).body);
    await h.db
      .sql`UPDATE plan_exports SET status = 'preparing', stage = 'drawing_sheets' WHERE id = ${exp.id}`;
    await request(server())
      .delete(`${BASE}/${p.id}/exports/${exp.id}`)
      .set(bearer(ho.token))
      .expect(204);
    const [row] = await h.db
      .sql`SELECT status, stage, failure_reason FROM plan_exports WHERE id = ${exp.id}`;
    expect(row).toEqual({ status: 'cancelled', stage: 'cancelled', failure_reason: 'cancelled' });
    const next = await start(ho.token, p.id).expect(201);
    expect(next.body.id).not.toBe(exp.id);
    // A second DELETE removes the cancelled row; no delivery event for an undelivered file.
    await request(server())
      .delete(`${BASE}/${p.id}/exports/${exp.id}`)
      .set(bearer(ho.token))
      .expect(204);
    expect(await h.db.sql`SELECT 1 FROM plan_exports WHERE id = ${exp.id}`).toHaveLength(0);
    expect(
      await h.db
        .sql`SELECT 1 FROM analytics_events WHERE name = 'plan_sheets_delivered' AND entity_id = ${p.id}`,
    ).toHaveLength(0);
  });

  it('reads an older version and chosen levels, and refuses a missing version or level', async () => {
    const p = await plan(ho.token);
    const scene = applyPlanCommand(p.scene, { type: 'set_name', name: 'Our house v2' });
    await request(server())
      .put(`${BASE}/${p.id}`)
      .set(bearer(ho.token))
      .send({ base_version: 1, scene })
      .expect(200);
    const missing = await start(ho.token, p.id, { ...body, version: 9 }).expect(409);
    expect(errorOf(missing.body).code).toBe('PLAN_VERSION_NOT_FOUND');
    const level = await start(ho.token, p.id, { ...body, levels: ['nope'] }).expect(422);
    expect(errorOf(level.body).code).toBe('PLAN_LEVEL_NOT_FOUND');
    const v1 = PlanExport.parse(
      (
        await start(ho.token, p.id, { ...body, version: 1, levels: ['l1'], paper: 'A4' }).expect(
          201,
        )
      ).body,
    );
    expect(v1).toMatchObject({ version: 1, file_name: 'Our house v2, drawing sheets v1 A4.pdf' });
    const [row] = await h.db.sql<{ options: Record<string, unknown> }[]>`
      SELECT options FROM plan_exports WHERE id = ${v1.id}`;
    expect(row!.options).toEqual({ ...body, paper: 'A4', levels: ['l1'] });
    const [event] = await h.db.sql<{ props: Record<string, unknown> }[]>`
      SELECT props FROM analytics_events WHERE name = 'plan_sheets_requested' AND entity_id = ${p.id}`;
    expect(event!.props).toEqual({ plan_id: p.id, paper: 'A4', level_count: 1 });
  });

  it('refuses a malformed body with 400 and an unknown export with 404', async () => {
    const p = await plan(ho.token);
    for (const bad of [
      { paper: 'A2', schedules: body.schedules },
      { paper: 'A4' },
      { ...body, notes: false },
      { ...body, levels: ['l1', 'l1'] },
    ]) {
      const res = await start(ho.token, p.id, bad).expect(400);
      expect(errorOf(res.body).code).toBe('VALIDATION_FAILED');
    }
    await request(server())
      .get(`${BASE}/${p.id}/exports/${randomUUID()}`)
      .set(bearer(ho.token))
      .expect(404);
    await request(server())
      .get(`${BASE}/${p.id}/exports/not-a-uuid`)
      .set(bearer(ho.token))
      .expect(404);
  });

  it("is the owner's only: another member gets the same 404, no session gets 401", async () => {
    const p = await plan(ho.token);
    const exp = PlanExport.parse((await start(ho.token, p.id).expect(201)).body);
    const theirs = await start(other.token, p.id).expect(404);
    expect(errorOf(theirs.body).code).toBe('NOT_FOUND');
    await request(server())
      .get(`${BASE}/${p.id}/exports/${exp.id}`)
      .set(bearer(other.token))
      .expect(404);
    await request(server())
      .delete(`${BASE}/${p.id}/exports/${exp.id}`)
      .set(bearer(other.token))
      .expect(404);
    expect(await h.db.sql`SELECT 1 FROM plan_exports WHERE id = ${exp.id}`).toHaveLength(1);
    await request(server()).post(`${BASE}/${p.id}/exports/sheets`).send(body).expect(401);
    await request(server()).get(`${BASE}/${p.id}/exports/${exp.id}`).expect(401);
  });

  it('answers 404 while either switch is off', async () => {
    const p = await plan(ho.token);
    const exp = PlanExport.parse((await start(ho.token, p.id).expect(201)).body);
    for (const [key, off, on] of [
      ['features.plan_sheets', { enabled: false }, { enabled: true }],
      ['features.plan_studio', { enabled: false }, { enabled: true }],
    ] as const) {
      await setSwitch(key, off);
      try {
        await start(ho.token, p.id).expect(404);
        await request(server())
          .get(`${BASE}/${p.id}/exports/${exp.id}`)
          .set(bearer(ho.token))
          .expect(404);
        await request(server())
          .delete(`${BASE}/${p.id}/exports/${exp.id}`)
          .set(bearer(ho.token))
          .expect(404);
      } finally {
        await setSwitch(key, on);
      }
    }
  });
});
