import { createHash } from 'node:crypto';
import {
  DEFAULT_EXECUTOR_LIMITS,
  PART_EXPORT_FILES,
  partExportFileName,
  PartSpec,
  InspectionReport,
  type GeometryJobInput,
  type PartExportKind,
} from '@tatva/contracts';
import {
  checkGlb,
  COMPILER_VERSION,
  compilePart,
  labelPartGlb,
  layer2Findings,
  MANIFOLD_CAPABILITIES,
  MANIFOLD_EXECUTOR_VERSION,
  MAX_GLB_BYTES,
  specHash,
  stepDraftFromGlb,
} from '@tatva/design';
import { GeomExportData, type Storage } from '@tatva/storage';
import type { Sql } from 'postgres';
import { storedSpec } from '../geometry/geom-eval';
import { planReachableBy } from '../jobs/plan-reach';

/**
 * AHS-P03.5: `geom-export` on the `exports` queue, one piece export (`plan_exports` kind
 * `part_glb` or `step_draft`). Step by step as the cabinet schedule (`jobs/cabinet-schedule.ts`):
 *
 * 1. The payload parses strictly and must agree with its queued row (kind, plan, version, piece).
 * 2. The requester must still reach the plan; the piece's spec is read from the stored version
 *    (`storedSpec`, as `geom-eval` reads it) and hashed again.
 * 3. The plan's own finished Manifold preview of that hash is the source (a cached GLB, never
 *    rebuilt; cache rule T6: this plan's builds only). Its inspection must pass layer 2 against the
 *    compiler's promise (`layer2Findings`), and its GLB the strict guard with exactly the parts.
 * 4. `part_glb`: the GLB with "Geometry preview, not manufacturing-ready" in `asset.extras`.
 *    `step_draft`: the same GLB as a STEP draft, "Draft solid, not engineering-approved" in its
 *    header and name, capped at the executor's file limit (64 MB).
 * 5. Stored as a private `plan_export` file owned by the requester; the J-39 sweep removes it like
 *    any plan export. Logs carry the export id and a short reason only.
 */
export class ExportRefused extends Error {
  constructor(reason: string) {
    super(reason);
    this.name = 'ExportRefused';
  }
}

class PlanGone extends Error {
  constructor() {
    super('plan gone');
    this.name = 'PlanGone';
  }
}

export interface PieceExportInput {
  format: PartExportKind;
  /** The cached preview GLB. */
  glb: Uint8Array;
  /** Its stored inspection report. */
  inspection: InspectionReport;
  /** The compiled job of the piece's spec: the part names and the promised boxes. */
  job: Pick<GeometryJobInput, 'name_map' | 'expected'>;
  object_id: string;
  version: number;
  spec_hash: string;
  /** The export's own time, written in the STEP header (no clock is read). */
  at: Date;
}

/** The bytes of one piece export, after layer 2 and the GLB guard. Pure. */
export function pieceExportFile(i: PieceExportInput): { bytes: Uint8Array; mime: string } {
  const findings = layer2Findings(i.inspection, i.job.expected);
  if (findings.length) throw new ExportRefused(findings[0]!);
  const facts = checkGlb(i.glb);
  const want = Object.keys(i.job.name_map).sort();
  if (JSON.stringify([...facts.node_names].sort()) !== JSON.stringify(want))
    throw new ExportRefused('the GLB nodes are not the parts');
  const mime = PART_EXPORT_FILES[i.format].mime;
  if (i.format === 'part_glb')
    return { bytes: labelPartGlb(i.glb, { object_id: i.object_id, spec_hash: i.spec_hash }), mime };
  // D-AHS-02 ("STEP is not offered"): the writer below is built but off until the founder decides.
  if (!MANIFOLD_CAPABILITIES.step) throw new ExportRefused('STEP is not offered (D-AHS-02)');
  const bytes = stepDraftFromGlb(i.glb, {
    fileName: partExportFileName('step_draft', i.object_id, i.version),
    timestamp: i.at.toISOString().slice(0, 19),
    productName: i.object_id,
    partIds: Object.keys(i.job.name_map),
    maxBytes: DEFAULT_EXECUTOR_LIMITS.file_mb * 1024 * 1024,
  });
  return { bytes, mime };
}

export interface GeomExportDeps {
  sql: Sql;
  storage: Pick<Storage, 'read' | 'write' | 'remove'>;
  log?: { warn: (obj: object, msg: string) => void };
}

interface ExportRow {
  id: string;
  requested_by_user_id: string;
  created_at: Date;
}

