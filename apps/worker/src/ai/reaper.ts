import type { Sql } from 'postgres';
import { aiSettings, usagePeriodStart } from './settings';

/** J-42 stuck-run reaper (ARD 03A, D-ARD-05): every 5 minutes on the maintenance queue. */
export const AI_REAPER_JOB = 'j42-ai-reaper';
export const AI_REAPER_PATTERN = '*/5 * * * *';

/** The parts of a BullMQ job the reaper reads (a real `Job` fits). */
export interface ReaperJob {
  getState(): Promise<string>;
  remove(): Promise<void>;
}

/** The parts of the `ai` queue the reaper reads (a real `Queue` fits). */
export interface ReaperQueue {
  getJob(jobId: string): Promise<ReaperJob | undefined | null>;
}

export interface ReaperOptions {
  /** True while the active job's lock is held (its worker is alive). Without it, active is fresh. */
  lockFresh?: (jobId: string) => Promise<boolean>;
  log?: { info: (o: object, m: string) => void };
}

export interface ReaperResult {
  checked: number;
  reaped: number;
  usageReturned: number;
  skipped: number;
}

interface StaleRun {
  id: string;
  user_id: string;
  capability: string;
  status: string;
  updated_at: Date;
}

const WAITING_STATES = new Set(['waiting', 'delayed', 'prioritized', 'waiting-children']);

/**
 * J-42 (ARD 03A, D-ARD-05). Runs in `queued`, `running` or `partial` whose `updated_at` is older
 * than `ai.reaper.stale_minutes` are checked against their BullMQ job `j30-{runId}`:
 * - active with a fresh lock: still working, skipped;
 * - waiting or delayed: a queued run is left alone until it is three stale windows old (the queue
 *   may simply be busy);
 * - anything else (no job, failed, completed, active with a lost lock, or a very old wait): the run
 *   ends `failed` with `STALE_RUN` and `finished_at`, any leftover job is removed, and the use is
 *   returned once (the run started, so J-30 counted it; `output.usage_returned` guards a second
 *   pass). A `partial` run keeps its stored outputs.
 * One log line per reaped run, ids and codes only.
 */
export async function runAiReaper(
  sql: Sql,
  queue: ReaperQueue,
  options: ReaperOptions = {},
): Promise<ReaperResult> {
  const reaper = await aiSettings.reaper(sql);
  const { stale_minutes } = reaper;
  // G-11 (TD-17): a window per capability (its timeout plus a margin); the query takes the shortest.
  const windowFor = (cap: string) =>
    (reaper.per_capability as Record<string, number> | undefined)?.[cap] ?? stale_minutes;
  const shortest = Math.min(
    stale_minutes,
    ...Object.values((reaper.per_capability ?? {}) as Record<string, number>),
  );
  const limits = await aiSettings.limits(sql);
  const stale = await sql<StaleRun[]>`
    SELECT id, user_id, capability::text AS capability, status::text AS status, updated_at
      FROM ai_runs
     WHERE status IN ('queued', 'running', 'partial')
       AND updated_at < now() - make_interval(mins => ${shortest})
     ORDER BY updated_at
     LIMIT 200`;
  const result: ReaperResult = { checked: stale.length, reaped: 0, usageReturned: 0, skipped: 0 };
  for (const run of stale) {
    const window = windowFor(run.capability);
    if (new Date(run.updated_at).getTime() > Date.now() - window * 60_000) continue;
    const veryOld = Date.now() - 3 * window * 60_000;
    const jobId = `j30-${run.id}`;
    const job = await queue.getJob(jobId);
    const state = job ? await job.getState() : 'missing';
    if (state === 'active' && (options.lockFresh ? await options.lockFresh(jobId) : true)) {
      result.skipped += 1;
      continue;
    }
    if (
      WAITING_STATES.has(state) &&
      run.status === 'queued' &&
      new Date(run.updated_at).getTime() > veryOld
    ) {
      result.skipped += 1;
      continue;
    }
    const outcome = await sql.begin(async (tx) => {
      const [ended] = await tx<{ started_at: Date | null; returned: string | null }[]>`
        UPDATE ai_runs SET status = 'failed', error_code = 'STALE_RUN', finished_at = now(),
               reserved_paise = 0,
               progress = ${JSON.stringify({ stage: 'storing' })}::jsonb
         WHERE id = ${run.id} AND status IN ('queued', 'running', 'partial')
        RETURNING started_at, output->>'usage_returned' AS returned`;
      if (!ended) return null;
      let returned = false;
      if (ended.started_at && ended.returned === null) {
        const periodDays = limits?.[run.capability as keyof typeof limits]?.period_days ?? 30;
        await tx`
          UPDATE ai_usage SET count = greatest(count - 1, 0)
           WHERE user_id = ${run.user_id} AND capability = ${run.capability}::ai_capability
             AND period_start = ${usagePeriodStart(new Date(ended.started_at), periodDays)}::date`;
        await tx`
          UPDATE ai_runs SET output = coalesce(output, '{}'::jsonb) || '{"usage_returned": true}'::jsonb
           WHERE id = ${run.id}`;
        returned = true;
      }
      return { returned };
    });
    if (!outcome) continue;
    if (job && state !== 'active') await job.remove().catch(() => undefined);
    result.reaped += 1;
    if (outcome.returned) result.usageReturned += 1;
    options.log?.info(
      {
        run_id: run.id,
        capability: run.capability,
        previous_status: run.status,
        job_state: state,
        error_code: 'STALE_RUN',
        usage_returned: outcome.returned,
      },
      'ai run reaped',
    );
  }
  return result;
}
