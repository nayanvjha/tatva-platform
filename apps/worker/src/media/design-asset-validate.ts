import { Logger as GltfLogger, NodeIO, getBounds, type Document } from '@gltf-transform/core';
import { DESIGN_ASSET_LIMITS, type BBoxMm, type DesignAssetRejectReason } from '@tatva/contracts';
import type { Storage } from '@tatva/storage';
import type { Logger } from 'pino';
import type { Sql } from 'postgres';

/** glTF magic number, "glTF" little-endian (glTF 2.0 section 4.4.2). */
const GLB_MAGIC = 0x46546c67;
/** A side shorter than this, or longer, is a units mistake (glTF is in metres): ESTIMATES. */
const MIN_SIDE_MM = 10;
const MAX_SIDE_MM = 20_000;

export type DesignAssetLimits = {
  max_bytes: number;
  max_triangles: number;
  max_textures: number;
  max_texture_px: number;
};

export interface GlbCheck {
  ok: boolean;
  reasons: DesignAssetRejectReason[];
  triangles: number | null;
  textures: number | null;
  maxTexturePx: number | null;
  bbox: BBoxMm | null;
}

const reason = (
  code: DesignAssetRejectReason['code'],
  message: string,
  measured: number | null = null,
  limit: number | null = null,
): DesignAssetRejectReason => ({ code, message, measured, limit });

const fmt = (n: number) => n.toLocaleString('en-IN');

/** Triangles drawn by the scene, each mesh counted once per node that places it. */
function triangles(doc: Document): number {
  let total = 0;
  for (const scene of doc.getRoot().listScenes()) {
    scene.traverse((node) => {
      const mesh = node.getMesh();
      if (!mesh) return;
      for (const prim of mesh.listPrimitives()) {
        const count =
          prim.getIndices()?.getCount() ?? prim.getAttribute('POSITION')?.getCount() ?? 0;
        const mode = prim.getMode();
        // 4 TRIANGLES, 5 TRIANGLE_STRIP, 6 TRIANGLE_FAN; points and lines draw no triangles.
        if (mode === 4) total += Math.floor(count / 3);
        else if (mode === 5 || mode === 6) total += Math.max(0, count - 2);
      }
    });
  }
  return total;
}

/**
 * Checks a GLB against the caps: size before parsing, then the container, triangles, textures, the
 * bounding box in whole millimetres (glTF is in metres, Y up) and the up axis. A Y-up model stands
 * on the floor plane (lowest point near Y = 0); one standing on Z = 0 instead was exported Z up.
 * Parsed only in the worker, never in the API process.
 */