export async function runGeomExport(
  deps: GeomExportDeps,
  raw: unknown,
): Promise<'ready' | 'failed' | 'skipped' | 'refused'> {
  const { sql, storage } = deps;
  const parsed = GeomExportData.safeParse(raw);
  if (!parsed.success) {
    deps.log?.warn({ issues: parsed.error.issues.length }, 'geom-export payload refused');
    return 'refused';
  }
  const d = parsed.data;
  const [row] = await sql<ExportRow[]>`
    UPDATE plan_exports SET status = 'preparing', stage = 'reading_plan', updated_at = now()
     WHERE id = ${d.export_id} AND status = 'queued' AND kind = ${d.format}
       AND plan_id = ${d.plan_id} AND version = ${d.plan_version}
       AND options->>'object_id' = ${d.object_id}
    RETURNING id, requested_by_user_id, created_at`;
  if (!row) return 'skipped';
  try {
    const me = row.requested_by_user_id;
    const [plan] = await sql<{ ok: number }[]>`
      SELECT 1 AS ok
        FROM home_plans p
        JOIN home_plan_versions v ON v.plan_id = p.id AND v.version = ${d.plan_version}
        LEFT JOIN home_projects hp ON hp.id = p.project_id AND hp.deleted_at IS NULL
       WHERE p.id = ${d.plan_id} AND p.deleted_at IS NULL
         AND ${planReachableBy(sql, me)}`;
    if (!plan) throw new PlanGone();
    const spec = PartSpec.safeParse(
      await storedSpec(sql, {
        plan_id: d.plan_id,
        plan_version: d.plan_version,
        object_id: d.object_id,
      }),
    );
    if (!spec.success) throw new ExportRefused('the piece has no valid part spec');
    const hash = await specHash(spec.data);
    const compiled = compilePart({ kind: 'spec', spec: spec.data }, 'manifold');
    if (!compiled.job) throw new ExportRefused('the compiler refused the spec');
    const [build] = await sql<{ inspection: unknown; storage_key: string }[]>`
      SELECT g.inspection, f.storage_key FROM geometry_jobs g
        JOIN files f ON f.id = g.glb_file_id AND f.deleted_at IS NULL
                    AND f.purpose = 'geometry_preview'
       WHERE g.plan_id = ${d.plan_id} AND g.spec_hash = ${hash} AND g.run_id IS NULL
         AND g.status = 'done' AND g.executor_id = 'manifold'
         AND g.executor_version = ${MANIFOLD_EXECUTOR_VERSION}
         AND g.compiler_version = ${COMPILER_VERSION}
       ORDER BY g.finished_at DESC NULLS LAST, g.created_at DESC LIMIT 1`;
    if (!build) throw new ExportRefused('no finished preview of this spec');
    const inspection = InspectionReport.safeParse(build.inspection);
    if (!inspection.success) throw new ExportRefused('the preview has no inspection');
    const glb = new Uint8Array(await storage.read(build.storage_key, MAX_GLB_BYTES));
    const file = pieceExportFile({
      format: d.format,
      glb,
      inspection: inspection.data,
      job: compiled.job,
      object_id: d.object_id,
      version: d.plan_version,
      spec_hash: hash,
      at: new Date(row.created_at),
    });
    await sql`UPDATE plan_exports SET stage = 'writing_file', updated_at = now()
               WHERE id = ${row.id} AND status = 'preparing'`;
    const key = `exports/plans/${row.id}.${PART_EXPORT_FILES[d.format].ext}`;
    await storage.write(key, Buffer.from(file.bytes), file.mime);
    const sha = createHash('sha256').update(file.bytes).digest('hex');
    const [stored] = await sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, sha256, scan_status,
                         exif_stripped, moderation_status, derivation)
      VALUES (${me}, 'plan_export', ${key}, ${file.mime}, ${file.bytes.byteLength}, ${sha}, 'clean',
              true, 'approved', 'plan_export')
      RETURNING id`;
    const [ok] = await sql<{ id: string }[]>`
      UPDATE plan_exports SET status = 'ready', stage = 'ready', file_id = ${stored!.id},
                              byte_size = ${file.bytes.byteLength}, updated_at = now()
       WHERE id = ${row.id} AND status = 'preparing' RETURNING id`;
    if (!ok) {
      await storage.remove(key);
      await sql`UPDATE files SET deleted_at = now() WHERE id = ${stored!.id}`;
      return 'skipped';
    }
    return 'ready';
  } catch (err) {
    const reason = err instanceof PlanGone ? 'plan_gone' : 'render';
    deps.log?.warn(
      {
        exportId: d.export_id,
        err: err instanceof Error ? err.name : 'Error',
        why: err instanceof ExportRefused ? err.message : undefined,
        reason,
      },
      'piece export failed',
    );
    await sql`
      UPDATE plan_exports SET status = 'failed', stage = 'failed', failure_reason = ${reason},
                              updated_at = now()
       WHERE id = ${row.id} AND status = 'preparing'`;
    return 'failed';
  }
}
