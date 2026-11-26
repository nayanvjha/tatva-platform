import {
  ADAPTER_FEATURES,
  METRIC_WORK_WIDTH,
  factFailures,
  methodVersions,
  qualityMetrics,
  type GreyRaster,
} from '@tatva/ai';
import {
  AiChecksSetting,
  OutsideMaskChecks,
  type OutputQualityChecks,
  type QualityMetrics,
} from '@tatva/contracts';
import type { Storage } from '@tatva/storage';
import type { Sql } from 'postgres';
import sharp from 'sharp';
import { perceptualHash } from './output-checks';
import { jsonValue, readSetting } from './settings';

/**
 * ARD 12 J-43 (prompt 12 E "Live output checks"): free code metrics of every stored image output
 * against the run's input (redesign) or base master (edit), written to
 * `ai_run_outputs.checks.quality`. Informational only: J-43 never blocks, hides or deletes an
 * output and never changes the run's status; no threshold exists yet. It runs only while
 * `ai.checks.enabled` is true (false since seed 053), is separate from 06's inline
 * `ai.workspace.output_checks`, and a failure inside it is logged and leaves the output untouched.
 *
 * Segmentation IoU (`seg_v1`) is never called here today: the only segmenter (`fal`) trains on
 * inputs, so member photos never go to it (D-ARD-09); the result records why it was skipped.
 */

export const QUALITY_CAPABILITIES = new Set(['room_redesign', 'room_edit']);
/** Largest picture J-43 reads (masters are lossless PNG, up to about 2048 px on the long edge). */
const MAX_BYTES = 40 * 1024 * 1024;

export interface QualityDeps {
  sql: Sql;
  storage: Pick<Storage, 'read'>;
  log: { info: (o: object, m: string) => void; warn: (o: object, m: string) => void };
  /** Adapter names registered in this environment (for the segmentation decision). */
  adapters?: readonly string[];
  now?: () => Date;
}

export async function qualityChecksEnabled(sql: Sql): Promise<boolean> {
  try {
    return (await readSetting(sql, 'ai.checks', AiChecksSetting))?.enabled === true;
  } catch {
    return false;
  }
}

/**
 * After J-30 ends a run: the ids of the image outputs J-43 should check, or none while the switch is
 * off, the capability is not an image one, or nothing was stored.
 */
export async function qualityCheckTargets(sql: Sql, runId: string): Promise<string[]> {
  if (!(await qualityChecksEnabled(sql))) return [];
  const rows = await sql<{ id: string }[]>`
    SELECT o.id FROM ai_run_outputs o JOIN ai_runs r ON r.id = o.run_id
     WHERE o.run_id = ${runId} AND r.capability::text IN ('room_redesign', 'room_edit')
       AND (o.master_file_id IS NOT NULL OR o.file_id IS NOT NULL)
     ORDER BY o.variant_index`;
  return rows.map((r) => r.id);
}

interface Row {
  output_id: string;
  run_id: string;
  capability: string;
  checks: unknown;
  out_key: string | null;
  out_width: number | null;
  out_height: number | null;
  in_key: string | null;
  in_width: number | null;
  in_height: number | null;
  base_key: string | null;
  base_width: number | null;
  base_height: number | null;
}

async function raster(bytes: Buffer, width: number, height: number): Promise<GreyRaster> {
  const data = await sharp(bytes)
    .resize(width, height, { fit: 'fill' })
    .greyscale()
    .raw()
    .toBuffer();
  return { width, height, data: new Uint8Array(data) };
}

function segmentationState(adapters: readonly string[]): OutputQualityChecks['segmentation'] {
  const segmenters = adapters.filter((a) => ADAPTER_FEATURES[a]?.ops.includes('segment'));
  if (segmenters.length === 0) return 'skipped_no_key';
  if (segmenters.every((a) => ADAPTER_FEATURES[a]?.trains_on_inputs))
    return 'skipped_trains_on_inputs';
  // A non-training segmenter would also need `ai_workspace_segmentation` on and its envelope share.
  return 'skipped_flag_off';
}

export type QualityOutcome = 'written' | 'skipped' | 'error';

