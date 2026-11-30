import {
  DRAWING_ISSUE_PURPOSE_LABELS,
  PlanSceneAny,
  type DrawingIssuePurpose,
  type PlanStatusStep,
} from '@tatva/contracts';
import { upgradePlan } from '@tatva/design';
import type { DrawingIssueData, Storage } from '@tatva/storage';
import type { Sql } from 'postgres';
import { renderPlanSheets, type PlanSheetsResult } from '../exports/plan-sheets-pdf';
import { loadFonts, pdfDate } from './board-export';
import { PLAN_STATUS_LABEL } from './plan-sheets';

/**
 * Scenario 2 W1.09: renders a drawing issue. Without `approval_id` it writes the issued file once
 * (queued or failed only, so a retry keeps the same revision letter, AC-10). With `approval_id` it
 * writes a stamped copy for that approval (approved and in force only); the issued file is never
 * touched (AC-04). Both print the revision line, the revision table and the checks at issue; only
 * the stamped copy prints the approval line.
 */
interface IssueRow {
  id: string;
  plan_id: string;
  version: number;
  sequence: number;
  revision: string;
  purpose: DrawingIssuePurpose;
  paper: 'A4' | 'A3';
  options: unknown;
  lint_summary: unknown;
  status_at_issue: string;
  owner_user_id: string;
  title: string;
}

const json = (v: unknown) => (typeof v === 'string' ? (JSON.parse(v) as unknown) : v);