export async function checkGlb(
  bytes: Uint8Array,
  limits: DesignAssetLimits = DESIGN_ASSET_LIMITS,
): Promise<GlbCheck> {
  const empty = { triangles: null, textures: null, maxTexturePx: null, bbox: null };
  if (bytes.byteLength > limits.max_bytes) {
    return {
      ok: false,
      ...empty,
      reasons: [
        reason(
          'too_large',
          `The file is ${fmt(bytes.byteLength)} bytes; the limit is ${fmt(limits.max_bytes)}.`,
          bytes.byteLength,
          limits.max_bytes,
        ),
      ],
    };
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (
    bytes.byteLength < 20 ||
    view.getUint32(0, true) !== GLB_MAGIC ||
    view.getUint32(4, true) !== 2
  ) {
    return {
      ok: false,
      ...empty,
      reasons: [reason('not_glb', 'This is not a binary glTF 2.0 (GLB) file.')],
    };
  }
  let doc: Document;
  try {
    doc = await new NodeIO()
      .setLogger(new GltfLogger(GltfLogger.Verbosity.SILENT))
      .readBinary(bytes);
  } catch {
    return {
      ok: false,
      ...empty,
      reasons: [reason('unreadable', 'The GLB could not be read. Export it again and retry.')],
    };
  }
  const reasons: DesignAssetRejectReason[] = [];
  const tris = triangles(doc);
  const textures = doc.getRoot().listTextures();
  const maxPx = textures.reduce((m, t) => Math.max(m, ...(t.getSize() ?? [0, 0])), 0);
  const scene = doc.getRoot().getDefaultScene() ?? doc.getRoot().listScenes()[0];
  let box: BBoxMm | null = null;
  if (scene && tris > 0) {
    const { min, max } = getBounds(scene);
    if (min.every(Number.isFinite) && max.every(Number.isFinite)) {
      const mm = (v: number) => Math.round(v * 1000);
      box = {
        width_mm: mm(max[0] - min[0]),
        height_mm: mm(max[1] - min[1]),
        depth_mm: mm(max[2] - min[2]),
      };
      const side = Math.max(box.width_mm, box.height_mm, box.depth_mm);
      if (side < MIN_SIDE_MM || side > MAX_SIDE_MM) {
        reasons.push(
          reason(
            'wrong_units',
            `The model's longest side reads ${fmt(side)} mm. Export it in metres.`,
            side,
            side < MIN_SIDE_MM ? MIN_SIDE_MM : MAX_SIDE_MM,
          ),
        );
      }
      const tol = Math.max(0.01, 0.01 * Math.max(...max.map((v, i) => v - min[i]!)));
      if (min[1] < -tol && Math.abs(min[2]) <= tol) {
        reasons.push(
          reason(
            'not_y_up',
            'The model stands on Z = 0, not on the floor (Y = 0). Export it with +Y up.',
          ),
        );
      }
    }
  }
  if (tris === 0 || !box) {
    reasons.push(reason('no_geometry', 'The file has no triangles to show.'));
  }
  if (tris > limits.max_triangles) {
    reasons.push(
      reason(
        'too_many_triangles',
        `${fmt(tris)} triangles; the limit is ${fmt(limits.max_triangles)}.`,
        tris,
        limits.max_triangles,
      ),
    );
  }
  if (textures.length > limits.max_textures) {
    reasons.push(
      reason(
        'too_many_textures',
        `${fmt(textures.length)} textures; the limit is ${fmt(limits.max_textures)}.`,
        textures.length,
        limits.max_textures,
      ),
    );
  }
  if (maxPx > limits.max_texture_px) {
    reasons.push(
      reason(
        'texture_too_large',
        `A texture is ${fmt(maxPx)} pixels on its long side; the limit is ${fmt(limits.max_texture_px)}.`,
        maxPx,
        limits.max_texture_px,
      ),
    );
  }
  return {
    ok: reasons.length === 0,
    reasons,
    triangles: tris,
    textures: textures.length,
    maxTexturePx: maxPx,
    bbox: box,
  };
}

export interface DesignAssetValidateDeps {
  sql: Sql;
  storage: Storage;
  log: Pick<Logger, 'info' | 'warn'>;
  limits?: DesignAssetLimits;
}

export type DesignAssetValidateOutcome =
  | { result: 'skipped' }
  | { result: 'passed'; slotFilled: boolean }
  | { result: 'rejected'; codes: string[] };

/**
 * `design-asset-validate` (media queue, Scenario 2 W0.06). Reads the pending asset's GLB from the
 * private bucket (size checked before reading), checks it and records the measurements. A pass
 * marks the file clean; a supplier slot upload whose permission still allows display is published
 * and fills `catalogue_variant_assets` in the same transaction. A failure records the reasons,
 * rejects the asset (freeing the slot for a new upload) and blocks the file so it is never served.
 * Re-running on a checked asset does nothing.
 */
export async function runDesignAssetValidate(
  deps: DesignAssetValidateDeps,
  assetId: string,
): Promise<DesignAssetValidateOutcome> {
  const { sql, storage, log } = deps;
  const limits = deps.limits ?? DESIGN_ASSET_LIMITS;
  const [asset] = await sql<
    {
      id: string;
      file_id: string;
      storage_key: string;
      variant_id: string | null;
      variant_slot: string | null;
      permission_id: string | null;
    }[]
  >`
    SELECT da.id, da.file_id, f.storage_key, da.variant_id, da.variant_slot, da.permission_id
      FROM design_assets da JOIN files f ON f.id = da.file_id
     WHERE da.id = ${assetId} AND da.validation = 'pending' AND f.deleted_at IS NULL
       AND f.upload_completed_at IS NOT NULL`;
  if (!asset) return { result: 'skipped' };

  const head = await storage.head(asset.storage_key);
  let check: GlbCheck;
  if (!head) return { result: 'skipped' };
  if (head.size > limits.max_bytes) {
    // Refused before any byte is read or parsed.
    check = {
      ok: false,
      triangles: null,
      textures: null,
      maxTexturePx: null,
      bbox: null,
      reasons: [
        reason(
          'too_large',
          `The file is ${fmt(head.size)} bytes; the limit is ${fmt(limits.max_bytes)}.`,
          head.size,
          limits.max_bytes,
        ),
      ],
    };
  } else {
    check = await checkGlb(await storage.read(asset.storage_key, limits.max_bytes), limits);
  }

  if (!check.ok) {
    await sql.begin(async (tx) => {
      await tx`
        UPDATE design_assets
           SET validation = 'rejected', validation_reasons = ${JSON.stringify(check.reasons)}::jsonb,
               polygon_count = ${check.triangles}, texture_count = ${check.textures},
               max_texture_px = ${check.maxTexturePx}, validated_at = now(), status = 'rejected'
         WHERE id = ${asset.id} AND validation = 'pending'`;
      await tx`UPDATE files SET scan_status = 'blocked' WHERE id = ${asset.file_id}`;
    });
    const codes = check.reasons.map((r) => r.code);
    log.warn({ assetId: asset.id, codes }, 'design asset rejected');
    return { result: 'rejected', codes };
  }

  const box = check.bbox!;
  let slotFilled = false;
  await sql.begin(async (tx) => {
    await tx`
      UPDATE design_assets
         SET validation = 'passed', validation_reasons = NULL, polygon_count = ${check.triangles},
             texture_count = ${check.textures}, max_texture_px = ${check.maxTexturePx},
             bbox_width_mm = ${box.width_mm}, bbox_depth_mm = ${box.depth_mm},
             bbox_height_mm = ${box.height_mm}, up_axis = 'y', validated_at = now()
       WHERE id = ${asset.id} AND validation = 'pending'`;
    await tx`UPDATE files SET scan_status = 'clean' WHERE id = ${asset.file_id}`;
    if (asset.variant_id && asset.variant_slot && asset.permission_id) {
      const [rights] = await tx<{ ok: boolean }[]>`
        SELECT (r.display AND r.current) AS ok FROM asset_rights_v r
         WHERE r.store = 'design_assets' AND r.asset_id = ${asset.id}`;
      if (rights?.ok) {
        await tx`
          UPDATE design_assets SET status = 'published', published_at = now()
           WHERE id = ${asset.id}`;
        const filled = await tx`
          INSERT INTO catalogue_variant_assets (variant_id, kind, file_id, permission_id)
          VALUES (${asset.variant_id}, ${asset.variant_slot}, ${asset.file_id}, ${asset.permission_id})
          ON CONFLICT (variant_id, kind) DO NOTHING`;
        slotFilled = filled.count === 1;
      }
    }
  });
  log.info({ assetId: asset.id, triangles: check.triangles, slotFilled }, 'design asset passed');
  return { result: 'passed', slotFilled };
}
