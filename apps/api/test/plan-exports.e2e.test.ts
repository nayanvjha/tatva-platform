import { randomUUID } from 'node:crypto';
import { PlanDetail, PlanExport, type PlanScene } from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan } from '@tatva/design';
import { A3_SET_JOB, PLAN_SHEETS_JOB, type Storage } from '@tatva/storage';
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

describe('combined A3 drawing set API (Scenario 2 W2.10)', () => {
  const include = { plans: true, elevations: true, sections: true, rcp: true, schedules: true };
  const startSet = (token: string, id: string, b: object = { include }) =>
    request(server()).post(`${BASE}/${id}/exports/a3-set`).set(bearer(token)).send(b);
  const member = (planId: string, userId: string, role: 'editor' | 'commenter' | 'viewer') =>
    h.db.sql`INSERT INTO plan_members (plan_id, user_id, role, status, invited_by)
             VALUES (${planId}, ${userId}, ${role}, 'active', ${ho.userId})`;
  const issue = async (planId: string, version: number, revision: string, sequence: number) => {
    const [row] = await h.db.sql<{ id: string }[]>`
      INSERT INTO drawing_issues (plan_id, version, sequence, revision, purpose, paper, lint_summary,
                                  status_at_issue, issued_by)
      VALUES (${planId}, ${version}, ${sequence}, ${revision}, 'client_approval', 'A3',
              '{"errors":0,"warnings":0}'::jsonb, 'user_edited', ${ho.userId})
      RETURNING id`;
    return row!.id;
  };
  let editor: { token: string; userId: string };
  let viewer: { token: string; userId: string };
  let commenter: { token: string; userId: string };
  beforeAll(async () => {
    editor = await k.homeowner('Nisha Verma', 'homeowner');
    viewer = await k.homeowner('Kabir Shah', 'homeowner');
    commenter = await k.homeowner('Ira Menon', 'homeowner');
  });

  it('AC-06: queues one set (201), returns the active one (200), and keeps the issue on the row', async () => {
    const p = await plan(ho.token, 'Set house');
    const rev = await issue(p.id, 1, 'A', 1);
    const first = await startSet(ho.token, p.id, { include, issue_id: rev }).expect(201);
    const exp = PlanExport.parse(first.body);
    expect(exp).toMatchObject({
      kind: 'a3_set',
      status: 'queued',
      issue_id: rev,
      file_name: 'Set house, drawing set v1 rev A A3.pdf',
    });
    const job = await jobs.getJob(`j39a-${exp.id}`);
    expect(job?.name).toBe(A3_SET_JOB);
    expect(job?.data).toEqual({ export_id: exp.id });
    const again = await startSet(ho.token, p.id).expect(200);
    expect(again.body.id).toBe(exp.id);
    expect(
      await h.db.sql`SELECT 1 FROM plan_exports WHERE plan_id = ${p.id} AND kind = 'a3_set'`,
    ).toHaveLength(1);
    // Ceiling plans are switched off in the seed: the stored parts drop them and say so.
    const [row] = await h.db.sql<{ options: { include: { rcp: boolean }; rcp_off?: boolean } }[]>`
      SELECT options FROM plan_exports WHERE id = ${exp.id}`;
    expect(row!.options.include.rcp).toBe(false);
    expect(row!.options.rcp_off).toBe(true);
    // A sheets export of the same plan is a different kind and is not affected.
    await start(ho.token, p.id).expect(201);
  });

  it('AC-05: an editor queues a set; a viewer and a commenter get 403; a stranger gets 404', async () => {
    const p = await plan(ho.token);
    await member(p.id, editor.userId, 'editor');
    await member(p.id, viewer.userId, 'viewer');
    await member(p.id, commenter.userId, 'commenter');
    const before = await h.db.sql`SELECT 1 FROM plan_exports WHERE plan_id = ${p.id}`;
    const refused = await startSet(viewer.token, p.id).expect(403);
    expect(errorOf(refused.body).code).toBe('FORBIDDEN');
    await startSet(commenter.token, p.id).expect(403);
    await startSet(other.token, p.id).expect(404);
    expect(await h.db.sql`SELECT 1 FROM plan_exports WHERE plan_id = ${p.id}`).toHaveLength(
      before.length,
    );
    const made = PlanExport.parse((await startSet(editor.token, p.id).expect(201)).body);
    // The viewer reads the set (and downloads it once ready) but cannot remove it.
    await request(server())
      .get(`${BASE}/${p.id}/exports/${made.id}`)
      .set(bearer(viewer.token))
      .expect(200);
    await request(server())
      .delete(`${BASE}/${p.id}/exports/${made.id}`)
      .set(bearer(viewer.token))
      .expect(403);
    // A sheets export stays the owner's only: the editor's GET of one is 404.
    const sheets = PlanExport.parse((await start(ho.token, p.id).expect(201)).body);
    await request(server())
      .get(`${BASE}/${p.id}/exports/${sheets.id}`)
      .set(bearer(editor.token))
      .expect(404);
    // DELETE by the editor cancels the running set.
    await request(server())
      .delete(`${BASE}/${p.id}/exports/${made.id}`)
      .set(bearer(editor.token))
      .expect(204);
    const [row] = await h.db.sql<{ status: string }[]>`
      SELECT status FROM plan_exports WHERE id = ${made.id}`;
    expect(row!.status).toBe('cancelled');
  });

  it('AC-04: an issue of another version, or of another plan, is 422 and writes no row', async () => {
    const p = await plan(ho.token);
    await request(server())
      .put(`${BASE}/${p.id}`)
      .set(bearer(ho.token))
      .send({ base_version: 1, scene: twoLevels('Version two'), kind: 'autosave' })
      .expect(200);
    const v1Issue = await issue(p.id, 1, 'A', 1);
    const q = await plan(ho.token);
    const otherPlanIssue = await issue(q.id, 1, 'A', 1);
    for (const issueId of [v1Issue, otherPlanIssue]) {
      const res = await startSet(ho.token, p.id, { version: 2, include, issue_id: issueId }).expect(
        422,
      );
      expect(errorOf(res.body).code).toBe('ISSUE_NOT_FOR_VERSION');
    }
    expect(await h.db.sql`SELECT 1 FROM plan_exports WHERE plan_id = ${p.id}`).toHaveLength(0);
    // The same issue with its own version is accepted.
    await startSet(ho.token, p.id, { version: 1, include, issue_id: v1Issue }).expect(201);
  });

  it('refuses a set with nothing included (422) and a missing version (409)', async () => {
    const p = await plan(ho.token);
    const none = { plans: false, elevations: false, sections: false, rcp: false, schedules: false };
    const res = await startSet(ho.token, p.id, { include: none }).expect(422);
    expect(errorOf(res.body).code).toBe('A3_SET_EMPTY');
    await startSet(ho.token, p.id, { version: 9, include }).expect(409);
    await startSet(ho.token, p.id, { include: { plans: true } }).expect(400);
    expect(await h.db.sql`SELECT 1 FROM plan_exports WHERE plan_id = ${p.id}`).toHaveLength(0);
  });

  it('keeps the ceiling plans when plan_ceilings is on', async () => {
    const p = await plan(ho.token);
    await setSwitch('features.plan_ceilings', { enabled: true });
    try {
      const exp = PlanExport.parse((await startSet(ho.token, p.id).expect(201)).body);
      const [row] = await h.db.sql<{ options: { include: { rcp: boolean }; rcp_off?: boolean } }[]>`
        SELECT options FROM plan_exports WHERE id = ${exp.id}`;
      expect(row!.options.include.rcp).toBe(true);
      expect(row!.options.rcp_off).toBeUndefined();
    } finally {
      await setSwitch('features.plan_ceilings', { enabled: false });
    }
  });
});
