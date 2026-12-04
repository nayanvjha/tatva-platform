import { randomUUID } from 'node:crypto';
import { milestoneIssues, type EstimateMilestoneInput } from '@tatva/contracts';
import { screenText } from '@tatva/core';
import { sql } from 'drizzle-orm';
import type { Tx } from '../../common/database/transaction';
import { ApiError } from '../../common/errors/api-error';
import type { Runner } from '../conversations/conversation-views';
import { loadEstimateMilestones } from './project-record.views';

/**
 * Scenario 2 W4.04 agreed milestones, the estimate side: the milestones a professional proposes in a
 * draft, frozen with their version once sent (0116 trigger), and copied into the agreed timeline in
 * the transaction that accepts the version. Called by `ProjectRecordService`; the milestone routes
 * live in `ProjectMilestonesService`.
 */

/** Today in India, `YYYY-MM-DD` (the date a phone in India shows). */
export const TODAY_IST = sql`to_char((now() AT TIME ZONE 'Asia/Kolkata')::date, 'YYYY-MM-DD')`;

export function invalid(issues: { path: string; rule: string }[]): ApiError {
  return new ApiError('VALIDATION_FAILED', { issues });
}

/** BLOCKED_TEXT for a phone number, a link or payment details in a title or a condition. */
export function screenMilestone(m: { title: string; agreed_condition?: string }) {
  for (const t of [m.title, m.agreed_condition]) {
    if (t && screenText(t) !== null) throw new ApiError('BLOCKED_TEXT');
  }
}

/**
 * Replaces the draft's milestones. Rules checked here against the draft's total as just written;
 * `send` checks them again with the send date, since a fill can change the total afterwards.
 */
export async function writeDraftMilestones(
  tx: Tx,
  projectId: string,
  version: number,
  inputs: readonly EstimateMilestoneInput[],
  totalPaise: number,
) {
  for (const m of inputs) screenMilestone(m);
  const issues = milestoneIssues(inputs, totalPaise);
  if (issues.length > 0) throw invalid(issues);
  await tx.execute(sql`
    DELETE FROM project_estimate_milestones WHERE project_id = ${projectId} AND version = ${version}`);
  if (inputs.length === 0) return;
  const records = inputs.map((m, i) => ({
    seq: i + 1,
    milestone_key: m.milestone_key ?? randomUUID(),
    title: m.title,
    planned_date: m.planned_date,
    agreed_condition: m.agreed_condition ?? '',
    agreed_amount_paise: m.agreed_amount_paise ?? null,
  }));
  await tx.execute(sql`
    INSERT INTO project_estimate_milestones (project_id, version, seq, milestone_key, title, planned_date,
                                             agreed_condition, agreed_amount_paise)
    SELECT ${projectId}, ${version}, x.seq, x.milestone_key, x.title, x.planned_date, x.agreed_condition,
           x.agreed_amount_paise
      FROM jsonb_to_recordset(${JSON.stringify(records)}::jsonb) AS x(
             seq int, milestone_key uuid, title text, planned_date date, agreed_condition text,
             agreed_amount_paise bigint)`);
}

/**
 * A new draft starts from the base version's milestones, as it does from its lines, but an agreed
 * milestone carries its current date (a moved date stays moved when the change is accepted).
 */
export async function copyMilestones(tx: Tx, projectId: string, from: number, to: number) {
  await tx.execute(sql`
    INSERT INTO project_estimate_milestones (project_id, version, seq, milestone_key, title, planned_date,
                                             agreed_condition, agreed_amount_paise)
    SELECT e.project_id, ${to}, e.seq, e.milestone_key, e.title, coalesce(m.due_date, e.planned_date),
           e.agreed_condition, e.agreed_amount_paise
      FROM project_estimate_milestones e
      LEFT JOIN project_milestones m
        ON m.project_id = e.project_id AND m.milestone_key = e.milestone_key AND m.status <> 'withdrawn'
     WHERE e.project_id = ${projectId} AND e.version = ${from}`);
}

/** The dates an agreed milestone already has: its current date and its date in the accepted version. */
async function agreedDates(tx: Tx, projectId: string): Promise<Map<string, Set<string>>> {
  const rows = (await tx.execute(sql`
    SELECT m.milestone_key, to_char(m.due_date, 'YYYY-MM-DD') AS due_date,
           to_char(e.planned_date, 'YYYY-MM-DD') AS accepted_date
      FROM project_milestones m
      JOIN projects p ON p.id = m.project_id
      LEFT JOIN project_estimate_milestones e
        ON e.project_id = m.project_id AND e.version = p.accepted_estimate_version
       AND e.milestone_key = m.milestone_key
     WHERE m.project_id = ${projectId} AND m.status <> 'withdrawn'`)) as unknown as {
    milestone_key: string;
    due_date: string;
    accepted_date: string | null;
  }[];
  return new Map(
    rows.map((r) => [
      r.milestone_key,
      new Set([r.due_date, ...(r.accepted_date ? [r.accepted_date] : [])]),
    ]),
  );
}

/** At send: the sum and order rules against the final total, and no date before today (India). */
export async function assertSendable(
  tx: Tx,
  projectId: string,
  version: number,
  totalPaise: number,
) {
  const ms = await loadEstimateMilestones(tx, projectId, version);
  if (ms.length === 0) return;
  const [t] = (await tx.execute(sql`SELECT ${TODAY_IST} AS today`)) as unknown as {
    today: string;
  }[];
  // A change version that leaves an agreed milestone's date as it was (its current date, or the
  // date in the accepted version) does not re-date it, so only a new milestone, or one whose date
  // this version changes, must be today or later (D-S2-4005).
  const kept = await agreedDates(tx, projectId);
  const issues = milestoneIssues(ms, totalPaise);
  const i = ms.findIndex(
    (m) => m.planned_date < t!.today && !kept.get(m.milestone_key)?.has(m.planned_date),
  );
  if (i >= 0) issues.push({ path: `$.milestones[${i}].planned_date`, rule: 'date_before_send' });
  if (issues.length > 0) throw invalid(issues);
}

