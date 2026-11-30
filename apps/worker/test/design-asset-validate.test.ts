import { createTempDatabase } from '@tatva/db/testing';
import { Storage } from '@tatva/storage';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runDesignAssetValidate } from '../src/media/design-asset-validate';
import { boxGlb } from './glb-fixtures';

/**
 * Scenario 2 W0.06 `design-asset-validate` end to end against a real database and the SeaweedFS
 * stand-in (port 9002): a supplier's valid GLB is measured in mm and fills the model_glb slot
 * (AC-04); one over the triangle cap is rejected with the measured count and the cap, the slot stays
 * empty and the file is blocked (AC-05). Every model is built in code.
 */
type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;
let temp: TempDb;
let supplierId: string;
let permissionId: string;
let memberId: string;
let variants: string[];
const storage = new Storage({
  APP_ENV: 'test',
  S3_PROVIDER: 'railway' as const,
  S3_REGION: 'ap-south-1',
  S3_ENDPOINT: process.env.TEST_S3_ENDPOINT ?? 'http://127.0.0.1:9002',
  S3_FORCE_PATH_STYLE: true,
  S3_PRIVATE_BUCKET: 'tatva-test-private',
  S3_MEDIA_BUCKET: 'tatva-test-media',
  S3_ACCESS_KEY_ID: 'tatva-local',
  S3_SECRET_ACCESS_KEY: 'test-only-s3-secret',
});
const log = { info: () => undefined, warn: () => undefined };

beforeAll(async () => {
  temp = await createTempDatabase();
  await storage.ensureBuckets();
  const [u] = await temp.sql<{ id: string }[]>`
    INSERT INTO users (phone, name, status, active_role)
    VALUES ('+919800000610', 'TEST FIXTURE supplier member', 'active', 'homeowner') RETURNING id`;
  memberId = u!.id;
  const [s] = await temp.sql<{ id: string }[]>`
    INSERT INTO catalogue_suppliers (slug, name) VALUES ('test-fixture-w006', 'TEST FIXTURE W006')
    RETURNING id`;
  supplierId = s!.id;
  const [src] = await temp.sql<{ id: string }[]>`
    INSERT INTO catalogue_sources (kind, name, supplier_id)
    VALUES ('supplier_sheet', 'TEST FIXTURE W006 sheet', ${supplierId}) RETURNING id`;
  const [p] = await temp.sql<{ id: string }[]>`
    INSERT INTO catalogue_source_permissions (source_id, granted_by_name, granted_on, evidence_ref,
                                              allow_display, allow_download, allow_transform,
                                              allow_commercial)
    VALUES (${src!.id}, 'TEST FIXTURE owner', current_date - 3, 'TEST FIXTURE letter', true, false,
            false, true)
    RETURNING id`;
  permissionId = p!.id;
  variants = (
    await temp.sql<{ id: string }[]>`SELECT id FROM catalogue_variants ORDER BY id LIMIT 2`
  ).map((r) => r.id);
});
afterAll(async () => temp?.drop());

async function uploaded(variantId: string, bytes: Uint8Array) {
  const [f] = await temp.sql<{ id: string; storage_key: string }[]>`
    INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, upload_completed_at)
    VALUES (${memberId}, 'design_asset', 'incoming/' || gen_random_uuid(), 'model/gltf-binary',
            ${bytes.byteLength}, now())
    RETURNING id, storage_key`;
  await storage.write(f!.storage_key, Buffer.from(bytes), 'model/gltf-binary');
  const [a] = await temp.sql<{ id: string }[]>`
    INSERT INTO design_assets (kind, status, title, file_id, permission_id, owner_kind, owner_id,
                               variant_id, variant_slot, validation, created_by_user)
    VALUES ('model', 'uploaded', 'TEST FIXTURE model', ${f!.id}, ${permissionId}, 'supplier',
            ${supplierId}, ${variantId}, 'model_glb', 'pending', ${memberId})
    RETURNING id`;
  return { assetId: a!.id, fileId: f!.id };
}

describe('design-asset-validate', () => {
  it('validates a GLB under the cap, stores the box in mm and fills the slot (AC-04)', async () => {
    const { assetId, fileId } = await uploaded(
      variants[0]!,
      await boxGlb({ width_mm: 1620, height_mm: 900, depth_mm: 2100 }),
    );
    const out = await runDesignAssetValidate({ sql: temp.sql, storage, log }, assetId);
    expect(out).toEqual({ result: 'passed', slotFilled: true });
    const [a] = await temp.sql`
      SELECT status::text AS status, validation, bbox_width_mm, bbox_depth_mm, bbox_height_mm,
             polygon_count, up_axis FROM design_assets WHERE id = ${assetId}`;
    expect(a).toEqual({
      status: 'published',
      validation: 'passed',
      bbox_width_mm: 1620,
      bbox_depth_mm: 2100,
      bbox_height_mm: 900,
      polygon_count: 12,
      up_axis: 'y',
    });
    const slot = await temp.sql`
      SELECT file_id, permission_id FROM catalogue_variant_assets
       WHERE variant_id = ${variants[0]!} AND kind = 'model_glb'`;
    expect(slot).toEqual([{ file_id: fileId, permission_id: permissionId }]);
    // A second run on a checked asset does nothing.
    expect(await runDesignAssetValidate({ sql: temp.sql, storage, log }, assetId)).toEqual({
      result: 'skipped',
    });
  });

  it('rejects a GLB over the triangle cap with the count and the cap; the slot stays empty (AC-05)', async () => {
    const { assetId, fileId } = await uploaded(
      variants[1]!,
      await boxGlb({ width_mm: 1000, height_mm: 800, depth_mm: 600, extraTriangles: 411_988 }),
    );
    const out = await runDesignAssetValidate({ sql: temp.sql, storage, log }, assetId);
    expect(out).toEqual({ result: 'rejected', codes: ['too_many_triangles'] });
    const [a] = await temp.sql<{ status: string; reasons: unknown }[]>`
      SELECT status::text AS status, validation_reasons AS reasons FROM design_assets
       WHERE id = ${assetId}`;
    expect(a).toEqual({
      status: 'rejected',
      reasons: [
        {
          code: 'too_many_triangles',
          message: '4,12,000 triangles; the limit is 1,00,000.',
          measured: 412_000,
          limit: 100_000,
        },
      ],
    });
    expect(
      await temp.sql`SELECT 1 FROM catalogue_variant_assets WHERE variant_id = ${variants[1]!}`,
    ).toHaveLength(0);
    const [f] = await temp.sql`SELECT scan_status::text AS s FROM files WHERE id = ${fileId}`;
    expect(f).toEqual({ s: 'blocked' });
  });
});
