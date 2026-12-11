import {
  InspectionReport,
  PART_CHECK_METHODS,
  type PartCheckMethodId,
  type PartCheckReport,
  type PartCheckStatus,
  type PartFinding,
} from '@tatva/contracts';
import { CLEARANCE_RULE_RE, PART_CHECKS_VERSION } from '@tatva/design';
import { sql } from 'drizzle-orm';

/**
 * AHS-P02.8: the part checks as `validation_records` (0107, widened by 0137) and the inspection
 * they read. One record per method (`PART_CHECK_METHODS`, seed 128, all draft), never one per
 * finding, so an approval lists at most four ids. Written only in the approve transaction; a
 * record is append-only and goes with the plan or the person. No route reads them yet.
 */

interface Exec {
  execute: (q: ReturnType<typeof sql>) => Promise<unknown>;
}

/** The rows a raw query returned (drizzle's `execute` on postgres-js answers an array). */
async function rowsOf(db: Exec, q: ReturnType<typeof sql>): Promise<unknown[]> {
  const rows = await db.execute(q);
  return Array.isArray(rows) ? (rows as unknown[]) : [];
}

/**
 * The inspection of the newest built preview of this spec on this plan (any version: the same
 * spec hash is the same geometry), or null. Read from `geometry_jobs`, never from a request body.
 */
export async function builtInspection(
  db: Exec,
  planId: string,
  objectId: string,
  specHash: string,
): Promise<InspectionReport | null> {
  const [row] = (await rowsOf(
    db,
    sql`
    SELECT inspection FROM geometry_jobs
     WHERE plan_id = ${planId} AND object_id = ${objectId} AND spec_hash = ${specHash}
       AND status = 'done' AND inspection IS NOT NULL
     ORDER BY finished_at DESC NULLS LAST, created_at DESC LIMIT 1`,
  )) as {
    inspection: unknown;
  }[];
  if (!row) return null;
  const raw =
    typeof row.inspection === 'string' ? (JSON.parse(row.inspection) as unknown) : row.inspection;
  const parsed = InspectionReport.safeParse(raw);
  return parsed.success ? parsed.data : null;
}

/**
 * AHS-P03.3: `builtInspection` for many pieces of one plan in one read (the parts list route): the
 * newest built preview of each piece's own spec hash, by object id. A piece with no built preview of
 * that spec is absent. Same filter and order as `builtInspection`.
 */
export async function builtInspections(
  db: Exec,
  planId: string,
  pieces: readonly { objectId: string; specHash: string }[],
): Promise<Map<string, InspectionReport>> {
  const out = new Map<string, InspectionReport>();
  if (!pieces.length) return out;
  const want = new Map(pieces.map((p) => [p.objectId, p.specHash]));
  const rows = (await rowsOf(
    db,
    sql`
    SELECT DISTINCT ON (object_id, spec_hash) object_id, spec_hash, inspection FROM geometry_jobs
     WHERE plan_id = ${planId} AND status = 'done' AND inspection IS NOT NULL
       AND object_id IN (${sql.join(
         [...want.keys()].map((id) => sql`${id}`),
         sql`, `,
       )})
       AND spec_hash IN (${sql.join(
         [...new Set(want.values())].map((h) => sql`${h}`),
         sql`, `,
       )})
     ORDER BY object_id, spec_hash, finished_at DESC NULLS LAST, created_at DESC`,
  )) as { object_id: string; spec_hash: string; inspection: unknown }[];
  for (const row of rows) {
    if (want.get(row.object_id) !== row.spec_hash) continue;
    const raw =
      typeof row.inspection === 'string' ? (JSON.parse(row.inspection) as unknown) : row.inspection;
    const parsed = InspectionReport.safeParse(raw);
    if (parsed.success) out.set(row.object_id, parsed.data);
  }
  return out;
}

/** Which method records a finding: layer 1 spec rules, layer 2 inspection, layer 3 split. */
export function methodOf(f: PartFinding): PartCheckMethodId {
  if (f.layer === 1) return 'part.spec_rules';
  if (f.layer === 2) return 'part.inspection';
  return CLEARANCE_RULE_RE.test(f.rule_id) ? 'part.room_clearance' : 'plan.validate';
}

export interface PartCheckRecord {
  method_id: PartCheckMethodId;
  method_version: string;
  layer: number;
  status: PartCheckStatus;
  missing: string[];
  result: Record<string, unknown>;
}

/**
 * The four records of one piece's report: a method with an error fails; the inspection is
 * `incomplete` (missing `inspection`) when layer 2 did not run; otherwise `pass`. A pass names
 * only what the checks read, never strength or stability.
 */
