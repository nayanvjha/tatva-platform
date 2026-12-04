/**
 * Scenario 2 W4.02: the handover record of one job, read the same way by the API (`GET
 * /projects/{id}/handover`, inside its transaction through `runnerOf`) and by the worker that draws the
 * handover pack, so the screen and the PDF cannot drift. Plain SQL through the shared `SqlRunner`;
 * the shaping (which accepted version changed a line, outstanding items, rooms) is the pure contracts
 * functions. Callers check who may read; this only reads by job id.
 */
import {
  FORMER_PROFESSIONAL_NAME,
  handoverChangedInVersion,
  handoverNoMoneyLine,
  handoverOutstanding,
  handoverRooms,
  type HandoverApproval,
  type HandoverDocument,
  type HandoverIssue,
  type HandoverLine,
  type HandoverMilestone,
  type HandoverSummary,
  type ProjectStatus,
} from '@tatva/contracts';
import type { SqlRunner } from './portfolio-hold';

const iso = (column: string) =>
  `to_char(${column} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;

/** The summary without the latest export (the API adds it with a signed link; the PDF has none). */
export type HandoverRecord = Omit<HandoverSummary, 'latest_export'> & {
  conversation_id: string;
  homeowner_user_id: string;
  pro_user_id: string;
  /** Instants for the cover: when the estimate was first agreed and when the job closed. */
  accepted_at: string | null;
  closed_at: string | null;
};

export async function loadHandoverRecord(
  run: SqlRunner,
  projectId: string,
): Promise<HandoverRecord | null> {
  const [p] = await run(
    `SELECT p.id, p.conversation_id, p.title, p.status::text AS status, p.homeowner_user_id,
            pr.user_id AS pro_user_id, p.accepted_estimate_version, p.handover_note,
            ${iso('p.handover_requested_at')} AS requested_at, ${iso('p.accepted_at')} AS accepted_at,
            ${iso('p.closed_at')} AS closed_at,
            CASE WHEN p.professional_name IS NOT NULL THEN p.professional_name
                 WHEN pr.deleted_at IS NOT NULL OR pu.status = 'deleted' THEN $2
                 ELSE left(coalesce(nullif(btrim(pr.business_name), ''), pr.display_name), 120) END AS pro_name,
            CASE WHEN hu.status = 'deleted' THEN 'Former member'
                 ELSE left(coalesce(nullif(btrim(hu.name), ''), 'Homeowner'), 120) END AS ho_name
       FROM projects p
       JOIN professionals pr ON pr.id = p.professional_id
       JOIN users pu ON pu.id = pr.user_id
       JOIN users hu ON hu.id = p.homeowner_user_id
      WHERE p.id = $1::uuid`,
    [projectId, FORMER_PROFESSIONAL_NAME],
  );
  if (!p) return null;

  // Every line of every accepted version (accepted now, or superseded by a later acceptance), for the
  // changed-in-version history; declined and withdrawn versions are not agreements.
  const history = await run(
    `SELECT l.version, l.line_key, l.label, l.quantity::text AS quantity, l.unit, l.rate_paise::text AS rate_paise,
            l.amount_paise::text AS amount_paise
       FROM project_estimate_lines l
       JOIN project_estimates e ON e.project_id = l.project_id AND e.version = l.version
      WHERE l.project_id = $1::uuid AND e.status IN ('accepted', 'superseded')
      ORDER BY l.version, l.line_no`,
    [projectId],
  );
  const changed = handoverChangedInVersion(
    history.map((h) => ({
      version: Number(h.version),
      line_key: String(h.line_key),
      label: String(h.label),
      quantity: Number(h.quantity),
      unit: String(h.unit),
      rate_paise: Number(h.rate_paise),
      amount_paise: Number(h.amount_paise),
    })),
  );

  const lineRows = await run(
    `SELECT h.line_key, h.estimate_version, h.result, h.note, ${iso('h.checked_at')} AS checked_at,
            l.line_no, l.room, l.label, l.quantity::text AS quantity, l.unit, l.amount_paise::text AS amount_paise
       FROM project_handover_lines h
       JOIN project_estimate_lines l
         ON l.project_id = h.project_id AND l.version = h.estimate_version AND l.line_key = h.line_key
      WHERE h.project_id = $1::uuid
      ORDER BY l.line_no`,
    [projectId],
  );
  const lines: HandoverLine[] = lineRows.map((r) => ({
    line_key: String(r.line_key),
    line_no: Number(r.line_no),
    room: (r.room as string | null) ?? null,
    label: String(r.label),
    quantity: Number(r.quantity),
    unit: r.unit as HandoverLine['unit'],
    amount_paise: Number(r.amount_paise),
    estimate_version: Number(r.estimate_version),
    result: (r.result as HandoverLine['result']) ?? null,
    note: (r.note as string | null) ?? null,
    checked_at: (r.checked_at as string | null) ?? null,
    changed_in_version: changed.get(String(r.line_key)) ?? null,
  }));

  const issues: HandoverIssue[] = (
    await run(
      `SELECT id, kind, title, status, severity, ${iso('accepted_at')} AS accepted_at
         FROM project_issues WHERE project_id = $1::uuid ORDER BY created_at, id`,
      [projectId],
    )
  ).map((r) => ({
    id: String(r.id),
    kind: r.kind as HandoverIssue['kind'],
    title: String(r.title),
    status: r.status as HandoverIssue['status'],
    severity: r.severity as HandoverIssue['severity'],
    accepted_at: (r.accepted_at as string | null) ?? null,
  }));

  const milestones: HandoverMilestone[] = (
    await run(
      `SELECT m.id, m.title, m.status, to_char(m.planned_date, 'YYYY-MM-DD') AS planned_date,
              to_char(m.due_date, 'YYYY-MM-DD') AS due_date, ${iso('m.confirmed_at')} AS confirmed_at,
              coalesce((SELECT json_agg(json_build_object(
                          'from_date', to_char(c.from_date, 'YYYY-MM-DD'),
                          'to_date', to_char(c.to_date, 'YYYY-MM-DD'),
                          'created_at', ${iso('c.created_at')}) ORDER BY c.created_at, c.id)
                          FROM project_milestone_date_changes c WHERE c.milestone_id = m.id), '[]'::json)
                AS date_changes
         FROM project_milestones m WHERE m.project_id = $1::uuid ORDER BY m.seq, m.id`,
      [projectId],
    )
  ).map((r) => {
    const changes = r.date_changes as HandoverMilestone['date_changes'];
    return {
      id: String(r.id),
      title: String(r.title),
      status: r.status as HandoverMilestone['status'],
      planned_date: String(r.planned_date),
      due_date: String(r.due_date),
      moves: changes.length,
      date_changes: changes,
      confirmed_at: (r.confirmed_at as string | null) ?? null,
    };
  });

  // Estimate decisions name the job; milestone confirmations name the milestone (W0.04, W4.04).
  const approvals: HandoverApproval[] = (
    await run(
      `SELECT a.id, a.subject_kind, a.subject_version, m.title AS milestone_title, a.decision,
              a.approver_role, a.approver_name_snapshot, ${iso('a.decided_at')} AS decided_at
         FROM approvals a
         LEFT JOIN project_milestones m ON a.subject_kind = 'milestone' AND m.id = a.subject_id
        WHERE (a.subject_kind = 'estimate' AND a.subject_id = $1::uuid)
           OR (a.subject_kind = 'milestone' AND m.project_id = $1::uuid)
        ORDER BY a.decided_at, a.id`,
      [projectId],
    )
  ).map((r) => ({
    id: String(r.id),
    subject: r.subject_kind as HandoverApproval['subject'],
    version: Number(r.subject_version),
    milestone_title: (r.milestone_title as string | null) ?? null,
    decision: r.decision as HandoverApproval['decision'],
    approver_role: r.approver_role as HandoverApproval['approver_role'],
    approver_name: String(r.approver_name_snapshot),
    decided_at: String(r.decided_at),
  }));

  // Only documents sent in the conversation: a draft is its author's alone.
  const documents: HandoverDocument[] = (
    await run(
      `SELECT d.id, d.tool::text AS kind, d.title, d.version, ${iso('d.sent_at')} AS sent_at
         FROM pro_documents d
        WHERE d.conversation_id = $1::uuid AND d.sent_message_id IS NOT NULL AND d.sent_at IS NOT NULL
          AND d.deleted_at IS NULL
        ORDER BY d.sent_at, d.id
        LIMIT 500`,
      [p.conversation_id],
    )
  ).map((r) => ({
    id: String(r.id),
    kind: r.kind as HandoverDocument['kind'],
    title: String(r.title),
    version: Number(r.version),
    sent_at: String(r.sent_at),
  }));

  const status = p.status as ProjectStatus;
  const outstanding = handoverOutstanding({ lines, issues, milestones });
  const proName = String(p.pro_name);
  return {
    project_id: String(p.id),
    conversation_id: String(p.conversation_id),
    homeowner_user_id: String(p.homeowner_user_id),
    pro_user_id: String(p.pro_user_id),
    status,
    title: String(p.title),
    professional_name: proName,
    homeowner_name: String(p.ho_name),
    requested_at: (p.requested_at as string | null) ?? null,
    accepted_at: (p.accepted_at as string | null) ?? null,
    closed_at: (p.closed_at as string | null) ?? null,
    handover_note: (p.handover_note as string | null) ?? null,
    accepted_estimate_version:
      p.accepted_estimate_version === null ? null : Number(p.accepted_estimate_version),
    rooms: handoverRooms(lines),
    line_count: lines.length,
    checked_count: lines.filter((l) => l.result !== null).length,
    outstanding,
    outstanding_count: outstanding.length,
    ready: (status === 'handover' || status === 'closed') && outstanding.length === 0,
    approvals,
    documents,
    issues,
    milestones,
    no_money_line: handoverNoMoneyLine(proName),
  };
}
