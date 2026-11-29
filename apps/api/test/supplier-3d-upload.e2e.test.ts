import { createHash } from 'node:crypto';
import {
  AdminCatalogueProductDetail,
  AdminCatalogueSource,
  AdminCatalogueSupplier,
  SupplierProductAssets,
  SupplierVariantAsset,
  SupplierVariantAssetUpload,
} from '@tatva/contracts';
import { DESIGN_ASSET_VALIDATE_JOB, MEDIA_QUEUE } from '@tatva/storage';
import { Queue } from 'bullmq';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { errorOf } from './conversations';
import { createHarness, type Harness } from './harness';
import { ADMIN_ORIGIN, staffSession } from './staff-session';
import { uploads } from './uploads';
import { setWebSignin, webGet, webSignIn, webWrite, type WebMember } from './web-member';

/**
 * Scenario 2 W0.06: a supplier member uploads a variant's GLB under one of their permissions; the
 * API never parses it and queues `design-asset-validate` (the worker suite proves AC-04 and AC-05
 * on real files). A second upload for the slot answers 409 SLOT_TAKEN; a supplier not linked to the
 * product gets 403 and no file (AC-06); a refused model answers 422 ASSET_REJECTED with reasons and
 * frees the slot. Every name is a TEST FIXTURE.
 */

let h: Harness;
let ops: string;
let up: ReturnType<typeof uploads>;
const server = () => h.app.getHttpServer();
const A = '/api/v1/admin/studio/catalogue';
const REASON = 'W0.06 supplier 3D upload e2e';
const sha = (b: Buffer) => createHash('sha256').update(b).digest('hex');
/** Bytes that start like a GLB; the API only stores them, the worker parses. */
const GLB = Buffer.concat([Buffer.from('glTF'), Buffer.from([2, 0, 0, 0]), Buffer.alloc(3_000, 1)]);

const send = (method: 'post' | 'patch', path: string, body?: object) => {
  const agent = request(server());
  const r = agent[method](`${A}${path}`)
    .set('Cookie', ops)
    .set('Origin', ADMIN_ORIGIN)
    .set('X-Action-Reason', encodeURIComponent(REASON));
  return body ? r.send(body) : r;
};

const permissionBody = {
  granted_by_name: 'TEST FIXTURE owner',
  granted_by_role: 'Proprietor',
  granted_on: '2026-11-01',
  evidence_ref: 'TEST FIXTURE signed letter, staff drive',
  allow_display: true,
  allow_download: false,
  allow_transform: false,
  allow_commercial: true,
  allow_ai_training: false,
  removal_terms: 'Remove within 7 days of a written request.',
};

async function onboard(slug: string, name: string) {
  const s = AdminCatalogueSupplier.parse(
    (await send('post', '/suppliers', { slug, name, city: 'gurugram' }).expect(201)).body,
  );
  await send('patch', `/suppliers/${s.id}`, { status: 'active' }).expect(200);
  const src = AdminCatalogueSource.parse(
    (
      await send('post', '/sources', {
        kind: 'supplier_sheet',
        name: `${name} sheet`,
        supplier_id: s.id,
      }).expect(201)
    ).body,
  );
  await send('post', `/sources/${src.id}/permissions`, permissionBody).expect(201);
  return { id: s.id, sourceId: src.id };
}

let woodline: { id: string; sourceId: string };
let lumen: { id: string; sourceId: string };
let ownerA: WebMember;
let memberB: WebMember;
let productId: string;
let variantId: string;
let permissionA: string;
let permissionB: string;

const path = (p = productId, v = variantId) =>
  `/api/v1/supplier/products/${p}/variants/${v}/assets`;
const open = (who: WebMember, body: object, p?: string) =>
  webWrite(h, who, 'post', path(p)).send(body);
const createBody = (permission: string, bytes = GLB) => ({
  slot: 'model_glb',
  permission_id: permission,
  mime: 'model/gltf-binary',
  size_bytes: bytes.length,
  sha256: sha(bytes),
});

