import { PlanSceneAny, SPATIAL_DEFAULT_WEIGHTS, SpatialWeightsSetting } from '@tatva/contracts';
import { assembleSnapshotReport, assembleSpatialIndex, upgradePlan } from '@tatva/design';
import { renderSpatialSnapshotPdf } from '@tatva/pdf';
import type { Storage } from '@tatva/storage';
import type { Sql } from 'postgres';

/**
 * SI-006 server path: one plan's Spatial Snapshot as a one-page PDF, modelled on J-39
 * (`plan-sheets.ts`) and kept in the same `plan_exports` table (kind `spatial_snapshot`). One job per
 * row on the `exports` queue:
 *
 * 1. claims the row (`queued` to `preparing`, stage `reading_plan`);
 * 2. reads only the requested version, joined to its plan with the requester as owner, and the
 *    project's city; a plan or version gone since the request fails with `plan_gone`;
 * 3. stage `drawing_sheets`: assembles the index on the deterministic engine (with the stored
 *    `spatial.weights`), the Snapshot report and the PDF (`@tatva/pdf`, the same renderer the plan
 *    studio uses in the browser); no model is involved;
 * 4. stage `writing_file`: stores `exports/plans/<id>.pdf` as a private `plan_export` file owned by
 *    the requester and marks the row ready. The J-39 sweep deletes it after delivery.
 *
 * A render fault fails the row with `render`; logs carry the export id and the error name only,
 * never plan or room names. The report never presents an estimate as measured or the score as a
 * professional assessment (the renderer draws the caveat and the limitations note on every copy).
 */

interface ExportRow {
  id: string;
  plan_id: string;
  version: number;
  requested_by_user_id: string;
}

export interface SpatialSnapshotDeps {
  sql: Sql;
  storage: Storage;
  now?: () => Date;
  log?: { warn: (obj: object, msg: string) => void };
}

class PlanGone extends Error {
  constructor() {
    super('plan gone');
    this.name = 'PlanGone';
  }
}

export async function runSpatialSnapshot(
  deps: SpatialSnapshotDeps,
  exportId: string,
): Promise<'ready' | 'failed' | 'skipped'> {
  const { sql, storage } = deps;
  const [row] = await sql<ExportRow[]>`
    UPDATE plan_exports SET status = 'preparing', stage = 'reading_plan', updated_at = now()
     WHERE id = ${exportId} AND status = 'queued' AND kind = 'spatial_snapshot'
    RETURNING id, plan_id, version, requested_by_user_id`;
  if (!row) return 'skipped';
  try {
    const [plan] = await sql<{ title: string; scene: unknown; city: string | null }[]>`
      SELECT p.title, v.scene, hp.requirements ->> 'city' AS city
        FROM home_plans p
        JOIN home_plan_versions v ON v.plan_id = p.id AND v.version = ${row.version}
        LEFT JOIN home_projects hp ON hp.id = p.project_id
       WHERE p.id = ${row.plan_id} AND p.owner_user_id = ${row.requested_by_user_id}
         AND p.deleted_at IS NULL`;
    if (!plan) throw new PlanGone();
    const parsed = PlanSceneAny.safeParse(plan.scene);
    if (!parsed.success) throw new Error('scene does not parse');
    const scene = upgradePlan(parsed.data);

    const [stored] = await sql<{ value: unknown }[]>`
      SELECT value FROM settings WHERE key = 'spatial.weights'`;
    const weightsSetting = SpatialWeightsSetting.safeParse(stored?.value);
    const weights = {
      ...SPATIAL_DEFAULT_WEIGHTS,
      ...(weightsSetting.success ? weightsSetting.data.weights : {}),
    };

    await sql`UPDATE plan_exports SET stage = 'drawing_sheets', progress_total = 1, progress_done = 0,
                                      updated_at = now()
               WHERE id = ${row.id} AND status = 'preparing'`;
    const index = assembleSpatialIndex(scene, { city: plan.city, weights });
    const report = assembleSnapshotReport(index, {
      planTitle: plan.title.trim() || 'Your plan',
      generatedAt: (deps.now ?? (() => new Date()))().toISOString(),
    });
    const bytes = await renderSpatialSnapshotPdf(report);

    await sql`UPDATE plan_exports SET stage = 'writing_file', progress_done = 1, updated_at = now()
               WHERE id = ${row.id} AND status = 'preparing'`;
    // Drawn only from the member's own plan, so stored as approved (as J-39).
    const key = `exports/plans/${row.id}.pdf`;
    await storage.write(key, Buffer.from(bytes), 'application/pdf');
    const [file] = await sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status, exif_stripped,
                         moderation_status, derivation)
      VALUES (${row.requested_by_user_id}, 'plan_export', ${key}, 'application/pdf', ${bytes.byteLength},
              'clean', true, 'approved', 'plan_export')
      RETURNING id`;
    const [ok] = await sql<{ id: string }[]>`
      UPDATE plan_exports SET status = 'ready', stage = 'ready', file_id = ${file!.id},
                              page_count = 1, byte_size = ${bytes.byteLength}, updated_at = now()
       WHERE id = ${row.id} AND status = 'preparing' RETURNING id`;
    if (!ok) {
      // Cancelled while writing: nothing is kept.
      await storage.remove(key);
      await sql`UPDATE files SET deleted_at = now() WHERE id = ${file!.id}`;
      return 'skipped';
    }
    return 'ready';
  } catch (err) {
    const reason = err instanceof PlanGone ? 'plan_gone' : 'render';
    deps.log?.warn(
      { exportId, err: err instanceof Error ? err.name : 'Error', reason },
      'spatial snapshot failed',
    );
    await sql`
      UPDATE plan_exports SET status = 'failed', stage = 'failed', failure_reason = ${reason},
                              updated_at = now()
       WHERE id = ${row.id} AND status = 'preparing'`;
    return 'failed';
  }
}