export async function runDrawingIssue(
  deps: {
    sql: Sql;
    storage: Pick<Storage, 'write'>;
    now?: () => Date;
    /** Tests read what was drawn. */
    onRendered?: (r: PlanSheetsResult) => void;
  },
  data: DrawingIssueData,
): Promise<'ready' | 'skipped' | 'failed'> {
  const { sql, storage } = deps;
  const stamp = data.approval_id ?? null;
  const [issue] = await sql<IssueRow[]>`
    SELECT i.id, i.plan_id, i.version, i.sequence, i.revision, i.purpose, i.paper, i.options,
           i.lint_summary, i.status_at_issue, p.owner_user_id, p.title
      FROM drawing_issues i JOIN home_plans p ON p.id = i.plan_id AND p.deleted_at IS NULL
     WHERE i.id = ${data.issue_id}`;
  if (!issue) return 'skipped';

  let approval: { name: string; role: string; at: Date; scope: string; wording: string } | null =
    null;
  if (stamp) {
    const [a] = await sql<
      { name: string; role: string; at: Date; scope: string; wording: string; done: boolean }[]
    >`
      SELECT a.approver_name_snapshot AS name, a.approver_role AS role, a.decided_at AS at,
             a.scope, a.wording_version AS wording,
             EXISTS (SELECT 1 FROM drawing_issue_files f
                      WHERE f.issue_id = ${issue.id} AND f.approval_id = a.id) AS done
        FROM approvals a
       WHERE a.id = ${stamp} AND a.subject_kind = 'drawing_issue' AND a.subject_id = ${issue.id}
         AND a.decision = 'approved'
         AND NOT EXISTS (SELECT 1 FROM approvals b WHERE b.supersedes_id = a.id)`;
    if (!a || a.done) return 'skipped';
    approval = a;
  } else {
    const [claimed] = await sql<{ id: string }[]>`
      UPDATE drawing_issues SET render_status = 'preparing', failure_reason = NULL, updated_at = now()
       WHERE id = ${issue.id} AND render_status IN ('queued', 'failed') RETURNING id`;
    if (!claimed) return 'skipped';
  }

  try {
    const [v] = await sql<{ scene: unknown }[]>`
      SELECT scene FROM home_plan_versions WHERE plan_id = ${issue.plan_id} AND version = ${issue.version}`;
    const parsed = PlanSceneAny.safeParse(v?.scene);
    if (!parsed.success) throw new Error('scene does not parse');
    const scene = upgradePlan(parsed.data);
    // The revision table: this issue and every earlier one, with the approval in force.
    const earlier = await sql<
      {
        revision: string;
        created_at: Date;
        purpose: DrawingIssuePurpose;
        version: number;
        note: string | null;
        decision: string | null;
      }[]
    >`
      SELECT i.revision, i.created_at, i.purpose, i.version, i.note,
             (SELECT a.decision FROM approvals a
               WHERE a.subject_kind = 'drawing_issue' AND a.subject_id = i.id
                 AND NOT EXISTS (SELECT 1 FROM approvals b WHERE b.supersedes_id = a.id)
               ORDER BY a.decided_at DESC LIMIT 1) AS decision
        FROM drawing_issues i
       WHERE i.plan_id = ${issue.plan_id} AND i.sequence <= ${issue.sequence}
       ORDER BY i.sequence`;
    const approvalWord = (d: string | null) =>
      d === 'approved' ? 'Approved' : d === 'rejected' ? 'Not approved' : 'Not yet';
    const lint = json(issue.lint_summary) as { errors?: number; warnings?: number };
    const options = (json(issue.options) ?? {}) as {
      levels?: string[];
      schedules?: Partial<Record<'doors' | 'windows' | 'furniture' | 'materials', boolean>>;
    };
    const purpose = DRAWING_ISSUE_PURPOSE_LABELS[issue.purpose];
    const result = await renderPlanSheets(
      {
        scene,
        planName: issue.title,
        statusLabel:
          PLAN_STATUS_LABEL[issue.status_at_issue as PlanStatusStep] ?? issue.status_at_issue,
        date: pdfDate((deps.now ?? (() => new Date()))()),
        paper: issue.paper,
        levelIds: options.levels ?? null,
        schedules: {
          doors: options.schedules?.doors !== false,
          windows: options.schedules?.windows !== false,
          furniture: options.schedules?.furniture !== false,
          materials: options.schedules?.materials !== false,
        },
        issue: {
          line:
            `Revision ${issue.revision}, ${purpose}, plan version ${issue.version}. ` +
            `Checks at issue: ${Number(lint.errors ?? 0)} errors, ${Number(lint.warnings ?? 0)} warnings.`,
          revisions: earlier.map((e) => [
            e.revision,
            pdfDate(new Date(e.created_at)),
            DRAWING_ISSUE_PURPOSE_LABELS[e.purpose],
            String(e.version),
            e.note ?? '',
            approvalWord(e.decision),
          ]),
          ...(approval
            ? {
                stamp:
                  `Approved by ${approval.name} (${approval.role}), ${pdfDate(new Date(approval.at))}, ` +
                  `scope ${approval.scope}, wording ${approval.wording}.`,
              }
            : {}),
        },
      },
      loadFonts(),
      {},
    );
    deps.onRendered?.(result);
    const key = stamp
      ? `exports/issues/${issue.id}/stamped-${stamp}.pdf`
      : `exports/issues/${issue.id}/issued.pdf`;
    await storage.write(key, Buffer.from(result.bytes), 'application/pdf');
    await sql.begin(async (tx) => {
      const [file] = await tx<{ id: string }[]>`
        INSERT INTO files (owner_user_id, purpose, storage_key, mime, size_bytes, scan_status, exif_stripped,
                           moderation_status, derivation)
        VALUES (${issue.owner_user_id}, 'drawing_issue', ${key}, 'application/pdf', ${result.bytes.byteLength},
                'clean', true, 'approved', 'plan_export')
        RETURNING id`;
      await tx`
        INSERT INTO drawing_issue_files (issue_id, role, approval_id, file_id, page_count, byte_size)
        VALUES (${issue.id}, ${stamp ? 'stamped' : 'issued'}, ${stamp}, ${file!.id}, ${result.pageCount},
                ${result.bytes.byteLength})`;
      if (!stamp)
        await tx`UPDATE drawing_issues SET render_status = 'ready', updated_at = now() WHERE id = ${issue.id}`;
    });
    return 'ready';
  } catch {
    if (!stamp)
      await sql`
        UPDATE drawing_issues SET render_status = 'failed', failure_reason = 'render', updated_at = now()
         WHERE id = ${issue.id} AND render_status = 'preparing'`;
    return 'failed';
  }
}
