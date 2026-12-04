import {
  FORMER_PROFESSIONAL_NAME,
  type Estimate,
  type EstimateLine,
  type EstimateMilestone,
  type EstimateSummary,
  type LineSource,
  type LineSpec,
  type Project,
  type ProjectNeed,
  type ProjectSide,
  type ProjectSummary,
} from '@tatva/contracts';
import { blockedBetweenSql } from '@tatva/db';
import { sql, type SQL } from 'drizzle-orm';
import type { Runner } from '../conversations/conversation-views';
import { isoSql } from '../discovery/cards';

/**
 * Reads for the project record (PR1.2). Every read is scoped in SQL to the two people of the project:
 * the homeowner and the professional's user. postgres.js returns `numeric` and `bigint` as strings, so
 * every figure is parsed with `Number` before it reaches contracts.
 */

const iso = (column: string) => sql.raw(isoSql(column));
const isoOrNull = (v: string | null) => v ?? null;

export const FORMER_MEMBER = 'Former member';

/** One project as the views need it. Instants are ISO strings. */
export interface ProjectRow {
  id: string;
  conversation_id: string;
  conversation_status: string;
  homeowner_user_id: string;
  professional_id: string;
  pro_user_id: string;
  professional_name: string | null;
  title: string;
  status: Project['status'];
  design_project_id: string | null;
  design_version: number | null;
  board_id: string | null;
  accepted_estimate_version: number | null;
  accepted_at: string | null;
  closed_at: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  cancel_code: Project['cancel_code'];
  created_at: string;
  updated_at: string;
  ho_name: string | null;
  ho_status: string;
  pro_display_name: string;
  pro_business_name: string | null;
  pro_deleted: boolean;
  pro_user_status: string;
  blocked: boolean;
}

export const PROJECT_COLUMNS = sql`
  p.id, p.conversation_id, c.status::text AS conversation_status, p.homeowner_user_id, p.professional_id,
  pr.user_id AS pro_user_id, p.professional_name, p.title, p.status::text AS status, p.design_project_id,
  p.design_version, p.board_id, p.accepted_estimate_version,
  ${iso('p.accepted_at')} AS accepted_at, ${iso('p.closed_at')} AS closed_at,
  ${iso('p.cancelled_at')} AS cancelled_at, p.cancel_reason, p.cancel_code,
  ${iso('p.created_at')} AS created_at, ${iso('p.updated_at')} AS updated_at,
  hu.name AS ho_name, hu.status::text AS ho_status, pr.display_name AS pro_display_name,
  pr.business_name AS pro_business_name, (pr.deleted_at IS NOT NULL) AS pro_deleted,
  pu.status::text AS pro_user_status,
  ${sql.raw(blockedBetweenSql('p.homeowner_user_id', 'pr.user_id'))} AS blocked`;

export const PROJECT_JOINS = sql`
  FROM projects p
  JOIN conversations c ON c.id = p.conversation_id
  JOIN professionals pr ON pr.id = p.professional_id
  JOIN users pu ON pu.id = pr.user_id
  JOIN users hu ON hu.id = p.homeowner_user_id`;

/** The project if `me` is its homeowner or its professional's user, else null (strangers read 404). */
export async function loadProject(
  runner: Runner,
  id: string,
  me: string,
  lock = false,
): Promise<ProjectRow | null> {
  const rows = await runner.execute(sql`
    SELECT ${PROJECT_COLUMNS} ${PROJECT_JOINS}
     WHERE p.id = ${id} AND (p.homeowner_user_id = ${me} OR pr.user_id = ${me})
     ${lock ? sql`FOR UPDATE OF p` : sql``}`);
  return (rows[0] as unknown as ProjectRow | undefined) ?? null;
}

export const sideOfProject = (row: ProjectRow, me: string): ProjectSide =>
  row.homeowner_user_id === me ? 'homeowner' : 'professional';

export const isOpen = (status: Project['status']) => status === 'proposed' || status === 'active';

/**
 * W4.03: the job states each kind of write accepts, in place of one "open" test for every write.
 * `record` is the estimate, milestone, evidence, snag and cancel writes (D-S2-4201: refused in
 * handover); a closed job is in none but `export`, so every write on it answers 409 PROJECT_STATE.
 */
export const WRITE_STATUSES = {
  record: ['proposed', 'active'],
  request_handover: ['active'],
  handover: ['handover'],
  close: ['handover'],
  export: ['handover', 'closed'],
} as const satisfies Record<string, readonly Project['status'][]>;
export type WriteAction = keyof typeof WRITE_STATUSES;

export const writableFor = (action: WriteAction, status: Project['status']) =>
  (WRITE_STATUSES[action] as readonly Project['status'][]).includes(status);

/** The business name a card and the homeowner see: the snapshot, else the live profile name. */
export function proNameOf(row: ProjectRow): string {
  if (row.professional_name) return row.professional_name;
  if (row.pro_deleted || row.pro_user_status === 'deleted') return FORMER_PROFESSIONAL_NAME;
  return (row.pro_business_name ?? row.pro_display_name).slice(0, 120);
}

