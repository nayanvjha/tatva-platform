import { geomArtefactKey, geomEvalJobId } from '@tatva/storage';
import type { Sql } from 'postgres';
import type { ReaperQueue } from '../ai/reaper';
import { readGeomControls, writePreviewEvents, type EndedRow } from './lifecycle';

/**
 * AHS-P02.9: the `geom-reaper` maintenance job, every 5 minutes (as J-42). A running preview is
 * bounded by its own timer in the worker (`ai.timeouts_ms.geom_eval`), so a row still `running`
 * long after that means its worker died or hung (a stalled child that the wall clock did not
 * reach, a lost process). The reaper ends such rows, so the record is true and a new request may
 * build again:
 *
 * - `running` and started more than `reapAfterMs` ago (twice the longer of the job timeout and the
 *   row's wall clock, an estimate): `failed` `TIMED_OUT`.
 * - `queued` with its cancel flag set and older than the same bound: `cancelled` `CANCELLED`.
 * - `queued` for more than 15 minutes (J-42's stale window, an estimate): its queue job was lost;
 *   `failed` `TIMED_OUT`.
 *
 * Every write is the guarded forward move (`status = <expected>`), so a worker that finishes
 * later changes nothing. A reaped artefact's queue job is removed unless a worker holds it, so the
 * next request can queue again. Each Tatva AI run among the reaped rows gets its `preview` event.
 */
export const GEOM_REAPER_PATTERN = '*/5 * * * *';
export const QUEUED_STALE_MINUTES = 15;
const BATCH = 500;

export interface GeomReaperResult {
  timedOut: number;
  cancelled: number;
  lost: number;
  jobsRemoved: number;
}

interface Reaped extends EndedRow {
  spec_hash: string;
  plan_version: number;
  executor_id: string;
  executor_version: string;
  compiler_version: string;
}

export async function runGeomReaper(
  sql: Sql,
  options: { queue?: ReaperQueue; log?: { info: (o: object, m: string) => void } } = {},
): Promise<GeomReaperResult> {
  const { timeoutMs } = await readGeomControls(sql);
  // Per row: twice the longer of the job timeout and the row's own wall clock (in seconds).
  const bound = sql`make_interval(secs => 2 * greatest(${timeoutMs}::int,
    coalesce((limits->>'wall_ms')::int, 0)) / 1000.0)`;
  const cols = sql`id, run_id, spec_hash, plan_version, executor_id, executor_version, compiler_version`;
  const timedOut = await sql<Reaped[]>`
    UPDATE geometry_jobs SET status = 'failed', error_code = 'TIMED_OUT', finished_at = now()
     WHERE id IN (SELECT id FROM geometry_jobs
                   WHERE status = 'running' AND started_at < now() - ${bound} LIMIT ${BATCH})
       AND status = 'running'
    RETURNING ${cols}`;
  const cancelled = await sql<Reaped[]>`
    UPDATE geometry_jobs SET status = 'cancelled', error_code = 'CANCELLED', finished_at = now()
     WHERE id IN (SELECT id FROM geometry_jobs
                   WHERE status = 'queued' AND cancel_requested_at IS NOT NULL
                     AND created_at < now() - ${bound} LIMIT ${BATCH})
       AND status = 'queued'
    RETURNING ${cols}`;
  const lost = await sql<Reaped[]>`
    UPDATE geometry_jobs SET status = 'failed', error_code = 'TIMED_OUT', finished_at = now()
     WHERE id IN (SELECT id FROM geometry_jobs
                   WHERE status = 'queued'
                     AND created_at < now() - make_interval(mins => ${QUEUED_STALE_MINUTES})
                   LIMIT ${BATCH})
       AND status = 'queued'
    RETURNING ${cols}`;

  for (const [rows, status, code] of [
    [timedOut, 'failed', 'TIMED_OUT'],
    [cancelled, 'cancelled', 'CANCELLED'],
    [lost, 'failed', 'TIMED_OUT'],
  ] as const) {
    for (const r of rows) {
      await writePreviewEvents(sql, [r], {
        started_at: new Date(),
        status,
        error_code: code,
        spec_hash: r.spec_hash,
        plan_version: r.plan_version,
        executor_id: r.executor_id,
        executor_version: r.executor_version,
        compiler_version: r.compiler_version,
        cpu_ms: null,
        wall_ms: null,
        peak_rss_kb: null,
        exit_code: null,
      });
    }
  }

  // One queue job per artefact: remove a leftover one unless a worker holds it right now, or a
  // live row of the same artefact (queued, not cancelled) still waits on it.
  let jobsRemoved = 0;
  if (options.queue) {
    const byJob = new Map<string, Reaped>();
    for (const r of [...timedOut, ...cancelled, ...lost])
      byJob.set(geomEvalJobId(geomArtefactKey(r.spec_hash, r.executor_id, r.executor_version)), r);
    for (const [jobId, r] of byJob) {
      const [live] = await sql<{ n: number }[]>`
        SELECT count(*)::int AS n FROM geometry_jobs
         WHERE spec_hash = ${r.spec_hash} AND executor_id = ${r.executor_id}
           AND executor_version = ${r.executor_version} AND compiler_version = ${r.compiler_version}
           AND status = 'queued' AND cancel_requested_at IS NULL`;
      if (live?.n) continue;
      const job = await options.queue.getJob(jobId);
      if (!job || (await job.getState()) === 'active') continue;
      await job.remove();
      jobsRemoved += 1;
    }
  }
  const result = {
    timedOut: timedOut.length,
    cancelled: cancelled.length,
    lost: lost.length,
    jobsRemoved,
  };
  if (result.timedOut + result.cancelled + result.lost > 0)
    options.log?.info({ ...result }, 'geom reaper ended rows');
  return result;
}
