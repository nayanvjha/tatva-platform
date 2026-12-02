import { randomUUID } from 'node:crypto';
import {
  PlanDetail,
  SpecColour,
  SpecificationLine,
  SpecificationList,
  type PlanScene,
} from '@tatva/contracts';
import { applyPlanCommands, createBlankPlan, specSubjects } from '@tatva/design';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';
import { ADMIN_ORIGIN, staffSession } from './staff-session';

/**
 * Scenario 2 W3.01: exact product specification lines (AC-01 to AC-08) against the real database.
 * Catalogue fixtures are written directly; the plan, the lines and the staff colour codes go
 * through the API.
 */
let h: Harness;
let k: ReturnType<typeof conversationKit>;
let owner: { token: string; userId: string };
let viewer: { token: string; userId: string };
let stranger: { token: string; userId: string };
let staffCookie: string;
let maker: string;
let wallPaint: string;
let floorTile: string;
let laminate: string;
let laminateNoSku: string;

const server = () => k.server();
const setSwitch = (key: string, value: object) =>
  h.db.sql`UPDATE settings SET value = value || ${JSON.stringify(value)}::jsonb WHERE key = ${key}`;

function scene(): PlanScene {
  return applyPlanCommands(createBlankPlan('Spec flat'), [
    {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 4_000,
      h_mm: 3_000,
      name: 'Living',
      room_type: 'living',
    },
  ]);
}
const wallOf = (s: PlanScene) => specSubjects(s).find((x) => x.kind === 'wall_face')!.id;

async function plan(): Promise<{ id: string; wall: string }> {
  const s = scene();
  const p = PlanDetail.parse(
    (
      await request(server())
        .post('/api/v1/plans')
        .set(bearer(owner.token))
        .send({ scene: s })
        .expect(201)
    ).body,
  );
  return { id: p.id, wall: wallOf(s) };
}
const put = (token: string, planId: string, lineId: string, body: object) =>
  request(server())
    .put(`/api/v1/plans/${planId}/specification/lines/${lineId}`)
    .set(bearer(token))
    .send(body);
const list = async (planId: string, token = owner.token) =>
  SpecificationList.parse(
    (
      await request(server())
        .get(`/api/v1/plans/${planId}/specification`)
        .set(bearer(token))
        .expect(200)
    ).body,
  );
const staffColour = (body: object) =>
  request(server())
    .post('/api/v1/admin/studio/catalogue/colours')
    .set('Cookie', staffCookie)
    .set('Origin', ADMIN_ORIGIN)
    .set('X-Action-Reason', encodeURIComponent('W3.01 fixture shade card codes'))
    .send(body);

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 12 });
  k = conversationKit(h, '9893');
  await setSwitch('features.plan_studio', { enabled: true });
  await setSwitch('features.plan_specification', { enabled: true });
  owner = await k.homeowner('Asha Rao', 'homeowner');
  viewer = await k.homeowner('Kabir Shah', 'homeowner');
  stranger = await k.homeowner('Ravi Kumar', 'homeowner');
  staffCookie = await staffSession(h, 'w301-ops@tatva.test', 'ops');
  const [m] = await h.db.sql<{ id: string }[]>`
    INSERT INTO catalogue_makers (slug, name) VALUES ('w301-maker', 'Fixture Paints and Boards')
    RETURNING id`;
  maker = m!.id;
  const [f1] = await h.db.sql<{ id: string }[]>`
    INSERT INTO catalogue_finishes (slug, label, family, tone, swatch_hex, surfaces, sheen)
    VALUES ('w301-matt-white', 'Matt white emulsion', 'paint', 'light', '#F4F1EA', '{wall,ceiling}', 'matt')
    RETURNING id`;
  wallPaint = f1!.id;
  const [f2] = await h.db.sql<{ id: string }[]>`
    INSERT INTO catalogue_finishes (slug, label, family, tone, swatch_hex, surfaces)
    VALUES ('w301-floor-tile', 'Ivory vitrified tile', 'tile', 'light', '#EDE6D6', '{floor}')
    RETURNING id`;
  floorTile = f2!.id;
  const [p] = await h.db.sql<{ id: string }[]>`
    INSERT INTO catalogue_products (maker_id, slug, name, category)
    VALUES (${maker}, 'w301-laminate', 'Fixture laminate', 'bed') RETURNING id`;
  const variant = async (code: string, sku: string | null) =>
    (
      await h.db.sql<{ id: string }[]>`
        INSERT INTO catalogue_variants (product_id, code, label, width_mm, depth_mm, height_mm,
                                        front_access, size_provenance, maker_sku)
        VALUES (${p!.id}, ${code}, '18 mm suede board', 2440, 1220, 18, 'none', 'demo_template', ${sku})
        RETURNING id`
    )[0]!.id;
  laminate = await variant('w301-a', 'FX-1042-SD');
  laminateNoSku = await variant('w301-b', null);
});
afterAll(async () => {
  await setSwitch('features.plan_specification', { enabled: false });
  await h?.close();
});

