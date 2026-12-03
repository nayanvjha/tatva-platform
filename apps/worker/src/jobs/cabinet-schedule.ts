import { PlanSceneAny, type PlanStatusStep } from '@tatva/contracts';
import { cabinetsView, upgradePlan } from '@tatva/design';
import type { Storage } from '@tatva/storage';
import type { Sql } from 'postgres';
import {
  renderCabinetSchedulePdf,
  type CabinetSchedulePdfResult,
} from '../exports/cabinet-schedule-pdf';
import { planVersionLevel } from '../exports/output-level';
import { loadFonts, pdfDate } from './board-export';

/**
 * Scenario 2 W3.03: the cabinet schedule PDF (`j39-plan-cabinet-schedule` on the `exports` queue),
 * step by step as the A3 set (`a3-set.ts`): claims the `cabinet_schedule` row; reads only the
 * requested version, joined to a requester who can still reach the plan; computes the cabinets view
 * with the same pure package the API uses; stores the PDF as a private `plan_export` file owned by
 * the requester and marks the row ready. The J-39 sweep removes it like any plan export. Logs carry
 * the export id and the error name only.
 */
interface ExportRow {
  id: string;
  plan_id: string;
  version: number;
  requested_by_user_id: string;
}

export interface CabinetScheduleDeps {
  sql: Sql;
  storage: Pick<Storage, 'write' | 'remove'>;
  now?: () => Date;
  log?: { warn: (obj: object, msg: string) => void };
  onRendered?: (result: CabinetSchedulePdfResult) => void;
}

class PlanGone extends Error {
  constructor() {
    super('plan gone');
    this.name = 'PlanGone';
  }
}

export async function runCabinetSchedule(
  deps: CabinetScheduleDeps,
  exportId: string,
): Promise<'ready' | 'failed' | 'skipped'> {
  const { sql, storage } = deps;
  const [row] = await sql<ExportRow[]>`
    UPDATE plan_exports SET status = 'preparing', stage = 'reading_plan', updated_at = now()
     WHERE id = ${exportId} AND status = 'queued' AND kind = 'cabinet_schedule'
    RETURNING id, plan_id, version, requested_by_user_id`;
  if (!row) return 'skipped';
  try {
    const me = row.requested_by_user_id;
    const [plan] = await sql<{ title: string; scene: unknown; status: PlanStatusStep }[]>`
      SELECT p.title, v.scene, v.status
        FROM home_plans p
        JOIN home_plan_versions v ON v.plan_id = p.id AND v.version = ${row.version}
        LEFT JOIN home_projects hp ON hp.id = p.project_id AND hp.deleted_at IS NULL
       WHERE p.id = ${row.plan_id} AND p.deleted_at IS NULL
         AND (p.owner_user_id = ${me}
              OR EXISTS (SELECT 1 FROM plan_members m
                          WHERE m.plan_id = p.id AND m.user_id = ${me} AND m.status = 'active')
              OR hp.owner_user_id = ${me}
              OR EXISTS (SELECT 1 FROM project_members pm
                          WHERE pm.project_id = hp.id AND pm.user_id = ${me} AND pm.status = 'active'))`;
    if (!plan) throw new PlanGone();
    const parsed = PlanSceneAny.safeParse(plan.scene);
    if (!parsed.success) throw new Error('scene does not parse');
    const scene = upgradePlan(parsed.data);
    await sql`UPDATE plan_exports SET stage = 'drawing_sheets', progress_total = 1, progress_done = 0,
                     updated_at = now() WHERE id = ${row.id}`;
    const level = await planVersionLevel(sql, row.plan_id, Number(row.version), plan.status);
    const result = await renderCabinetSchedulePdf(
      {
        title: plan.title,
        version: Number(row.version),
        date: pdfDate((deps.now ?? (() => new Date()))()),
        view: cabinetsView(row.plan_id, Number(row.version), scene),
        level: level.output_level,
      },
      loadFonts(),
    );
    deps.onRendered?.(result);
    await sql`UPDATE plan_exports SET stage = 'writing_file', progress_done = 1, updated_at = now()
               WHERE id = ${row.id} AND status = 'preparing'`;
    const key = `exports/plans/${row.id}.pdf`;
    await storage.write(key, Buffer.from(result.bytes), 'application/pdf');
    const [file] = await sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status, exif_stripped,
                         moderation_status, derivation)
      VALUES (${me}, 'plan_export', ${key}, 'application/pdf', ${result.bytes.byteLength},
              'clean', true, 'approved', 'plan_export')
      RETURNING id`;
    const [ok] = await sql<{ id: string }[]>`
      UPDATE plan_exports SET status = 'ready', stage = 'ready', file_id = ${file!.id},
                              page_count = ${result.pageCount}, byte_size = ${result.bytes.byteLength},
                              output_level = ${level.output_level}, updated_at = now()
       WHERE id = ${row.id} AND status = 'preparing' RETURNING id`;
    if (!ok) {
      await storage.remove(key);
      await sql`UPDATE files SET deleted_at = now() WHERE id = ${file!.id}`;
      return 'skipped';
    }
    return 'ready';
  } catch (err) {
    const reason = err instanceof PlanGone ? 'plan_gone' : 'render';
    deps.log?.warn(
      { exportId, err: err instanceof Error ? err.name : 'Error', reason },
      'plan cabinet schedule failed',
    );
    await sql`
      UPDATE plan_exports SET status = 'failed', stage = 'failed', failure_reason = ${reason},
                              updated_at = now()
       WHERE id = ${row.id} AND status = 'preparing'`;
    return 'failed';
  }
}
