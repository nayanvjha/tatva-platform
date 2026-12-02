import { OUTPUT_LEVEL_LABELS, PlanSceneAny, type PlanStatusStep } from '@tatva/contracts';
import { upgradePlan } from '@tatva/design';
import type { Storage } from '@tatva/storage';
import type { Sql } from 'postgres';
import {
  PlanSheetsStopped,
  renderPlanSheets,
  type PlanSheetsResult,
  type SheetPaper,
} from '../exports/plan-sheets-pdf';
import { loadFonts, pdfDate } from './board-export';
import { planVersionLevel } from '../exports/output-level';

/**
 * J-39 plan drawing sheets (DS-063; D-DS-250 to D-DS-256), modelled step by step on J-25
 * (`board-export.ts`). One job per `plan_exports` row on the `exports` queue:
 *
 * 1. claims the row (`queued` to `preparing`, stage `reading_plan`);
 * 2. reads only the requested version, by id, joined to its plan and to the requester as owner;
 *    a plan or version gone since the request fails with `plan_gone`;
 * 3. upgrades the scene with the engine and sets stage `drawing_sheets` with `progress_total` as
 *    the sheet count, writing `progress_done` after each sheet and stopping at the next sheet when
 *    the row was cancelled (nothing is stored then);
 * 4. sets stage `writing_file`, stores the PDF at `exports/plans/<id>.pdf` as a private
 *    `plan_export` file owned by the requester, and marks the row ready.
 *
 * A render fault fails the row with `render`; logs carry the export id and the error name only,
 * never plan or room names. The sweep removes every export file and row older than
 * `features.plan_sheets.sweep_after_minutes`, whatever its state (D-DS-252).
 */
export const PLAN_SHEETS_SWEEP_JOB = 'j39-plan-sheets-sweep';

/** The status step labels the web shows (`apps/web/.../plan-studio/format.ts` `STEP_LABEL`);
 * Tatva's own AI is named "Tatva AI" in print too (founder, 29 Nov 2026). */
export const PLAN_STATUS_LABEL: Record<PlanStatusStep, string> = {
  ai_generated: 'Tatva AI generated',
  user_edited: 'User edited',
  rule_checked: 'Rule checked',
  geometry_validated: 'Geometry validated',
  professionally_reviewed: 'Professionally reviewed',
  site_verified: 'Site verified',
  execution_approved: 'Execution approved',
};

interface ExportRow {
  id: string;
  plan_id: string;
  version: number;
  requested_by_user_id: string;
  options: {
    paper?: SheetPaper;
    levels?: string[];
    schedules?: { doors?: boolean; windows?: boolean; furniture?: boolean; materials?: boolean };
  };
}

export interface PlanSheetsDeps {
  sql: Sql;
  storage: Storage;
  now?: () => Date;
  log?: { warn: (obj: object, msg: string) => void };
  /** Tests read the renderer's record of what it drew. */
  onRendered?: (result: PlanSheetsResult) => void;
  /** Tests stop between sheets (as a `DELETE` would) after this many sheets. */
  afterSheet?: (done: number) => Promise<void>;
}

/** Thrown when the plan or its version no longer exists. */
class PlanGone extends Error {
  constructor() {
    super('plan gone');
    this.name = 'PlanGone';
  }
}