/** The name taken as the snapshot at the first send (D-PR1-15). */
export const proSnapshotName = (row: ProjectRow) =>
  (row.pro_business_name?.trim() || row.pro_display_name).slice(0, 120);

export function homeownerNameOf(row: ProjectRow): { name: string; former: boolean } {
  if (row.ho_status === 'deleted') return { name: FORMER_MEMBER, former: true };
  return { name: (row.ho_name?.trim() || 'Homeowner').slice(0, 120), former: false };
}

// ---------------------------------------------------------------------------------------------
// Estimates

export interface EstimateRow {
  version: number;
  status: Estimate['status'];
  payment_terms: string;
  change_reason: string | null;
  gst_mode: Estimate['gst_mode'];
  gst_rate_percent: string | number | null;
  subtotal_paise: string | number;
  gst_paise: string | number | null;
  total_paise: string | number;
  line_count: number;
  sent_at: string | null;
  decided_at: string | null;
  created_at: string;
  updated_at: string;
}

interface LineRow {
  line_no: number;
  line_key: string;
  room: string | null;
  kind: EstimateLine['kind'];
  label: string;
  quantity: string | number;
  unit: EstimateLine['unit'];
  rate_paise: string | number;
  amount_paise: string | number;
  spec: LineSpec | null;
  source: LineSource | null;
}

const ESTIMATE_COLUMNS = sql`
  e.version, e.status::text AS status, e.payment_terms, e.change_reason, e.gst_mode, e.gst_rate_percent,
  e.subtotal_paise, e.gst_paise, e.total_paise,
  (SELECT count(*)::int FROM project_estimate_lines l
    WHERE l.project_id = e.project_id AND l.version = e.version) AS line_count,
  ${iso('e.sent_at')} AS sent_at, ${iso('e.decided_at')} AS decided_at,
  ${iso('e.created_at')} AS created_at, ${iso('e.updated_at')} AS updated_at`;

/** Every version, oldest first; the draft is left out for the homeowner. */
export async function loadEstimates(
  runner: Runner,
  projectId: string,
  side: ProjectSide,
): Promise<EstimateRow[]> {
  const rows = await runner.execute(sql`
    SELECT ${ESTIMATE_COLUMNS} FROM project_estimates e
     WHERE e.project_id = ${projectId} ${side === 'homeowner' ? sql`AND e.status <> 'draft'` : sql``}
     ORDER BY e.version`);
  return rows as unknown as EstimateRow[];
}

export async function loadEstimate(
  runner: Runner,
  projectId: string,
  version: number,
): Promise<EstimateRow | null> {
  const rows = await runner.execute(sql`
    SELECT ${ESTIMATE_COLUMNS} FROM project_estimates e
     WHERE e.project_id = ${projectId} AND e.version = ${version}`);
  return (rows[0] as unknown as EstimateRow | undefined) ?? null;
}

/** A spec or source as stored, without keys that hold nothing. */
function clean<T extends object>(value: T | null): T | null {
  if (value === null || typeof value !== 'object') return null;
  const out = Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined));
  return out as T;
}

export async function loadLines(
  runner: Runner,
  projectId: string,
  version: number,
): Promise<EstimateLine[]> {
  const rows = (await runner.execute(sql`
    SELECT line_no, line_key, room, kind::text AS kind, label, quantity, unit, rate_paise, amount_paise,
           spec, source
      FROM project_estimate_lines WHERE project_id = ${projectId} AND version = ${version}
     ORDER BY line_no`)) as unknown as LineRow[];
  return rows.map((r) => ({
    line_no: r.line_no,
    line_key: r.line_key,
    room: r.room,
    kind: r.kind,
    label: r.label,
    quantity: Number(r.quantity),
    unit: r.unit,
    rate_paise: Number(r.rate_paise),
    amount_paise: Number(r.amount_paise),
    spec: clean(r.spec),
    source: clean(r.source),
  }));
}

export function toSummary(e: EstimateRow): EstimateSummary {
  return {
    version: e.version,
    status: e.status,
    total_paise: Number(e.total_paise),
    line_count: Number(e.line_count),
    sent_at: isoOrNull(e.sent_at),
    decided_at: isoOrNull(e.decided_at),
  };
}

/** W4.04: the milestones proposed with one estimate version, in order. */
export async function loadEstimateMilestones(
  runner: Runner,
  projectId: string,
  version: number,
): Promise<EstimateMilestone[]> {
  const rows = (await runner.execute(sql`
    SELECT seq, milestone_key, title, to_char(planned_date, 'YYYY-MM-DD') AS planned_date,
           agreed_condition, agreed_amount_paise
      FROM project_estimate_milestones WHERE project_id = ${projectId} AND version = ${version}
     ORDER BY seq`)) as unknown as (Omit<EstimateMilestone, 'agreed_amount_paise'> & {
    agreed_amount_paise: string | number | null;
  })[];
  return rows.map((r) => ({
    ...r,
    agreed_amount_paise: r.agreed_amount_paise === null ? null : Number(r.agreed_amount_paise),
  }));
}