beforeAll(async () => {
  h = await createHarness({ valkeyDb: 13 });
  up = uploads(h);
  ops = await staffSession(h, 'w006-supplier-ops@tatva.test', 'ops');
  await h.db.sql`UPDATE settings SET value = '{"enabled":true}'::jsonb
                  WHERE key = 'features.plan_catalogue'`;
  await setWebSignin(h, true);
  woodline = await onboard('test-fixture-w006-wood', 'TEST FIXTURE W006 Woodline');
  lumen = await onboard('test-fixture-w006-lumen', 'TEST FIXTURE W006 Lumen');
  const [maker] = (
    await h.db.sql<{ id: string }[]>`
      INSERT INTO catalogue_makers (slug, name) VALUES ('test-fixture-w006-woods', 'TEST FIXTURE Woods')
      RETURNING id`
  ).map((r) => r.id);
  const d = AdminCatalogueProductDetail.parse(
    (
      await send('post', '/products', {
        maker_id: maker,
        supplier_id: woodline.id,
        source_id: woodline.sourceId,
        slug: 'fixture-w006-bed',
        name: 'TEST FIXTURE W006 bed',
        category: 'bed',
        variants: [
          {
            code: 'q-1600',
            label: 'TEST FIXTURE queen',
            width_mm: 1620,
            depth_mm: 2100,
            height_mm: 900,
            front_access: 'none',
            size_provenance: 'manufacturer_confirmed',
            size_evidence_ref: 'TEST FIXTURE spec sheet',
          },
        ],
      }).expect(201)
    ).body,
  );
  productId = d.id;
  variantId = d.variants[0]!.id;
  for (const [org, phone] of [
    [woodline, '+919000060001'],
    [lumen, '+919000060002'],
  ] as const) {
    await send('post', `/suppliers/${org.id}/members`, { phone, role: 'owner' }).expect(201);
  }
  ownerA = await webSignIn(h, '+919000060001');
  memberB = await webSignIn(h, '+919000060002');
  const ids = async (sourceId: string) =>
    (
      await h.db.sql<{ id: string }[]>`
        SELECT id FROM catalogue_source_permissions WHERE source_id = ${sourceId}`
    )[0]!.id;
  permissionA = await ids(woodline.sourceId);
  permissionB = await ids(lumen.sourceId);
});

afterAll(async () => {
  await h?.close();
});

