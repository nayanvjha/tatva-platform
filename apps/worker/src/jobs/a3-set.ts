import {
  DRAWING_ISSUE_PURPOSE_LABELS,
  OUTPUT_LEVEL_LABELS,
  PlanSceneAny,
  type DrawingIssuePurpose,
  type PlanStatusStep,
} from '@tatva/contracts';
import { upgradePlan } from '@tatva/design';
import type { Storage } from '@tatva/storage';
import type { Sql } from 'postgres';
import { renderA3Set, type A3SetInclude, type A3SetResult } from '../exports/a3-set-pdf';
import { planVersionLevel } from '../exports/output-level';
import { PlanSheetsStopped } from '../exports/plan-sheets-pdf';
import { loadFonts, pdfDate } from './board-export';
import { PLAN_STATUS_LABEL } from './plan-sheets';

/**
 * Scenario 2 W2.10: the combined A3 drawing set (`j39-plan-a3-set` on the `exports` queue), step by
 * step as J-39 (`plan-sheets.ts`):
 *
 * 1. claims the a3_set row (`queued` to `preparing`, stage `reading_plan`);
 * 2. reads only the requested version, joined to a requester who can still reach the plan (its
 *    owner, an active plan member, or the owner or an active member of its project); a plan or
 *    version gone since the request fails with `plan_gone`;
 * 3. reads the project name, the W1.09 issue on the row with its latest standing approval, the
 *    plan's issues up to it for the one revision table, and the version's output level;
 * 4. draws the set (stage `drawing_sheets`, `progress_done` after each sheet, stopping at the next
 *    sheet when the row was cancelled; nothing is stored then);
 * 5. stores the PDF at `exports/plans/<id>.pdf` as a private `plan_export` file owned by the
 *    requester and marks the row ready. The J-39 sweep removes it like any plan export.
 *
 * It only reads approvals, never writes one. A render fault fails the row with `render`; logs carry
 * the export id and the error name only, never plan, project or room names.
 */
interface ExportRow {
  id: string;
  plan_id: string;
  version: number;
  requested_by_user_id: string;
  issue_id: string | null;
  options: { include?: Partial<A3SetInclude>; rcp_off?: boolean };
}

export interface A3SetDeps {
  sql: Sql;
  storage: Pick<Storage, 'write' | 'remove'>;
  now?: () => Date;
  log?: { warn: (obj: object, msg: string) => void };
  /** Tests read the renderer's record of what it drew. */
  onRendered?: (result: A3SetResult) => void;
  /** Tests act between sheets (cancel, or throw as a render fault would) after this many sheets. */
  afterSheet?: (done: number) => Promise<void>;
}

interface IssueRow {
  revision: string;
  purpose: DrawingIssuePurpose;
  sequence: number;
  decision: string | null;
  name: string | null;
  role: string | null;
  at: Date | null;
}

class PlanGone extends Error {
  constructor() {
    super('plan gone');
    this.name = 'PlanGone';
  }
}

/**
 * The approval state as the client's state, never as Tatva approving (spec risk "user confusion"):
 * "Awaiting approval" until the client decides on an issue sent for their approval.
 */
export function approvalLineOf(
  issue: Pick<IssueRow, 'decision' | 'name' | 'role' | 'at' | 'purpose'> | null,
): string {
  if (!issue) return 'Not issued for approval';
  if (issue.decision === 'approved')
    return `Approved by ${issue.name ?? 'the client'}${issue.role ? ` (${issue.role})` : ''}${
      issue.at ? `, ${pdfDate(new Date(issue.at))}` : ''
    }`;
  if (issue.decision === 'rejected') return 'Not approved';
  return issue.purpose === 'client_approval' ? 'Awaiting approval' : 'Approval not asked for';
}

const approvalWord = (d: string | null) =>
  d === 'approved' ? 'Approved' : d === 'rejected' ? 'Not approved' : 'Not yet';