describe('plan specification (Scenario 2 W3.01)', () => {
  it('AC-02: staff cannot add an NCS code without a source; with one it is kept', async () => {
    const before = await h.db.sql`SELECT 1 FROM spec_colours`;
    const res = await staffColour({
      maker_id: maker,
      system: 'ncs',
      code: 'S 0502-Y',
      name: 'Warm white',
    });
    expect(res.status).toBe(422);
    expect(errorOf(res.body).code).toBe('SPEC_CODE_UNSOURCED');
    expect(await h.db.sql`SELECT 1 FROM spec_colours`).toHaveLength(before.length);
    const ok = await staffColour({
      maker_id: maker,
      system: 'maker',
      code: 'FX 7021',
      name: 'Warm ivory',
      sheen: 'matt',
      source_kind: 'maker_published',
      source_ref: 'Fixture shade card 2026, page 4',
    });
    expect(ok.status, JSON.stringify(ok.body)).toBe(201);
    const [audit] = await h.db.sql<{ action: string }[]>`
      SELECT action FROM audit_log WHERE action = 'catalogue.colour_create' LIMIT 1`;
    expect(audit?.action).toBe('catalogue.colour_create');
  });

  it('AC-01: a wall face line with a sourced paint code reads back maker, code, name, sheen and source', async () => {
    const colour = SpecColour.parse(
      (
        await staffColour({
          maker_id: maker,
          system: 'maker',
          code: 'FX 1001',
          name: 'Chalk',
          sheen: 'eggshell',
          source_kind: 'maker_published',
          source_ref: 'Fixture shade card 2026, page 7',
        }).expect(201)
      ).body,
    );
    const p = await plan();
    const lineId = randomUUID();
    const saved = SpecificationLine.parse(
      (
        await put(owner.token, p.id, lineId, {
          subject_kind: 'wall_face',
          subject_id: p.wall,
          colour_id: colour.id,
          requires_exact: true,
          coats: 2,
          state: 'proposed',
        }).expect(200)
      ).body,
    );
    expect(saved.product).toMatchObject({
      kind: 'colour',
      maker: 'Fixture Paints and Boards',
      code: 'FX 1001',
      name: 'Chalk',
      sheen: 'eggshell',
      source: 'maker_published: Fixture shade card 2026, page 7',
    });
    expect(saved).toMatchObject({
      state: 'proposed',
      proposed_at_version: 1,
      room_id: expect.any(String),
    });
    const got = await list(p.id, owner.token);
    expect(got.lines.map((l) => l.id)).toEqual([lineId]);
    const audits = await h.db.sql`
      SELECT 1 FROM audit_log WHERE action = 'plan.spec_line_create' AND entity_id = ${p.id}`;
    expect(audits).toHaveLength(1);
  });

  it('AC-03: exact product needed with only a finish (or a variant without a SKU) is refused', async () => {
    const p = await plan();
    for (const ref of [{ finish_id: wallPaint }, { variant_id: laminateNoSku }]) {
      const res = await put(owner.token, p.id, randomUUID(), {
        subject_kind: 'wall_face',
        subject_id: p.wall,
        ...ref,
        requires_exact: true,
        state: 'draft',
      });
      expect(res.status).toBe(422);
      expect(errorOf(res.body).code).toBe('SPEC_EXACT_REQUIRED');
    }
    expect((await list(p.id)).lines).toHaveLength(0);
  });

  it('AC-04: a viewer gets 403 and a stranger 404; the viewer can read', async () => {
    const p = await plan();
    await h.db.sql`INSERT INTO plan_members (plan_id, user_id, role, status, invited_by)
                   VALUES (${p.id}, ${viewer.userId}, 'viewer', 'active', ${owner.userId})`;
    const body = {
      subject_kind: 'wall_face',
      subject_id: p.wall,
      finish_id: wallPaint,
      requires_exact: false,
      state: 'draft',
    };
    const res = await put(viewer.token, p.id, randomUUID(), body).expect(403);
    expect(errorOf(res.body).code).toBe('FORBIDDEN');
    await put(stranger.token, p.id, randomUUID(), body).expect(404);
    expect((await list(p.id, viewer.token)).lines).toHaveLength(0);
  });

  it('offers the finishes that fit the surface, sourced colours and variants with their SKU', async () => {
    const p = await plan();
    const res = await request(server())
      .get(`/api/v1/plans/${p.id}/specification/options?subject_kind=wall_face`)
      .set(bearer(owner.token))
      .expect(200);
    const o = res.body as {
      finishes: { id: string }[];
      colours: { source_ref: string }[];
      variants: { sku: string | null }[];
    };
    const ids = o.finishes.map((f) => f.id);
    expect(ids).toContain(wallPaint);
    expect(ids).not.toContain(floorTile);
    expect(o.colours.every((c) => c.source_ref.length >= 3)).toBe(true);
    expect(o.variants.map((v) => v.sku)).toContain('FX-1042-SD');
  });

  it('AC-05: a floor tile on a wall face is refused', async () => {
    const p = await plan();
    const res = await put(owner.token, p.id, randomUUID(), {
      subject_kind: 'wall_face',
      subject_id: p.wall,
      finish_id: floorTile,
      requires_exact: false,
      state: 'draft',
    });
    expect(res.status).toBe(422);
    expect(errorOf(res.body).code).toBe('SPEC_SURFACE_MISMATCH');
  });

  it('AC-06 and AC-08: a retired variant keeps its code with a warning; the CSV holds the SKU', async () => {
    const p = await plan();
    const lineId = randomUUID();
    await put(owner.token, p.id, lineId, {
      subject_kind: 'wall_face',
      subject_id: p.wall,
      variant_id: laminate,
      requires_exact: true,
      state: 'draft',
    }).expect(200);
    await h.db.sql`UPDATE catalogue_variants SET status = 'retired' WHERE id = ${laminate}`;
    try {
      const line = (await list(p.id)).lines[0]!;
      expect(line.product).toMatchObject({ code: 'w301-a', sku: 'FX-1042-SD', retired: true });
      const csv = await request(server())
        .get(`/api/v1/plans/${p.id}/specification.csv`)
        .set(bearer(owner.token))
        .expect(200);
      expect(csv.headers['content-type']).toMatch(/text\/csv/);
      const [head, row] = csv.text.trim().split('\r\n');
      const cols = head!.split(',').map((c) => c.replace(/"/g, ''));
      const cells = row!.split('","').map((c) => c.replace(/^"|"$/g, ''));
      expect(cells[cols.indexOf('SKU')]).toBe('FX-1042-SD');
      expect(cells[cols.indexOf('Warning')]).toBe('Retired product');
      // A new line naming the retired variant is refused.
      const res = await put(owner.token, p.id, randomUUID(), {
        subject_kind: 'wall_face',
        subject_id: p.wall,
        variant_id: laminate,
        requires_exact: false,
        state: 'draft',
      });
      expect(errorOf(res.body).code).toBe('SPEC_PRODUCT_RETIRED');
    } finally {
      await h.db.sql`UPDATE catalogue_variants SET status = 'active' WHERE id = ${laminate}`;
    }
  });

  it('AC-07: a save with an old updated_at is 409 SPEC_STALE and the first save stands; a locked line cannot change', async () => {
    const p = await plan();
    const lineId = randomUUID();
    const first = SpecificationLine.parse(
      (
        await put(owner.token, p.id, lineId, {
          subject_kind: 'wall_face',
          subject_id: p.wall,
          finish_id: wallPaint,
          requires_exact: false,
          state: 'draft',
        }).expect(200)
      ).body,
    );
    const body = {
      subject_kind: 'wall_face',
      subject_id: p.wall,
      finish_id: wallPaint,
      requires_exact: false,
      state: 'draft',
    };
    const a = SpecificationLine.parse(
      (
        await put(owner.token, p.id, lineId, {
          ...body,
          notes: 'first editor',
          expected_updated_at: first.updated_at,
        }).expect(200)
      ).body,
    );
    const stale = await put(owner.token, p.id, lineId, {
      ...body,
      notes: 'second editor',
      expected_updated_at: first.updated_at,
    });
    expect(stale.status).toBe(409);
    expect(errorOf(stale.body).code).toBe('SPEC_STALE');
    expect((await list(p.id)).lines[0]!.notes).toBe('first editor');
    await h.db
      .sql`UPDATE spec_items SET state = 'locked', locked_at_version = 1 WHERE id = ${lineId}`;
    const locked = await put(owner.token, p.id, lineId, {
      ...body,
      expected_updated_at: a.updated_at,
    });
    expect(errorOf(locked.body).code).toBe('SPEC_LOCKED');
    const del = await request(server())
      .delete(`/api/v1/plans/${p.id}/specification/lines/${lineId}`)
      .set(bearer(owner.token));
    expect(errorOf(del.body).code).toBe('SPEC_LOCKED');
  });

  it('removes a draft line, refuses an unknown subject, and is 404 while the switch is off', async () => {
    const p = await plan();
    const lineId = randomUUID();
    await put(owner.token, p.id, lineId, {
      subject_kind: 'ceiling',
      subject_id: specSubjects(scene()).find((x) => x.kind === 'ceiling')!.id,
      finish_id: wallPaint,
      requires_exact: false,
      state: 'draft',
    }).expect(200);
    await request(server())
      .delete(`/api/v1/plans/${p.id}/specification/lines/${lineId}`)
      .set(bearer(owner.token))
      .expect(204);
    const missing = await put(owner.token, p.id, randomUUID(), {
      subject_kind: 'element',
      subject_id: 'no-such-piece',
      finish_id: wallPaint,
      requires_exact: false,
      state: 'draft',
    });
    expect(errorOf(missing.body).code).toBe('SPEC_SUBJECT_NOT_FOUND');
    await setSwitch('features.plan_specification', { enabled: false });
    try {
      await request(server())
        .get(`/api/v1/plans/${p.id}/specification`)
        .set(bearer(owner.token))
        .expect(404);
    } finally {
      await setSwitch('features.plan_specification', { enabled: true });
    }
  });
});