/** J-43 for one output. Returns what happened; never throws for a metric failure. */
export async function runQualityCheck(
  deps: QualityDeps,
  outputId: string,
): Promise<QualityOutcome> {
  const { sql } = deps;
  const at = Date.now();
  const [row] = await sql<Row[]>`
    SELECT o.id AS output_id, o.run_id, r.capability::text AS capability, o.checks,
           coalesce(mf.storage_key, of.storage_key) AS out_key,
           coalesce(mf.width, of.width) AS out_width, coalesce(mf.height, of.height) AS out_height,
           coalesce(imf.storage_key, inf.variants->>'display', inf.storage_key) AS in_key,
           coalesce(imf.width, inf.width) AS in_width, coalesce(imf.height, inf.height) AS in_height,
           bm.storage_key AS base_key, bm.width AS base_width, bm.height AS base_height
      FROM ai_run_outputs o
      JOIN ai_runs r ON r.id = o.run_id
      LEFT JOIN files mf ON mf.id = o.master_file_id AND mf.deleted_at IS NULL
      LEFT JOIN files of ON of.id = o.file_id AND of.deleted_at IS NULL
      LEFT JOIN files inf ON inf.id = r.input_file_ids[1] AND inf.deleted_at IS NULL
      LEFT JOIN LATERAL (
        SELECT f2.storage_key, f2.width, f2.height FROM ai_run_outputs o2 JOIN files f2 ON f2.id = o2.master_file_id
         WHERE o2.file_id = inf.id AND f2.deleted_at IS NULL ORDER BY o2.created_at DESC LIMIT 1) imf ON true
      LEFT JOIN redesign_versions bv ON bv.id = r.base_version_id
      LEFT JOIN LATERAL (
        SELECT coalesce(f3.storage_key, vf.storage_key) AS storage_key,
               coalesce(f3.width, vf.width) AS width, coalesce(f3.height, vf.height) AS height
          FROM files vf
          LEFT JOIN LATERAL (
            SELECT f4.storage_key, f4.width, f4.height FROM ai_run_outputs o3 JOIN files f4 ON f4.id = o3.master_file_id
             WHERE o3.file_id = vf.id AND f4.deleted_at IS NULL ORDER BY o3.created_at DESC LIMIT 1) f3 ON true
         WHERE vf.id = bv.file_id AND vf.deleted_at IS NULL) bm ON true
     WHERE o.id = ${outputId}`;
  const event = async (outcome: string, detail: Record<string, unknown>) => {
    if (!row) return;
    try {
      await sql`
        INSERT INTO ai_run_events (run_id, step, started_at, finished_at, outcome, latency_ms, detail)
        VALUES (${row.run_id}, 'checking_quality', ${new Date(at).toISOString()}::timestamptz, now(), ${outcome},
                ${Math.max(0, Date.now() - at)}, ${JSON.stringify(detail)}::jsonb)`;
    } catch {
      deps.log.warn({ output_id: outputId }, 'j43 event not recorded');
    }
  };
  if (!row || !QUALITY_CAPABILITIES.has(row.capability) || !row.out_key) return 'skipped';
  const isEdit = row.capability === 'room_edit';
  const refKey = isEdit ? (row.base_key ?? row.in_key) : row.in_key;
  const refW = Number(isEdit ? (row.base_width ?? row.in_width) : row.in_width);
  const refH = Number(isEdit ? (row.base_height ?? row.in_height) : row.in_height);
  if (!refKey || !refW || !refH) {
    await event('skipped', { output_id: outputId, reason: 'no_input' });
    return 'skipped';
  }
  try {
    const [input, output] = await Promise.all([
      deps.storage.read(refKey, MAX_BYTES),
      deps.storage.read(row.out_key, MAX_BYTES),
    ]);
    const workH = Math.max(1, Math.round((METRIC_WORK_WIDTH * refH) / refW));
    const [gIn, gOut, hIn, hOut] = await Promise.all([
      raster(input, METRIC_WORK_WIDTH, workH),
      raster(output, METRIC_WORK_WIDTH, workH),
      perceptualHash(input),
      perceptualHash(output),
    ]);
    const stored = jsonValue<Record<string, unknown> | null>(row.checks) ?? {};
    const outside = OutsideMaskChecks.safeParse(stored.outside_mask);
    const metrics: QualityMetrics = qualityMetrics({
      input: gIn,
      output: gOut,
      inputSize: { width: refW, height: refH },
      outputSize: { width: Number(row.out_width ?? refW), height: Number(row.out_height ?? refH) },
      inputPhash: hIn,
      outputPhash: hOut,
      outsideMask: outside.success
        ? {
            provider_mad: outside.data.provider_mad,
            provider_changed_ratio: outside.data.provider_changed_ratio,
            final_changed_pixels: outside.data.final_changed_pixels,
          }
        : null,
    });
    const quality: OutputQualityChecks = {
      metrics,
      method_versions: methodVersions(metrics),
      computed_at: (deps.now?.() ?? new Date()).toISOString(),
      compared_with: isEdit && row.base_key ? 'base_master' : 'input',
      failures: factFailures(metrics),
      segmentation: segmentationState(deps.adapters ?? []),
    };
    // One update; a member payload drops `quality` before parsing (withoutQuality).
    await sql`
      UPDATE ai_run_outputs
         SET checks = coalesce(checks, '{}'::jsonb) || jsonb_build_object('quality', ${JSON.stringify(quality)}::jsonb)
       WHERE id = ${outputId}`;
    await event('ok', { output_id: outputId, method_versions: quality.method_versions });
    deps.log.info({ output_id: outputId, run_id: row.run_id }, 'j43 quality checks written');
    return 'written';
  } catch (e) {
    deps.log.warn(
      { output_id: outputId, err: { type: (e as Error).name } },
      'j43 quality check failed',
    );
    await event('error', { output_id: outputId, error: (e as Error).name });
    return 'error';
  }
}