describe('supplier 3D upload', () => {
  it('lists the variants with an empty slot and the permissions to upload under', async () => {
    const assets = SupplierProductAssets.parse(
      (await webGet(h, ownerA, `/api/v1/supplier/products/${productId}/assets`).expect(200)).body,
    );
    expect(assets.variants).toEqual([
      { id: variantId, code: 'q-1600', label: 'TEST FIXTURE queen', model_glb: null },
    ]);
    expect(assets.permissions.map((p) => p.id)).toEqual([permissionA]);
    expect(assets.limits.max_triangles).toBeGreaterThan(0);
  });

  it('refuses a supplier not linked to the product with 403 and attaches no file (AC-06)', async () => {
    const count = async () =>
      (
        await h.db.sql<{ n: number }[]>`
          SELECT count(*)::int AS n FROM files WHERE purpose::text = 'design_asset'`
      )[0]!.n;
    const before = await count();
    const res = await open(memberB, createBody(permissionB)).expect(403);
    expect(errorOf(res.body).code).toBe('FORBIDDEN');
    await webGet(h, memberB, `/api/v1/supplier/products/${productId}/assets`).expect(403);
    expect(await count()).toBe(before);
    expect(
      await h.db.sql`SELECT 1 FROM design_assets WHERE created_by_user = ${memberB.userId}`,
    ).toHaveLength(0);
  });

  it("refuses another supplier's permission and a slot without a validator", async () => {
    const res = await open(ownerA, createBody(permissionB)).expect(409);
    expect(errorOf(res.body).code).toBe('RIGHTS_REQUIRED');
    await open(ownerA, { ...createBody(permissionA), slot: 'model_usdz' }).expect(400);
    await open(ownerA, { ...createBody(permissionA), mime: 'image/png' }).expect(400);
  });

  let first: SupplierVariantAssetUpload;

  it('opens the upload, then checks the model in the worker queue (Checking the model)', async () => {
    first = SupplierVariantAssetUpload.parse(
      (await open(ownerA, createBody(permissionA)).expect(201)).body,
    );
    expect(first.asset).toMatchObject({ state: 'uploading', slot: 'model_glb', reasons: [] });
    expect((await up.upload(first.upload, GLB)).status).toBe(204);
    const done = SupplierVariantAsset.parse(
      (await webWrite(h, ownerA, 'post', `${path()}/model_glb/complete`).expect(200)).body,
    );
    expect(done.state).toBe('checking');
    const queue = new Queue(MEDIA_QUEUE, { connection: { url: process.env.VALKEY_URL! } });
    const job = await queue.getJob(`dav-${first.asset.id}`);
    expect(job?.name).toBe(DESIGN_ASSET_VALIDATE_JOB);
    await queue.close();
    // Nothing fills the slot until the worker passes the model.
    expect(
      await h.db.sql`SELECT 1 FROM catalogue_variant_assets WHERE variant_id = ${variantId}`,
    ).toHaveLength(0);
  });

  it('answers 409 SLOT_TAKEN to a second upload for the same slot', async () => {
    const res = await open(ownerA, createBody(permissionA)).expect(409);
    expect(errorOf(res.body).code).toBe('SLOT_TAKEN');
  });

  it('answers 422 ASSET_REJECTED with the reasons once the worker refused it, and frees the slot', async () => {
    // What the worker records for a model over the cap (the worker suite runs the real check).
    const reasons = [
      {
        code: 'too_many_triangles',
        message: '4,12,000 triangles; the limit is 1,00,000.',
        measured: 412_000,
        limit: 100_000,
      },
    ];
    await h.db.sql`
      UPDATE design_assets SET validation = 'rejected', status = 'rejected',
             validation_reasons = ${JSON.stringify(reasons)}::jsonb, validated_at = now()
       WHERE id = ${first.asset.id}`;
    const res = await webGet(h, ownerA, `${path()}/model_glb`).expect(422);
    expect(errorOf(res.body).code).toBe('ASSET_REJECTED');
    expect(
      (res.body as { error: { details: { reasons: unknown } } }).error.details.reasons,
    ).toEqual(reasons);
    const assets = SupplierProductAssets.parse(
      (await webGet(h, ownerA, `/api/v1/supplier/products/${productId}/assets`).expect(200)).body,
    );
    expect(assets.variants[0]!.model_glb).toMatchObject({ state: 'rejected', reasons });
    // A new upload for the slot is accepted now.
    await open(ownerA, createBody(permissionA)).expect(201);
  });

  it('retires a published model with staff and frees the slot in the same step', async () => {
    // What the worker leaves on a pass: the asset published and the slot filled.
    const [live] = await h.db.sql<{ id: string; file_id: string }[]>`
      SELECT id, file_id FROM design_assets
       WHERE variant_id = ${variantId} AND status NOT IN ('rejected', 'removed')`;
    await h.db.sql`UPDATE files SET scan_status = 'clean' WHERE id = ${live!.file_id}`;
    await h.db.sql`
      UPDATE design_assets SET validation = 'passed', status = 'published', published_at = now(),
             bbox_width_mm = 1620, bbox_depth_mm = 2100, bbox_height_mm = 900, up_axis = 'y'
       WHERE id = ${live!.id}`;
    await h.db.sql`
      INSERT INTO catalogue_variant_assets (variant_id, kind, file_id, permission_id)
      VALUES (${variantId}, 'model_glb', ${live!.file_id}, ${permissionA})`;
    await open(ownerA, createBody(permissionA)).expect(409);
    await request(server())
      .patch(`/api/v1/admin/design-assets/${live!.id}`)
      .set('Cookie', ops)
      .set('Origin', ADMIN_ORIGIN)
      .set('X-Action-Reason', encodeURIComponent(REASON))
      .send({ status: 'removed' })
      .expect(200);
    expect(
      await h.db.sql`SELECT 1 FROM catalogue_variant_assets WHERE variant_id = ${variantId}`,
    ).toHaveLength(0);
    await open(ownerA, createBody(permissionA)).expect(201);
  });
});