export async function runA3Set(
  deps: A3SetDeps,
  exportId: string,
): Promise<'ready' | 'failed' | 'skipped'> {
  const { sql, storage } = deps;
  const [row] = await sql<ExportRow[]>`
    UPDATE plan_exports SET status = 'preparing', stage = 'reading_plan', updated_at = now()
     WHERE id = ${exportId} AND status = 'queued' AND kind = 'a3_set'
    RETURNING id, plan_id, version, requested_by_user_id, issue_id, options`;
  if (!row) return 'skipped';
  const stillPreparing = async () => {
    const [s] = await sql<
      { status: string }[]
    >`SELECT status FROM plan_exports WHERE id = ${row.id}`;
    return s?.status === 'preparing';
  };
  try {
    const me = row.requested_by_user_id;
    const [plan] = await sql<
      { title: string; scene: unknown; status: PlanStatusStep; project: string | null }[]
    >`
      SELECT p.title, v.scene, v.status, hp.name AS project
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

    // The issue on the row (same plan and version, checked again here) and its standing approval.
    let issue: IssueRow | null = null;
    if (row.issue_id) {
      const [i] = await sql<IssueRow[]>`
        SELECT i.revision, i.purpose, i.sequence, a.decision, a.approver_name_snapshot AS name,
               a.approver_role AS role, a.decided_at AS at
          FROM drawing_issues i
          LEFT JOIN LATERAL (
            SELECT a.decision, a.approver_name_snapshot, a.approver_role, a.decided_at FROM approvals a
             WHERE a.subject_kind = 'drawing_issue' AND a.subject_id = i.id
               AND NOT EXISTS (SELECT 1 FROM approvals b WHERE b.supersedes_id = a.id)
             ORDER BY a.decided_at DESC LIMIT 1) a ON true
         WHERE i.id = ${row.issue_id} AND i.plan_id = ${row.plan_id} AND i.version = ${row.version}`;
      if (!i) throw new PlanGone();
      issue = i;
    }
    const earlier = await sql<
      {
        revision: string;
        created_at: Date;
        purpose: DrawingIssuePurpose;
        version: number;
        decision: string | null;
      }[]
    >`
      SELECT i.revision, i.created_at, i.purpose, i.version,
             (SELECT a.decision FROM approvals a
               WHERE a.subject_kind = 'drawing_issue' AND a.subject_id = i.id
                 AND NOT EXISTS (SELECT 1 FROM approvals b WHERE b.supersedes_id = a.id)
               ORDER BY a.decided_at DESC LIMIT 1) AS decision
        FROM drawing_issues i
       WHERE i.plan_id = ${row.plan_id}
         ${issue ? sql`AND i.sequence <= ${issue.sequence}` : sql``}
       ORDER BY i.sequence`;
    if (!(await stillPreparing())) return 'skipped';

    await sql`UPDATE plan_exports SET stage = 'drawing_sheets', updated_at = now() WHERE id = ${row.id}`;
    const level = await planVersionLevel(sql, row.plan_id, Number(row.version), plan.status);
    const inc = row.options.include ?? {};
    const approvalLine = approvalLineOf(issue);
    const result = await renderA3Set(
      {
        scene,
        planId: row.plan_id,
        planName: plan.title,
        projectName: plan.project,
        version: Number(row.version),
        statusLabel: PLAN_STATUS_LABEL[plan.status] ?? plan.status,
        outputLevelLabel: OUTPUT_LEVEL_LABELS[level.output_level],
        revision: issue?.revision ?? null,
        purposeLabel: issue ? DRAWING_ISSUE_PURPOSE_LABELS[issue.purpose] : null,
        approvalLine,
        revisions: earlier.map((e) => [
          e.revision,
          pdfDate(new Date(e.created_at)),
          DRAWING_ISSUE_PURPOSE_LABELS[e.purpose],
          String(e.version),
          approvalWord(e.decision),
        ]),
        date: pdfDate((deps.now ?? (() => new Date()))()),
        include: {
          plans: inc.plans !== false,
          elevations: inc.elevations !== false,
          sections: inc.sections !== false,
          rcp: inc.rcp === true,
          schedules: inc.schedules !== false,
        },
        rcpOff: row.options.rcp_off === true,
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
    if (err instanceof PlanSheetsStopped) return 'skipped';
    const reason = err instanceof PlanGone ? 'plan_gone' : 'render';
    deps.log?.warn(
      { exportId, err: err instanceof Error ? err.name : 'Error', reason },
      'plan a3 set failed',
    );
    await sql`
      UPDATE plan_exports SET status = 'failed', stage = 'failed', failure_reason = ${reason},
                              updated_at = now()
       WHERE id = ${row.id} AND status = 'preparing'`;
    return 'failed';
  }
}
