import { createHash } from 'node:crypto';
import {
  APPROVAL_FORMER_MEMBER,
  canonicalJson,
  ESTIMATE_APPROVAL_WORDING_VERSION,
  estimateSnapshot,
  executionSnapshot,
  planQuoteSnapshot,
  REDESIGN_APPROVAL_WORDING_VERSION,
  redesignSnapshot,
} from '@tatva/core';
import type { Sql } from 'postgres';

/**
 * Scenario 2 W0.04 one-off maintenance backfill: an `approvals` row (marked `backfilled`) for each
 * decision made before the record existed, built from the frozen source rows with the same
 * snapshot builders the API uses, so the hashes match a live approval of the same subject:
 * - each accepted estimate (role homeowner, scope commercial);
 * - each accepted plan quote, with the wording version and wording of its acceptance row;
 * - each plan's latest completed execution approval, one row for the owner (homeowner) and one for
 *   the reviewer (professional) when the reviewer's account still exists (one chain per party, so
 *   an older completed version is not written);
 * - each room design's current approved redesign version.
 *
 * Idempotent: a subject whose chain (subject, scope and role) already has any row is skipped, so a
 * live decision made after W0.04 is never duplicated. Mode is `ops.approvals_backfill.mode` (seed
 * 097): `off`, `dry_run` (the stored value: counts only, writes nothing) or `live`.
 */
export const APPROVALS_BACKFILL_JOB = 'approvals-backfill';

export type ApprovalsBackfillMode = 'off' | 'dry_run' | 'live';
export interface ApprovalsBackfillResult {
  mode: ApprovalsBackfillMode;
  estimates: number;
  quotes: number;
  executions: number;
  redesigns: number;
}

const hashOf = (v: unknown) => createHash('sha256').update(canonicalJson(v)).digest('hex');

async function storedMode(sql: Sql): Promise<ApprovalsBackfillMode> {
  const [r] = await sql<{ mode: string | null }[]>`
    SELECT value ->> 'mode' AS mode FROM settings WHERE key = 'ops.approvals_backfill'`;
  return r?.mode === 'live' || r?.mode === 'dry_run' ? r.mode : 'off';
}

interface Candidate {
  home_project_id: string | null;
  subject_kind: 'estimate' | 'plan_quote' | 'execution' | 'redesign';
  subject_id: string;
  subject_version: number;
  subject_ref_id: string | null;
  scope: 'commercial' | 'design' | 'execution';
  approver_user_id: string;
  approver_role: 'homeowner' | 'professional';
  approver_name: string | null;
  approver_deleted: boolean;
  wording_version: string;
  wording: string;
  snapshot: unknown;
  pins: Record<string, unknown>;
  decided_at: string | Date;
}

