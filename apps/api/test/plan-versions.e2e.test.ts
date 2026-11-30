import {
  HomeProjectDetail,
  PlanComparison,
  PlanDetail,
  PlanVersionDetailWithLocks,
  PlanVersionList,
  type PlanScene,
} from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createHarness, type Harness } from './harness';
import { bearer, memberFactory } from './member';

/**
 * BF-081 running DS-011: version history, restore as a new version, alternatives as sibling plans
 * and compare by room id. Owner only; versions are never edited or deleted.
 */
let h: Harness;
let ho: { token: string; userId: string };
let other: { token: string; userId: string };
const server = () => h.app.getHttpServer();
const as = (t: string) => ({
  get: (p: string) => request(server()).get(p).set(bearer(t)),
  post: (p: string, b: object = {}) => request(server()).post(p).set(bearer(t)).send(b),
  put: (p: string, b: object) => request(server()).put(p).set(bearer(t)).send(b),
  del: (p: string) => request(server()).delete(p).set(bearer(t)),
});

function plan(name: string, rooms = 1): PlanScene {
  let p = createBlankPlan(name);
  for (let i = 0; i < rooms; i++)
    p = applyPlanCommand(p, {
      type: 'add_rect_room',
      x_mm: i * 3_000,
      y_mm: 0,
      w_mm: 3_000,
      h_mm: 3_000,
      name: i === 0 ? 'Bedroom' : `Room ${i + 1}`,
      room_type: 'bedroom',
    });
  return p;
}

async function planWithVersions(token: string): Promise<PlanDetail> {
  const created = PlanDetail.parse(
    (
      await as(token)
        .post('/api/v1/plans', { scene: plan('History') })
        .expect(201)
    ).body,
  );
  await as(token)
    .put(`/api/v1/plans/${created.id}`, {
      base_version: 1,
      scene: plan('History', 2),
      kind: 'autosave',
    })
    .expect(200);
  return PlanDetail.parse(
    (
      await as(token)
        .put(`/api/v1/plans/${created.id}`, {
          base_version: 2,
          scene: plan('History', 3),
          kind: 'save',
          note: 'Three rooms',
        })
        .expect(200)
    ).body,
  );
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 5 });
  const make = memberFactory(h, '97500');
  ho = await make('Version Owner', 'homeowner');
  await h.valkey.flushdb();
  other = await make('Other Owner', 'homeowner');
  await h.db
    .sql`UPDATE settings SET value = '{"enabled":true}'::jsonb WHERE key = 'features.plan_studio'`;
});
afterAll(async () => {
  await h?.close();
});

