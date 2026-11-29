import type { Sql } from 'postgres';

/**
 * W0.03 project job backfill (next to J-55, on the maintenance queue). Links each professional job
 * (`projects`) that has no home project to the homeowner's project, but only where the link is
 * unambiguous: exactly one live home project of that homeowner holds something shared in the job's
 * conversation (the rule is the view `project_job_home_candidates`, migration 0091, which the console
 * reads too). Two or more candidates: the job is listed as ambiguous for staff. None: listed as
 * unlinked. It never guesses, never moves a link that is set (it only fills `home_project_id IS
 * NULL`), and is idempotent. Each link writes one audit row.
 *
 * Mode is `ops.project_job_backfill.mode` (seed 096): `off` does nothing, `dry_run` (the stored
 * value) writes nothing and returns the report, `live` links. A job whose homeowner was erased is
 * reported as erased, never linked.
 */
export const PROJECT_JOB_BACKFILL_JOB = 'project-job-backfill';
const BATCH = 500;

export type JobBackfillMode = 'off' | 'dry_run' | 'live';

export interface JobBackfillReport {
  mode: JobBackfillMode;
  linked: { job_id: string; home_project_id: string }[];
  ambiguous: { job_id: string; candidates: string[] }[];
  unlinked: string[];
  erased: number;
}

async function storedMode(sql: Sql): Promise<JobBackfillMode> {
  const [r] = await sql<{ mode: string | null }[]>`
    SELECT value ->> 'mode' AS mode FROM settings WHERE key = 'ops.project_job_backfill'`;
  return r?.mode === 'live' || r?.mode === 'dry_run' ? r.mode : 'off';
}

export async function runProjectJobBackfill(
  sql: Sql,
  opts: { mode?: JobBackfillMode } = {},
): Promise<JobBackfillReport> {
  const mode = opts.mode ?? (await storedMode(sql));
  const out: JobBackfillReport = { mode, linked: [], ambiguous: [], unlinked: [], erased: 0 };
  if (mode === 'off') return out;

  const [erased] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM projects j JOIN users u ON u.id = j.homeowner_user_id
     WHERE j.home_project_id IS NULL AND u.deleted_at IS NOT NULL`;
  out.erased = Number(erased?.n ?? 0);

  const rows = await sql<{ job_id: string; candidates: string[] }[]>`
    SELECT j.id AS job_id,
           coalesce(array_agg(c.home_project_id ORDER BY c.home_project_id)
                      FILTER (WHERE c.home_project_id IS NOT NULL), '{}') AS candidates
      FROM projects j
      JOIN users u ON u.id = j.homeowner_user_id AND u.deleted_at IS NULL
      LEFT JOIN project_job_home_candidates c ON c.job_id = j.id
     WHERE j.home_project_id IS NULL
     GROUP BY j.id
     ORDER BY j.id
     LIMIT ${BATCH}`;
  for (const r of rows) {
    if (r.candidates.length === 0) out.unlinked.push(r.job_id);
    else if (r.candidates.length > 1)
      out.ambiguous.push({ job_id: r.job_id, candidates: r.candidates });
    else out.linked.push({ job_id: r.job_id, home_project_id: r.candidates[0]! });
  }
  if (mode === 'dry_run') return out;

  const done: JobBackfillReport['linked'] = [];
  for (const l of out.linked) {
    await sql.begin(async (tx) => {
      const t = tx as unknown as Sql;
      const changed = await t`
        UPDATE projects SET home_project_id = ${l.home_project_id}
         WHERE id = ${l.job_id} AND home_project_id IS NULL
           AND EXISTS (SELECT 1 FROM home_projects hp
                        WHERE hp.id = ${l.home_project_id} AND hp.deleted_at IS NULL
                          AND hp.owner_user_id = projects.homeowner_user_id)`;
      if (changed.count === 0) return;
      await t`
        INSERT INTO audit_log (actor_type, action, entity_type, entity_id, after)
        VALUES ('system', 'project.home_project_link', 'project', ${l.job_id},
                ${JSON.stringify({ home_project_id: l.home_project_id, linked_by: 'backfill' })}::jsonb)`;
      done.push(l);
    });
  }
  out.linked = done;
  return out;
}
