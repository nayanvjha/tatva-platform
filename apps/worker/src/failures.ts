import type { Job } from 'bullmq';
import type { Sql } from 'postgres';

/**
 * G-26 (TD-13, TD-14): what every worker's `failed` handler does after a job's LAST attempt. It
 * writes one `job_failures` row (ids only, the error's class and code, never its message, a URL or
 * member text), and reports to Sentry with the queue, job name and error class. Earlier attempts
 * only log. A write that fails (database down) is logged and never throws out of the handler.
 */
export function isFinalAttempt(job: Pick<Job, 'attemptsMade' | 'opts'> | undefined): boolean {
  if (!job) return true;
  return job.attemptsMade >= (job.opts.attempts ?? 1);
}

/** Ids only from job data: string values whose key is or ends in `id` (as the queues page shows). */
export function objectRef(data: unknown): Record<string, string> {
  const out: Record<string, string> = {};
  if (!data || typeof data !== 'object') return out;
  for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
    if (/(^id$|_id$|Id$)/.test(k) && typeof v === 'string' && /^[\w-]{1,64}$/.test(v))
      out[k.slice(0, 40)] = v;
  }
  return out;
}

export function errorClassOf(err: unknown): { cls: string; code: string | null } {
  const e = err as { name?: unknown; code?: unknown } | null;
  const cls = typeof e?.name === 'string' && /^[A-Za-z]\w{0,79}$/.test(e.name) ? e.name : 'Error';
  const code = typeof e?.code === 'string' && /^[A-Z0-9_]{1,60}$/.test(e.code) ? e.code : null;
  return { cls, code };
}

export interface FailureDeps {
  sql: Sql;
  log: { error: (o: object, m: string) => void; warn: (o: object, m: string) => void };
  capture?: (err: unknown, ctx: { queue: string; job: string; error_class: string }) => void;
}

export async function onFinalFailure(
  d: FailureDeps,
  queue: string,
  job: Pick<Job, 'id' | 'name' | 'data' | 'attemptsMade' | 'opts'> | undefined,
  err: unknown,
): Promise<boolean> {
  const { cls, code } = errorClassOf(err);
  if (job && !isFinalAttempt(job)) {
    d.log.warn(
      { queue, job: job.name, attempt: job.attemptsMade, error_class: cls },
      'job attempt failed',
    );
    return false;
  }
  d.log.error({ queue, job: job?.name, error_class: cls, error_code: code }, 'job failed for good');
  d.capture?.(err, { queue, job: job?.name ?? 'unknown', error_class: cls });
  if (!job?.id) return true;
  try {
    await d.sql`
      INSERT INTO job_failures (queue, job_name, job_id, attempts, error_class, error_code, object_ref)
      VALUES (${queue}, ${job.name.slice(0, 80)}, ${String(job.id).slice(0, 200)}, ${job.attemptsMade},
              ${cls}, ${code}, ${JSON.stringify(objectRef(job.data))}::jsonb)
      ON CONFLICT (queue, job_id) WHERE status = 'open' DO NOTHING`;
  } catch {
    d.log.warn({ queue, job: job.name }, 'job failure not recorded');
  }
  return true;
}