export function partCheckRecords(
  report: PartCheckReport,
  objectId: string,
  specHash: string | null,
): PartCheckRecord[] {
  const piece = report.pieces.find((p) => p.object_id === objectId);
  const mine = report.findings.filter((f) => f.object_id === objectId);
  return (Object.keys(PART_CHECK_METHODS) as PartCheckMethodId[]).flatMap((id) => {
    const m = PART_CHECK_METHODS[id];
    const ran =
      id === 'part.inspection'
        ? (piece?.layers.includes(2) ?? false)
        : id === 'part.spec_rules'
          ? (piece?.layers.includes(1) ?? false)
          : true;
    // A piece without a spec has no spec rules to record.
    if (id === 'part.spec_rules' && !ran) return [];
    const found = mine.filter((f) => methodOf(f) === id);
    const status: PartCheckStatus = found.some((f) => f.severity === 'error')
      ? 'fail'
      : ran
        ? 'pass'
        : 'incomplete';
    return [
      {
        method_id: id,
        method_version: m.version,
        layer: m.layer,
        status,
        missing: ran ? [] : ['inspection'],
        result: {
          checks_version: report.checks_version,
          object_id: objectId,
          spec_hash: specHash,
          errors: found.filter((f) => f.severity === 'error').length,
          warnings: found.filter((f) => f.severity === 'warning').length,
          // Ids, rules and computed numbers only (messages can carry plan labels).
          findings: found.slice(0, 40).map((f) => ({
            id: f.id,
            rule_id: f.rule_id,
            layer: f.layer,
            severity: f.severity,
            part_id: f.part_id,
            other_part_id: f.other_part_id,
            measured: f.measured,
            allowed: f.allowed,
            unit: f.unit,
            basis: f.basis,
          })),
        },
      },
    ];
  });
}

/** The code version stored on a record (as AI3-10 does: the checks version and the release). */
export function partChecksCodeVersion(): string {
  const release = (process.env.RELEASE ?? 'local').replace(/[^\w.-]/g, '').slice(0, 8);
  return `${PART_CHECKS_VERSION}@${release || 'local'}`.slice(0, 60);
}

export interface RecordContext {
  ownerId: string;
  planId: string;
  homeProjectId: string | null;
  /** The run the records belong to (the proposal's `ai_runs` id on approve). */
  runId: string;
  runKind: 'ai_run' | 'geometry_job' | 'plan_apply';
  objectId: string;
  label: string;
  version: number;
  specHash: string | null;
}

/** Inserts the records in the caller's transaction and returns their ids in method order. */
export async function insertPartCheckRecords(
  tx: Exec,
  ctx: RecordContext,
  records: readonly PartCheckRecord[],
): Promise<string[]> {
  const ids: string[] = [];
  const code = partChecksCodeVersion();
  const label = ctx.label.trim().slice(0, 80) || 'Furniture piece';
  // The spec is the plan version the person approved, never an estimate or a bare proposal.
  const inputs = [{ key: 'part_spec', label: 'Part spec', value: ctx.specHash, unit: null }];
  const sources = [{ key: 'part_spec', source: 'plan_version', ref: `v${ctx.version}` }];
  for (const r of records) {
    const [row] = (await rowsOf(
      tx,
      sql`
      INSERT INTO validation_records (owner_id, project_id, home_project_id, plan_id, run_id, run_kind,
                                      subject_kind, subject_id, subject_ref, subject_label,
                                      subject_version, layer, method_id, method_version, code_version,
                                      inputs, input_sources, missing, result, status, needs_engineer,
                                      created_at)
      VALUES (${ctx.ownerId}, NULL, ${ctx.homeProjectId}, ${ctx.planId}, ${ctx.runId}, ${ctx.runKind},
              'plan_part_spec', ${ctx.planId}, ${ctx.objectId.slice(0, 80)}, ${label}, ${ctx.version},
              ${r.layer}, ${r.method_id}, ${r.method_version}, ${code},
              ${JSON.stringify(inputs)}::jsonb, ${JSON.stringify(sources)}::jsonb,
              ${JSON.stringify(r.missing)}::jsonb, ${JSON.stringify(r.result)}::jsonb, ${r.status},
              false, clock_timestamp())
      RETURNING id`,
    )) as { id: string }[];
    ids.push(row!.id);
  }
  return ids;
}

/** The ids written for one run on one plan version (an idempotent replay answers the same). */
export async function recordIdsFor(
  db: Exec,
  planId: string,
  runId: string,
  version: number,
): Promise<string[]> {
  const rows = (await rowsOf(
    db,
    sql`
    SELECT id FROM validation_records
     WHERE plan_id = ${planId} AND run_id = ${runId} AND subject_version = ${version}
     ORDER BY created_at, id LIMIT 50`,
  )) as { id: string }[];
  return rows.map((r) => r.id);
}
