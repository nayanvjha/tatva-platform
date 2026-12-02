import { type PlanScene, VariantModelList } from '@tatva/contracts';
import { applyPlanCommand, createBlankPlan, parseGlb, planToGlb } from '@tatva/design';
import type { Storage } from '@tatva/storage';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { STORAGE } from '../src/infra/infra.module';
import { conversationKit, errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { bearer } from './member';

/**
 * Scenario 2 W2.09: a catalogue variant's real 3D model for the plan's 3D view and the plan GLB.
 * Only a published, validated model whose permission allows display and is in force gets a signed
 * link (AC-03); a model far from the listed size is refused with the reason; the plan GLB embeds a
 * model only where the permission allows redistribution (AC-08) and a stranger gets 404 (AC-06,
 * D-S2-2902). Every name is a TEST FIXTURE.
 */

let h: Harness;
let k: ReturnType<typeof conversationKit>;
let storage: Storage;
let ho: { token: string; userId: string };
let other: { token: string; userId: string };
let source: string;
const server = () => k.server();
const holder = '7a7e11b0-0000-4000-8000-000000000001';

type Variant = { id: string; width_mm: number; depth_mm: number; height_mm: number };
let variants: Variant[];

/** A real GLB to serve as the model: a small walled room written by the plan exporter. */
const MODEL = Buffer.from(
  planToGlb(
    applyPlanCommand(createBlankPlan('Model'), {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 1_000,
      h_mm: 800,
      name: 'Box',
      room_type: 'other',
    }),
  ).glb,
);

async function permission(o: { redistribute?: boolean; expired?: boolean } = {}) {
  const [p] = await h.db.sql<{ id: string }[]>`
    INSERT INTO catalogue_source_permissions (source_id, granted_by_name, granted_on, evidence_ref,
                                              allow_display, allow_download, allow_transform,
                                              allow_commercial, allow_redistribution, expires_on)
    VALUES (${source}, 'TEST FIXTURE granter', current_date - 10, 'TEST FIXTURE evidence', true,
            false, true, true, ${o.redistribute ?? false},
            CASE WHEN ${o.expired ?? false} THEN current_date - 1 END)
    RETURNING id`;
  return p!.id;
}

/** A published, validated model for a variant; its measured box is the variant's size times `k`. */
async function model(v: Variant, permissionId: string, k = 1) {
  const key = `design-assets/w209-${v.id}-${Date.now()}.glb`;
  await storage.write(key, MODEL, 'model/gltf-binary');
  const [f] = await h.db.sql<{ id: string }[]>`
    INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status)
    VALUES (${holder}, 'design_asset', ${key}, 'model/gltf-binary', ${MODEL.byteLength}, 'clean')
    RETURNING id`;
  const [a] = await h.db.sql<{ id: string }[]>`
    INSERT INTO design_assets (kind, status, title, file_id, permission_id, owner_kind, owner_id,
                               variant_id, variant_slot, attribution_text, validation,
                               bbox_width_mm, bbox_depth_mm, bbox_height_mm, up_axis,
                               validated_at, published_at)
    VALUES ('model', 'published', 'TEST FIXTURE sofa model', ${f!.id}, ${permissionId}, 'supplier',
            ${holder}, ${v.id}, 'model_glb', 'TEST FIXTURE model by a maker', 'passed',
            ${Math.round(v.width_mm * k)}, ${Math.round(v.depth_mm * k)},
            ${Math.round(v.height_mm * k)}, 'y', now(), now())
    RETURNING id`;
  return a!.id;
}

const models = (ids: string[], token = ho.token) =>
  request(server())
    .get(`/api/v1/catalogue/variants/models?ids=${ids.join(',')}`)
    .set(bearer(token));

function furnished(vs: Variant[]): PlanScene {
  const p = applyPlanCommand(createBlankPlan('Furnished'), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 8_000,
    h_mm: 6_000,
    name: 'Living',
    room_type: 'living',
  });
  return {
    ...p,
    furniture: vs.map((v, i) => ({
      id: `w209_${i}`,
      level_id: p.levels[0]!.id,
      item: { kind: 'catalogue' as const, ref: v.id, variant_ref: v.id, label: `Piece ${i}` },
      category: 'sofa',
      x_mm: 2_000 + i * 1_500,
      y_mm: 1_500,
      rotation_deg: 90,
      size: {
        width_mm: v.width_mm,
        depth_mm: v.depth_mm,
        height_mm: v.height_mm,
        source: 'user' as const,
        note: null,
      },
      elevation_mm: 0,
      front_access: 'none' as const,
      floor_layer: false,
      layer_id: null,
      locked: false,
    })),
  };
}

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 11 });
  k = conversationKit(h, '9209');
  storage = h.app.get<Storage>(STORAGE);
  await h.db.sql`UPDATE settings SET value = '{"enabled":true}'::jsonb
                  WHERE key IN ('features.plan_catalogue', 'features.plan_studio')`;
  const [s] = await h.db.sql<{ id: string }[]>`
    INSERT INTO catalogue_sources (kind, name) VALUES ('tatva_own', 'TEST FIXTURE W2.09 models')
    RETURNING id`;
  source = s!.id;
  variants = await h.db.sql<Variant[]>`
    SELECT id, width_mm, depth_mm, height_mm FROM catalogue_variants ORDER BY id LIMIT 5`;
  expect(variants.length).toBe(5);
  ho = await k.homeowner('Meera Pillai', 'homeowner');
  other = await k.homeowner('Arjun Rao', 'homeowner');
});