interface Live {
  id: string;
  milestone_key: string;
  status: string;
  due_date: string;
}

/**
 * The accept transaction (D-S2-4001): the accepted version's milestones become the agreed timeline.
 * First accept: one row each, planned_date = due_date. A later accepted version is matched by
 * milestone_key: a kept milestone takes the new title, condition, amount and order, and when its
 * proposed date differs from its current date the current date moves with a history row whose reason
 * is the version's change reason (planned_date never moves); a new one is added; one the version
 * removed is withdrawn. A confirmed milestone never changes and is never withdrawn.
 */
export async function applyAcceptedMilestones(
  tx: Tx,
  projectId: string,
  version: number,
  actorUserId: string,
  changeReason: string | null,
  previousVersion: number | null,
): Promise<void> {
  const proposed = await loadEstimateMilestones(tx, projectId, version);
  const before = new Map(
    previousVersion === null
      ? []
      : (await loadEstimateMilestones(tx, projectId, previousVersion)).map((m) => [
          m.milestone_key,
          m.planned_date,
        ]),
  );
  const live = (await tx.execute(sql`
    SELECT id, milestone_key, status, to_char(due_date, 'YYYY-MM-DD') AS due_date
      FROM project_milestones WHERE project_id = ${projectId} AND status <> 'withdrawn'
     FOR UPDATE`)) as unknown as Live[];
  if (proposed.length === 0 && live.length === 0) return;
  const byKey = new Map(live.map((m) => [m.milestone_key, m]));
  const keys = new Set(proposed.map((m) => m.milestone_key));
  // Free the order first: live rows move to 1001+ so the new order never collides on the way.
  await tx.execute(sql`
    UPDATE project_milestones SET seq = seq + 1000
     WHERE project_id = ${projectId} AND status NOT IN ('withdrawn', 'confirmed')`);
  for (const m of live) {
    if (keys.has(m.milestone_key) || m.status === 'confirmed') continue;
    await tx.execute(sql`
      UPDATE project_milestones SET status = 'withdrawn', withdrawn_at = now() WHERE id = ${m.id}`);
  }
  // Confirmed rows keep their seq; new and kept rows take the next free places in proposed order.
  const [top] = (await tx.execute(sql`
    SELECT coalesce(max(seq), 0) AS s FROM project_milestones
     WHERE project_id = ${projectId} AND status = 'confirmed'`)) as unknown as { s: number }[];
  let seq = Number(top!.s);
  for (const p of proposed) {
    const was = byKey.get(p.milestone_key);
    if (was?.status === 'confirmed') continue;
    seq += 1;
    if (!was) {
      // A key withdrawn by an earlier version comes back as its old row.
      const [back] = (await tx.execute(sql`
        SELECT id FROM project_milestones
         WHERE project_id = ${projectId} AND milestone_key = ${p.milestone_key}`)) as unknown as {
        id: string;
      }[];
      if (back) {
        await tx.execute(sql`
          UPDATE project_milestones
             SET status = 'planned', withdrawn_at = NULL, started_at = NULL, submitted_at = NULL,
                 seq = ${seq}, title = ${p.title}, agreed_condition = ${p.agreed_condition},
                 agreed_amount_paise = ${p.agreed_amount_paise}, estimate_version = ${version}
           WHERE id = ${back.id}`);
        await moveTo(tx, back.id, p.planned_date, actorUserId, changeReason);
        continue;
      }
      await tx.execute(sql`
        INSERT INTO project_milestones (project_id, milestone_key, seq, title, agreed_condition,
                                        agreed_amount_paise, planned_date, due_date, estimate_version)
        VALUES (${projectId}, ${p.milestone_key}, ${seq}, ${p.title}, ${p.agreed_condition},
                ${p.agreed_amount_paise}, ${p.planned_date}, ${p.planned_date}, ${version})`);
      continue;
    }
    await tx.execute(sql`
      UPDATE project_milestones
         SET seq = ${seq}, title = ${p.title}, agreed_condition = ${p.agreed_condition},
             agreed_amount_paise = ${p.agreed_amount_paise}, estimate_version = ${version}
       WHERE id = ${was.id}`);
    // The date moves only when this version changed it; a version that carries the date it was
    // accepted with keeps any move made since (D-S2-4005).
    if (before.get(p.milestone_key) !== p.planned_date) {
      await moveTo(tx, was.id, p.planned_date, actorUserId, changeReason);
    }
  }
}

/** Moves a milestone's current date when it differs, with its history row. */
async function moveTo(
  tx: Tx,
  milestoneId: string,
  to: string,
  actorUserId: string,
  reason: string | null,
) {
  const [m] = (await tx.execute(sql`
    SELECT to_char(due_date, 'YYYY-MM-DD') AS due_date FROM project_milestones
     WHERE id = ${milestoneId}`)) as unknown as { due_date: string }[];
  if (!m || m.due_date === to) return;
  await tx.execute(sql`
    INSERT INTO project_milestone_date_changes (milestone_id, from_date, to_date, reason, changed_by_user_id)
    VALUES (${milestoneId}, ${m.due_date}, ${to}, ${reason ?? 'Changed in the accepted estimate'},
            ${actorUserId})`);
  await tx.execute(sql`UPDATE project_milestones SET due_date = ${to} WHERE id = ${milestoneId}`);
}

export type MilestoneRunner = Runner;