export async function runPlanSheets(
  deps: PlanSheetsDeps,
  exportId: string,
): Promise<'ready' | 'failed' | 'skipped'> {
  const { sql, storage } = deps;
  const [row] = await sql<ExportRow[]>`
    UPDATE plan_exports SET status = 'preparing', stage = 'reading_plan', updated_at = now()
     WHERE id = ${exportId} AND status = 'queued'
    RETURNING id, plan_id, version, requested_by_user_id, options`;
  if (!row) return 'skipped';
  const stillPreparing = async () => {
    const [s] = await sql<
      { status: string }[]
    >`SELECT status FROM plan_exports WHERE id = ${row.id}`;
    return s?.status === 'preparing';
  };
  try {
    // Only the requested version, joined to the requester as the plan's owner (prompt section 11).
    const [plan] = await sql<{ title: string; scene: unknown; status: PlanStatusStep }[]>`
      SELECT p.title, v.scene, v.status
        FROM home_plans p
        JOIN home_plan_versions v ON v.plan_id = p.id AND v.version = ${row.version}
       WHERE p.id = ${row.plan_id} AND p.owner_user_id = ${row.requested_by_user_id}
         AND p.deleted_at IS NULL`;
    if (!plan) throw new PlanGone();
    const parsed = PlanSceneAny.safeParse(plan.scene);
    if (!parsed.success) throw new Error('scene does not parse');
    const scene = upgradePlan(parsed.data);
    if (!(await stillPreparing())) return 'skipped';

    await sql`UPDATE plan_exports SET stage = 'drawing_sheets', updated_at = now() WHERE id = ${row.id}`;
    const level = await planVersionLevel(sql, row.plan_id, Number(row.version), plan.status);
    const o = row.options;
    const result = await renderPlanSheets(
      {
        scene,
        planName: plan.title,
        statusLabel: PLAN_STATUS_LABEL[plan.status] ?? plan.status,
        outputLevelLabel: OUTPUT_LEVEL_LABELS[level.output_level],
        date: pdfDate((deps.now ?? (() => new Date()))()),
        paper: o.paper === 'A3' ? 'A3' : 'A4',
        levelIds: o.levels ?? null,
        schedules: {
          doors: o.schedules?.doors !== false,
          windows: o.schedules?.windows !== false,
          furniture: o.schedules?.furniture !== false,
          materials: o.schedules?.materials !== false,
        },
      },
      loadFonts(),
      {
        onTotal: async (total) => {
          await sql`UPDATE plan_exports SET progress_total = ${total}, progress_done = 0, updated_at = now()
                     WHERE id = ${row.id}`;
        },
        onSheet: async (done) => {
          await sql`UPDATE plan_exports SET progress_done = ${done}, updated_at = now() WHERE id = ${row.id}`;
          await deps.afterSheet?.(done);
          return stillPreparing();
        },
      },
    );
    deps.onRendered?.(result);

    await sql`UPDATE plan_exports SET stage = 'writing_file', updated_at = now()
               WHERE id = ${row.id} AND status = 'preparing'`;
    // Drawn only from the member's own plan, so stored as approved (as J-25, D-A4-49).
    const key = `exports/plans/${row.id}.pdf`;
    await storage.write(key, Buffer.from(result.bytes), 'application/pdf');
    const [file] = await sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status, exif_stripped,
                         moderation_status, derivation)
      VALUES (${row.requested_by_user_id}, 'plan_export', ${key}, 'application/pdf', ${result.bytes.byteLength},
              'clean', true, 'approved', 'plan_export')
      RETURNING id`;
    const [ok] = await sql<{ id: string }[]>`
      UPDATE plan_exports SET status = 'ready', stage = 'ready', file_id = ${file!.id},
                              page_count = ${result.pageCount}, byte_size = ${result.bytes.byteLength},
                              output_level = ${level.output_level}, updated_at = now()
       WHERE id = ${row.id} AND status = 'preparing' RETURNING id`;
    if (!ok) {
      // Cancelled while writing: nothing is kept.
      await storage.remove(key);
      await sql`UPDATE files SET deleted_at = now() WHERE id = ${file!.id}`;
      return 'skipped';
    }
    return 'ready';
  } catch (err) {
    if (err instanceof PlanSheetsStopped) return 'skipped';
    const reason = err instanceof PlanGone ? 'plan_gone' : 'render';
    // The error name only, never the plan or room names.
    deps.log?.warn(
      { exportId, err: err instanceof Error ? err.name : 'Error', reason },
      'plan sheets failed',
    );
    await sql`
      UPDATE plan_exports SET status = 'failed', stage = 'failed', failure_reason = ${reason},
                              updated_at = now()
       WHERE id = ${row.id} AND status = 'preparing'`;
    return 'failed';
  }
}

/** J-39 sweep: removes export files and rows past their age, whatever their state (D-DS-252). */
export async function runPlanSheetsSweep(
  deps: { sql: Sql; storage: Storage },
  sweepAfterMinutes: number,
): Promise<{ removed: number }> {
  const old = await deps.sql<{ id: string; file_id: string | null; storage_key: string | null }[]>`
    SELECT e.id, e.file_id, f.storage_key FROM plan_exports e LEFT JOIN files f ON f.id = e.file_id
     WHERE e.created_at < now() - make_interval(mins => ${sweepAfterMinutes})`;
  for (const e of old) {
    if (e.storage_key) await deps.storage.remove(e.storage_key);
    if (e.file_id)
      await deps.sql`UPDATE files SET deleted_at = coalesce(deleted_at, now()) WHERE id = ${e.file_id}`;
    await deps.sql`DELETE FROM plan_exports WHERE id = ${e.id}`;
  }
  return { removed: old.length };
}