afterAll(async () => {
  await h?.close();
});

describe('variant models for the 3D view (W2.09)', () => {
  let ok: string;
  it('hands out a five-minute link for a permitted model, and refuses one far off size', async () => {
    ok = await model(variants[0]!, await permission());
    await model(variants[1]!, await permission(), 1.5);
    const res = VariantModelList.parse(
      (await models([variants[0]!.id, variants[1]!.id, variants[2]!.id]).expect(200)).body,
    );
    expect(res.data).toHaveLength(1);
    expect(res.data[0]).toMatchObject({
      variant_id: variants[0]!.id,
      asset_id: ok,
      attribution: 'TEST FIXTURE model by a maker',
      redistribution: false,
      bbox_mm: {
        width_mm: variants[0]!.width_mm,
        depth_mm: variants[0]!.depth_mm,
        height_mm: variants[0]!.height_mm,
      },
    });
    expect(res.data[0]!.licence).toMatch(/^permission:/);
    const left = new Date(res.data[0]!.url_expires_at).getTime() - Date.now();
    expect(left).toBeGreaterThan(200_000);
    expect(left).toBeLessThanOrEqual(301_000);
    expect(res.refused).toEqual([
      expect.objectContaining({ variant_id: variants[1]!.id, reason: 'size_mismatch' }),
    ]);
  });

  it('issues no link once the permission is revoked (AC-03)', async () => {
    // A model cannot be published under an expired right (the database refuses, W0.06); a right
    // that lapses later reads `current = false` in asset_rights_v, which W0.06 tests.
    const revoked = await permission();
    await model(variants[2]!, revoked);
    const before = VariantModelList.parse((await models([variants[2]!.id]).expect(200)).body);
    expect(before.data).toHaveLength(1);
    await h.db
      .sql`UPDATE catalogue_source_permissions SET revoked_at = now(), revoked_reason = 'TEST FIXTURE withdrawn' WHERE id = ${revoked}`;
    const res = VariantModelList.parse((await models([variants[2]!.id]).expect(200)).body);
    expect(res.data).toEqual([]);
  });

  it('needs a session and at most 50 good ids', async () => {
    await request(server())
      .get(`/api/v1/catalogue/variants/models?ids=${variants[0]!.id}`)
      .expect(401);
    expect(errorOf((await models(['not-a-uuid']).expect(400)).body).code).toBe('VALIDATION_FAILED');
    const many = Array.from({ length: 51 }, () => crypto.randomUUID());
    await models(many).expect(400);
  });

  it('answers 404 while the catalogue is off', async () => {
    await h.db.sql`UPDATE settings SET value = '{"enabled":false}'::jsonb
                    WHERE key = 'features.plan_catalogue'`;
    await models([variants[0]!.id]).expect(404);
    await h.db.sql`UPDATE settings SET value = '{"enabled":true}'::jsonb
                    WHERE key = 'features.plan_catalogue'`;
  });
});

describe('plan GLB export (W2.09, AC-06, AC-07, AC-08)', () => {
  it('embeds the redistributable model, writes a box with the reason otherwise, and refuses a stranger', async () => {
    const shareable = await model(variants[4]!, await permission({ redistribute: true }));
    const created = await request(server())
      .post('/api/v1/plans')
      .set(bearer(ho.token))
      .send({ scene: furnished([variants[4]!, variants[0]!]) })
      .expect(201);
    const id = created.body.id as string;
    const res = await request(server())
      .get(`/api/v1/plans/${id}/exports/glb`)
      .set(bearer(ho.token))
      .buffer(true)
      .parse((r, cb) => {
        const parts: Buffer[] = [];
        r.on('data', (c: Buffer) => parts.push(c));
        r.on('end', () => cb(null, Buffer.concat(parts)));
      })
      .expect(200);
    expect(res.headers['content-type']).toContain('model/gltf-binary');
    expect(res.headers['content-disposition']).toContain('plan-v1.glb');
    const parsed = parseGlb(new Uint8Array(res.body as Buffer));
    if (typeof parsed === 'string') throw new Error(parsed);
    const nodes = parsed.json.nodes as { extras?: Record<string, unknown> }[];
    const real = nodes.find((n) => n.extras?.model === true);
    expect(real?.extras).toMatchObject({ variant_id: variants[4]!.id, asset_id: shareable });
    const box = nodes.find((n) => n.extras?.variant_id === variants[0]!.id);
    expect(box?.extras).toMatchObject({
      model: false,
      reason: 'The right behind this model does not allow it to be written into a file.',
    });
    expect(nodes.some((n) => n.extras?.kind === 'wall')).toBe(true);

    await request(server())
      .get(`/api/v1/plans/${id}/exports/glb`)
      .set(bearer(other.token))
      .expect(404);
    await request(server()).get(`/api/v1/plans/${id}/exports/glb`).expect(401);
    await request(server())
      .get(`/api/v1/plans/${id}/exports/glb?version=9`)
      .set(bearer(ho.token))
      .expect(404);
  });
});