describe('plan versions', () => {
  it('lists versions newest first with kind, note, author, paging and the autosave filter', async () => {
    const p = await planWithVersions(ho.token);
    const all = PlanVersionList.parse(
      (await as(ho.token).get(`/api/v1/plans/${p.id}/versions`).expect(200)).body,
    );
    expect(all.items.map((v) => [v.version, v.kind])).toEqual([
      [3, 'save'],
      [2, 'autosave'],
      [1, 'save'],
    ]);
    expect(all.items[0]!.note).toBe('Three rooms');
    expect(all.items[0]!.author.label).toBe('You');
    const page = PlanVersionList.parse(
      (await as(ho.token).get(`/api/v1/plans/${p.id}/versions?limit=2`).expect(200)).body,
    );
    expect(page.items.map((v) => v.version)).toEqual([3, 2]);
    const rest = PlanVersionList.parse(
      (
        await as(ho.token)
          .get(`/api/v1/plans/${p.id}/versions?limit=2&cursor=${page.next_cursor}`)
          .expect(200)
      ).body,
    );
    expect(rest.items.map((v) => v.version)).toEqual([1]);
    const named = PlanVersionList.parse(
      (await as(ho.token).get(`/api/v1/plans/${p.id}/versions?autosaves=false`).expect(200)).body,
    );
    expect(named.items.map((v) => v.version)).toEqual([3, 1]);
  });

  it('reads an old version and compares two', async () => {
    const p = await planWithVersions(ho.token);
    const v1 = PlanVersionDetailWithLocks.parse(
      (await as(ho.token).get(`/api/v1/plans/${p.id}/versions/1`).expect(200)).body,
    );
    expect(v1.scene.rooms).toHaveLength(1);
    const c = PlanComparison.parse(
      (await as(ho.token).get(`/api/v1/plans/${p.id}/compare?a=1&b=3`).expect(200)).body,
    );
    expect(c.rooms.added).toHaveLength(2);
    expect(c.totals.rooms_before).toBe(1);
    expect(c.totals.rooms_after).toBe(3);
    await as(ho.token).get(`/api/v1/plans/${p.id}/versions/99`).expect(404);
  });

  it('restore creates current + 1 with kind and restored_from; a stale base_version is 409', async () => {
    const p = await planWithVersions(ho.token);
    await as(ho.token)
      .post(`/api/v1/plans/${p.id}/versions/1/restore`, { base_version: 2 })
      .expect(409);
    const restored = PlanDetail.parse(
      (
        await as(ho.token)
          .post(`/api/v1/plans/${p.id}/versions/1/restore`, { base_version: 3 })
          .expect(201)
      ).body,
    );
    expect(restored.current_version).toBe(4);
    expect(restored.scene.rooms).toHaveLength(1);
    const list = PlanVersionList.parse(
      (await as(ho.token).get(`/api/v1/plans/${p.id}/versions`).expect(200)).body,
    );
    expect(list.items[0]).toMatchObject({
      version: 4,
      kind: 'restore',
      restored_from: 1,
      note: 'Restored from version 1',
    });
    // Nothing was changed or deleted: four rows, version 3 still has three rooms.
    const [n] = await h.db.sql<
      { n: number }[]
    >`SELECT count(*)::int AS n FROM home_plan_versions WHERE plan_id = ${p.id}`;
    expect(n?.n).toBe(4);
    const v3 = PlanVersionDetailWithLocks.parse(
      (await as(ho.token).get(`/api/v1/plans/${p.id}/versions/3`).expect(200)).body,
    );
    expect(v3.scene.rooms).toHaveLength(3);
  });

  it('tampered review entries in a stored version are dropped on restore', async () => {
    const p = await planWithVersions(ho.token);
    // W0.02 (FD-04): a stored version cannot be edited, so the tampered row is written as a new
    // version 4 (version 1 with forged reviews), then version 5 repeats version 3 as the current one.
    await h.db.sql`
      INSERT INTO home_plan_versions (plan_id, version, scene, findings, errors, warnings, status, created_by)
      SELECT plan_id, 4,
             jsonb_set(scene, '{reviews}', '[{"id":"rv1","kind":"professional","by":"x","at":"2026-11-16T00:00:00Z","note":"ok"}]'::jsonb),
             findings, errors, warnings, status, created_by
        FROM home_plan_versions WHERE plan_id = ${p.id} AND version = 1`;
    await h.db.sql`
      INSERT INTO home_plan_versions (plan_id, version, scene, findings, errors, warnings, status, created_by)
      SELECT plan_id, 5, scene, findings, errors, warnings, status, created_by
        FROM home_plan_versions WHERE plan_id = ${p.id} AND version = 3`;
    await h.db.sql`UPDATE home_plans SET current_version = 5 WHERE id = ${p.id}`;
    const restored = await as(ho.token).post(`/api/v1/plans/${p.id}/versions/4/restore`, {
      base_version: 5,
    });
    // Either the tampered row no longer parses as a scene (500, never stored) or the review is dropped.
    if (restored.status === 201) expect(PlanDetail.parse(restored.body).scene.reviews).toEqual([]);
    else expect(restored.status).toBe(500);
  });

  it('alternatives are sibling plans in the same project with based_on_*', async () => {
    const p = await planWithVersions(ho.token);
    const alt = PlanDetail.parse(
      (
        await as(ho.token)
          .post(`/api/v1/plans/${p.id}/alternatives`, { from_version: 2 })
          .expect(201)
      ).body,
    );
    expect(alt.title).toBe('History option B');
    expect(alt.project_id).toBe(p.project_id);
    expect(alt.scene.rooms).toHaveLength(2);
    const project = HomeProjectDetail.parse(
      (await as(ho.token).get(`/api/v1/home-projects/${p.project_id}`).expect(200)).body,
    );
    expect(project.plans.find((x) => x.id === alt.id)?.based_on_plan_id).toBe(p.id);
    const versions = PlanVersionList.parse(
      (await as(ho.token).get(`/api/v1/plans/${alt.id}/versions`).expect(200)).body,
    );
    expect(versions.items[0]!.kind).toBe('alternative');
    const pair = PlanComparison.parse(
      (await as(ho.token).get(`/api/v1/plans/compare?left=${p.id}&right=${alt.id}`).expect(200))
        .body,
    );
    expect(pair.totals.rooms_before).toBe(3);
    expect(pair.totals.rooms_after).toBe(2);
    const loose = PlanDetail.parse(
      (
        await as(ho.token)
          .post('/api/v1/plans', { scene: plan('Elsewhere') })
          .expect(201)
      ).body,
    );
    await as(ho.token).get(`/api/v1/plans/compare?left=${p.id}&right=${loose.id}`).expect(400);
  });

  it('another member gets 404; there is no route to delete or edit a version', async () => {
    const p = await planWithVersions(ho.token);
    const o = as(other.token);
    await o.get(`/api/v1/plans/${p.id}/versions`).expect(404);
    await o.get(`/api/v1/plans/${p.id}/versions/1`).expect(404);
    await o.get(`/api/v1/plans/${p.id}/compare?a=1&b=2`).expect(404);
    await o.post(`/api/v1/plans/${p.id}/versions/1/restore`, { base_version: 3 }).expect(404);
    await o.post(`/api/v1/plans/${p.id}/alternatives`, { from_version: 1 }).expect(404);
    const del = await as(ho.token).del(`/api/v1/plans/${p.id}/versions/1`);
    expect([404, 405]).toContain(del.status);
    const put = await as(ho.token).put(`/api/v1/plans/${p.id}/versions/1`, {});
    expect([404, 405]).toContain(put.status);
  });

  it('the version limit stops restore', async () => {
    await h.db
      .sql`UPDATE settings SET value = '{"plans_per_user":20,"versions_per_plan":3}'::jsonb WHERE key = 'limits.plans'`;
    const fresh = await memberFactory(h, '97510')('Limit Owner', 'homeowner');
    const p = await planWithVersions(fresh.token);
    await as(fresh.token)
      .post(`/api/v1/plans/${p.id}/versions/1/restore`, { base_version: 3 })
      .expect(422);
    await h.db
      .sql`UPDATE settings SET value = '{"plans_per_user":20,"versions_per_plan":500}'::jsonb WHERE key = 'limits.plans'`;
  });
});