export function toEstimate(
  e: EstimateRow,
  lines: EstimateLine[],
  milestones: EstimateMilestone[],
): Estimate {
  return {
    version: e.version,
    status: e.status,
    payment_terms: e.payment_terms,
    change_reason: e.change_reason,
    gst_mode: e.gst_mode,
    gst_rate_percent: e.gst_rate_percent === null ? null : Number(e.gst_rate_percent),
    subtotal_paise: Number(e.subtotal_paise),
    gst_paise: e.gst_paise === null ? null : Number(e.gst_paise),
    total_paise: Number(e.total_paise),
    lines,
    milestones,
    sent_at: isoOrNull(e.sent_at),
    decided_at: isoOrNull(e.decided_at),
    created_at: e.created_at,
    updated_at: e.updated_at,
  };
}

// ---------------------------------------------------------------------------------------------
// What waits on the viewer (PR-01 "Needs you" and the Home rows)

/**
 * `send_estimate` for the professional while the project is proposed and nothing waits on the homeowner
 * (a new project, or after the homeowner asked for changes). `review_estimate` for the homeowner while a
 * version is sent and nothing was agreed yet; `review_change` when a version is sent after an agreed one.
 * Nothing while the project is frozen by a block, closed or cancelled (D-PR1-31).
 */
export function needsOf(
  status: Project['status'],
  side: ProjectSide,
  hasSent: boolean,
  hasAccepted: boolean,
  frozen: boolean,
): ProjectNeed[] {
  if (frozen || !isOpen(status)) return [];
  if (side === 'homeowner') {
    if (!hasSent) return [];
    return [hasAccepted ? 'review_change' : 'review_estimate'];
  }
  return status === 'proposed' && !hasSent ? ['send_estimate'] : [];
}

export function toProject(row: ProjectRow, me: string, estimates: EstimateRow[]): Project {
  const side = sideOfProject(row, me);
  const visible = side === 'homeowner' ? estimates.filter((e) => e.status !== 'draft') : estimates;
  const current = visible.at(-1) ?? null;
  const ho = homeownerNameOf(row);
  const hasSent = estimates.some((e) => e.status === 'sent');
  return {
    id: row.id,
    conversation_id: row.conversation_id,
    title: row.title,
    status: row.status,
    my_side: side,
    professional_name: row.professional_name,
    homeowner: { display_name: ho.name, is_former_member: ho.former },
    design:
      row.design_project_id && row.design_version !== null
        ? { design_project_id: row.design_project_id, version: row.design_version }
        : null,
    board_id: row.board_id,
    accepted_estimate_version: row.accepted_estimate_version,
    accepted_at: row.accepted_at,
    closed_at: row.closed_at,
    cancelled_at: row.cancelled_at,
    cancel_code: row.cancel_code,
    cancel_reason: row.cancel_reason,
    current_estimate: current ? toSummary(current) : null,
    needs_me: needsOf(
      row.status,
      side,
      hasSent,
      row.accepted_estimate_version !== null,
      row.blocked,
    ),
    frozen: row.blocked,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

/** The list columns: the project plus the viewer's newest visible version and whether one is sent. */
export function summaryColumns(side: ProjectSide): SQL {
  const visible = side === 'homeowner' ? sql`AND ce.status <> 'draft'` : sql``;
  return sql`
    ${PROJECT_COLUMNS},
    to_char(p.updated_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') AS sort_at,
    (SELECT json_build_object('version', ce.version, 'total_paise', ce.total_paise)
       FROM project_estimates ce WHERE ce.project_id = p.id ${visible}
      ORDER BY ce.version DESC LIMIT 1) AS current,
    EXISTS (SELECT 1 FROM project_estimates se WHERE se.project_id = p.id AND se.status = 'sent') AS has_sent`;
}

export interface SummaryRow extends ProjectRow {
  sort_at: string;
  current: { version: number; total_paise: string | number } | null;
  has_sent: boolean;
}

export function toProjectSummary(row: SummaryRow, me: string): ProjectSummary {
  const side = sideOfProject(row, me);
  return {
    id: row.id,
    conversation_id: row.conversation_id,
    title: row.title,
    status: row.status,
    my_side: side,
    counterpart_name: side === 'homeowner' ? proNameOf(row) : homeownerNameOf(row).name,
    current_version: row.current ? Number(row.current.version) : null,
    current_total_paise: row.current ? Number(row.current.total_paise) : null,
    needs_me: needsOf(
      row.status,
      side,
      row.has_sent,
      row.accepted_estimate_version !== null,
      row.blocked,
    ),
    updated_at: row.updated_at,
  };
}