export async function runApprovalsBackfill(
  sql: Sql,
  opts: { mode?: ApprovalsBackfillMode } = {},
): Promise<ApprovalsBackfillResult> {
  const mode = opts.mode ?? (await storedMode(sql));
  const out: ApprovalsBackfillResult = {
    mode,
    estimates: 0,
    quotes: 0,
    executions: 0,
    redesigns: 0,
  };
  if (mode === 'off') return out;
  const candidates: Candidate[] = [];

  const estimates = await sql<
    {
      job_id: string;
      version: number;
      total_paise: string;
      design_project_id: string | null;
      design_version: number | null;
      board_id: string | null;
      home_project_id: string | null;
      by: string;
      name: string | null;
      deleted: boolean;
      at: Date;
    }[]
  >`
    SELECT e.project_id AS job_id, e.version, e.total_paise::text, p.design_project_id, p.design_version,
           p.board_id, p.home_project_id, e.decided_by_user_id AS by, u.name,
           (u.status = 'deleted') AS deleted, e.decided_at AS at
      FROM project_estimates e
      JOIN projects p ON p.id = e.project_id
      JOIN users u ON u.id = e.decided_by_user_id
     WHERE e.status = 'accepted' AND e.decided_by_user_id IS NOT NULL AND e.decided_at IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM approvals x WHERE x.subject_kind = 'estimate' AND x.scope = 'commercial'
                         AND x.approver_role = 'homeowner' AND x.subject_id = e.project_id)`;
  for (const e of estimates) {
    out.estimates += 1;
    const design =
      e.design_project_id && e.design_version !== null
        ? { design_project_id: e.design_project_id, version: Number(e.design_version) }
        : null;
    candidates.push({
      home_project_id: e.home_project_id,
      subject_kind: 'estimate',
      subject_id: e.job_id,
      subject_version: Number(e.version),
      subject_ref_id: null,
      scope: 'commercial',
      approver_user_id: e.by,
      approver_role: 'homeowner',
      approver_name: e.name,
      approver_deleted: e.deleted,
      wording_version: ESTIMATE_APPROVAL_WORDING_VERSION,
      wording: '',
      snapshot: estimateSnapshot({
        job_id: e.job_id,
        version: e.version,
        total_paise: e.total_paise,
        design_project_id: e.design_project_id,
        design_version: e.design_version,
        board_id: e.board_id,
      }),
      pins: { design, plan: null },
      decided_at: e.at,
    });
  }

  const quotes = await sql<
    {
      quote_id: string;
      plan_id: string;
      plan_version: number;
      snapshot_hash: string;
      home_project_id: string | null;
      by: string;
      name: string | null;
      deleted: boolean;
      wording_version: string;
      wording: string;
      at: Date;
    }[]
  >`
    SELECT q.id AS quote_id, q.plan_id, q.plan_version, q.snapshot_hash, hp.project_id AS home_project_id,
           a.by_user_id AS by, u.name, (u.status = 'deleted') AS deleted, a.wording_version, a.wording,
           a.at
      FROM plan_quotes q
      JOIN home_plans hp ON hp.id = q.plan_id
      JOIN LATERAL (SELECT * FROM plan_quote_acceptances x
                     WHERE x.quote_id = q.id AND x.action = 'accepted' ORDER BY x.at DESC LIMIT 1) a ON true
      JOIN users u ON u.id = a.by_user_id
     WHERE q.status = 'accepted'
       AND NOT EXISTS (SELECT 1 FROM approvals x WHERE x.subject_kind = 'plan_quote' AND x.scope = 'commercial'
                         AND x.approver_role = 'homeowner' AND x.subject_id = q.id)`;
  for (const q of quotes) {
    out.quotes += 1;
    candidates.push({
      home_project_id: q.home_project_id,
      subject_kind: 'plan_quote',
      subject_id: q.quote_id,
      subject_version: Number(q.plan_version),
      subject_ref_id: q.plan_id,
      scope: 'commercial',
      approver_user_id: q.by,
      approver_role: 'homeowner',
      approver_name: q.name,
      approver_deleted: q.deleted,
      wording_version: q.wording_version,
      wording: q.wording,
      snapshot: planQuoteSnapshot({
        quote_id: q.quote_id,
        plan_id: q.plan_id,
        plan_version: q.plan_version,
        snapshot_hash: q.snapshot_hash,
      }),
      pins: { plan: { plan_id: q.plan_id, version: Number(q.plan_version) } },
      decided_at: q.at,
    });
  }

  const executions = await sql<
    {
      plan_id: string;
      version: number;
      review_id: string | null;
      home_project_id: string | null;
      wording_version: string;
      owner: string;
      owner_name: string | null;
      owner_deleted: boolean;
      owner_at: Date;
      reviewer: string | null;
      reviewer_name: string | null;
      reviewer_deleted: boolean | null;
      reviewer_at: Date;
    }[]
  >`
    SELECT DISTINCT ON (ea.plan_id) ea.plan_id, ea.version, ea.reviewer_review_id AS review_id, hp.project_id AS home_project_id,
           ea.wording_version, ea.owner_user_id AS owner, ou.name AS owner_name,
           (ou.status = 'deleted') AS owner_deleted, ea.owner_approved_at AS owner_at,
           ea.reviewer_user_id AS reviewer, ru.name AS reviewer_name,
           (ru.status = 'deleted') AS reviewer_deleted, ea.reviewer_approved_at AS reviewer_at
      FROM execution_approvals ea
      JOIN home_plans hp ON hp.id = ea.plan_id
      JOIN users ou ON ou.id = ea.owner_user_id
      LEFT JOIN users ru ON ru.id = ea.reviewer_user_id
     WHERE ea.completed_at IS NOT NULL AND ea.withdrawn_at IS NULL
     ORDER BY ea.plan_id, ea.version DESC`;
  for (const x of executions) {
    const snapshot = executionSnapshot({
      plan_id: x.plan_id,
      version: x.version,
      review_id: x.review_id,
    });
    const pins = { plan: { plan_id: x.plan_id, version: Number(x.version) } };
    const parties: [string | null, 'homeowner' | 'professional', string | null, boolean, Date][] = [
      [x.owner, 'homeowner', x.owner_name, x.owner_deleted, x.owner_at],
      [x.reviewer, 'professional', x.reviewer_name, x.reviewer_deleted === true, x.reviewer_at],
    ];
    for (const [who, role, name, deleted, at] of parties) {
      if (!who) continue;
      const [seen] = await sql<{ n: number }[]>`
        SELECT count(*)::int AS n FROM approvals
         WHERE subject_kind = 'execution' AND subject_id = ${x.plan_id} AND scope = 'execution'
           AND approver_role = ${role}`;
      if (Number(seen?.n ?? 0) > 0) continue;
      out.executions += 1;
      candidates.push({
        home_project_id: x.home_project_id,
        subject_kind: 'execution',
        subject_id: x.plan_id,
        subject_version: Number(x.version),
        subject_ref_id: x.review_id,
        scope: 'execution',
        approver_user_id: who,
        approver_role: role,
        approver_name: name,
        approver_deleted: deleted,
        wording_version: x.wording_version,
        wording: '',
        snapshot,
        pins,
        decided_at: at,
      });
    }
  }

  const redesigns = await sql<
    {
      design_project_id: string;
      version_id: string;
      number: number;
      file_id: string | null;
      home_project_id: string | null;
      by: string;
      name: string | null;
      deleted: boolean;
      at: Date;
    }[]
  >`
    SELECT dp.id AS design_project_id, v.id AS version_id, v.number, v.file_id, dp.home_project_id,
           dp.approved_by_user_id AS by, u.name, (u.status = 'deleted') AS deleted, dp.approved_at AS at
      FROM design_projects dp
      JOIN redesign_versions v ON v.id = dp.approved_redesign_version_id
      JOIN users u ON u.id = dp.approved_by_user_id
     WHERE dp.approved_at IS NOT NULL AND dp.deleted_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM approvals x WHERE x.subject_kind = 'redesign' AND x.scope = 'design'
                         AND x.approver_role = 'homeowner' AND x.subject_id = dp.id)`;
  for (const r of redesigns) {
    out.redesigns += 1;
    candidates.push({
      home_project_id: r.home_project_id,
      subject_kind: 'redesign',
      subject_id: r.design_project_id,
      subject_version: Number(r.number),
      subject_ref_id: r.version_id,
      scope: 'design',
      approver_user_id: r.by,
      approver_role: 'homeowner',
      approver_name: r.name,
      approver_deleted: r.deleted,
      wording_version: REDESIGN_APPROVAL_WORDING_VERSION,
      wording: '',
      snapshot: redesignSnapshot({
        design_project_id: r.design_project_id,
        version_id: r.version_id,
        number: r.number,
        file_id: r.file_id,
      }),
      pins: {},
      decided_at: r.at,
    });
  }

  if (mode === 'dry_run') return out;
  for (const c of candidates) {
    const name = c.approver_deleted
      ? APPROVAL_FORMER_MEMBER
      : (c.approver_name?.trim() || 'Tatva member').slice(0, 120);
    await sql.begin(async (tx) => {
      const t = tx as unknown as Sql;
      const [row] = await t<{ id: string }[]>`
        INSERT INTO approvals (home_project_id, subject_kind, subject_id, subject_version, subject_ref_id,
                               scope, decision, approver_user_id, approver_role, approver_name_snapshot,
                               wording_version, wording, content_hash, pins, backfilled, decided_at)
        VALUES (${c.home_project_id}, ${c.subject_kind}, ${c.subject_id}, ${c.subject_version},
                ${c.subject_ref_id}, ${c.scope}, 'approved', ${c.approver_user_id}, ${c.approver_role},
                ${name}, ${c.wording_version}, ${c.wording.slice(0, 600)}, ${hashOf(c.snapshot)},
                ${JSON.stringify(c.pins)}::jsonb, true, ${new Date(c.decided_at).toISOString()}::timestamptz)
        ON CONFLICT DO NOTHING
        RETURNING id`;
      if (!row) return;
      await t`
        INSERT INTO audit_log (actor_type, action, entity_type, entity_id, after)
        VALUES ('system', 'approval.backfill', 'approval', ${row.id},
                ${JSON.stringify({ subject_kind: c.subject_kind, subject_id: c.subject_id })}::jsonb)`;
    });
  }
  return out;
}
