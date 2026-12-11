import {
  AiKillSwitchSetting,
  AiPausedCapabilitiesSetting,
  AiTimeoutsSetting,
  DEFAULT_GEOM_EVAL_TIMEOUT_MS,
  GeometryExecutorEnabledSetting,
  type GeometryErrorCode,
  type GeometryJobStatus,
} from '@tatva/contracts';
import type { Sql } from 'postgres';

/**
 * AHS-P02.9: the `geometry_jobs` lifecycle (AHS research docs 26 section 4 and 27 section 5).
 *
 * Status only moves forward: `queued` to `running`, and either of them to an end (`done`, `failed`
 * or `cancelled`), never back. `queued` may end without running: cancelled at pick-up, refused by
 * a switch, failed when its payload does not match, or finished `done` together with a run of the
 * same artefact that was already under way. Every write names the status it expects
 * (`UPDATE ... WHERE status = <from>`), so a late or repeated write changes nothing.
 */
export const GEOMETRY_TRANSITIONS: Readonly<
  Record<GeometryJobStatus, readonly GeometryJobStatus[]>
> = {
  queued: ['running', 'done', 'failed', 'cancelled'],
  running: ['done', 'failed', 'cancelled'],
  done: [],
  failed: [],
  cancelled: [],
};

export const canMove = (from: GeometryJobStatus, to: GeometryJobStatus): boolean =>
  GEOMETRY_TRANSITIONS[from].includes(to);

export class BackwardsMove extends Error {
  constructor(
    readonly from: GeometryJobStatus,
    readonly to: GeometryJobStatus,
  ) {
    super(`geometry job status cannot move from ${from} to ${to}`);
  }
}

/**
 * Moves the named rows from one status to the next with a guarded UPDATE. A move the table above
 * does not allow throws before touching the database; a row no longer in `from` is left as it is.
 * Ending rows sets `finished_at` and the error code. Returns the rows moved with their run ids.
 */
export async function moveRows(
  sql: Sql,
  ids: readonly string[],
  from: GeometryJobStatus,
  to: GeometryJobStatus,
  errorCode: GeometryErrorCode | null = null,
): Promise<EndedRow[]> {
  if (!canMove(from, to)) throw new BackwardsMove(from, to);
  if (ids.length === 0) return [];
  const ends = to !== 'queued' && to !== 'running';
  return sql<EndedRow[]>`
    UPDATE geometry_jobs
       SET status = ${to},
           started_at = CASE WHEN ${to === 'running'} THEN now() ELSE started_at END,
           error_code = CASE WHEN ${ends} THEN ${errorCode} ELSE error_code END,
           finished_at = CASE WHEN ${ends} THEN now() ELSE finished_at END
     WHERE id = ANY(${ids as string[]}::uuid[]) AND status = ${from}
    RETURNING id, run_id`;
}

export interface EndedRow {
  id: string;
  run_id: string | null;
}

/** What staff control (doc 27 section 5), read together at pick-up. A missing row is the safe value. */
export interface GeomControls {
  /** `ai.kill_switch`. */
  killed: boolean;
  /** `ai.paused_capabilities` (`geom_eval` stops every preview; `part_model`, proposal previews). */
  paused: readonly string[];
  /** `geometry.executor_enabled`: Manifold may run only while true. */
  executorEnabled: boolean;
  /** `ai.timeouts_ms.geom_eval`: the whole job, read to store (10,000 ms when absent, an estimate). */
  timeoutMs: number;
}

const CONTROL_KEYS = [
  'ai.kill_switch',
  'ai.paused_capabilities',
  'ai.timeouts_ms',
  'geometry.executor_enabled',
] as const;

export async function readGeomControls(sql: Sql): Promise<GeomControls> {
  const rows = await sql<{ key: string; value: unknown }[]>`
    SELECT key, value FROM settings WHERE key = ANY(${[...CONTROL_KEYS]}::text[])`;
  const raw = new Map(
    rows.map((r) => [r.key, typeof r.value === 'string' ? JSON.parse(r.value) : r.value]),
  );
  const read = <T>(key: (typeof CONTROL_KEYS)[number], schema: { parse: (v: unknown) => T }) =>
    raw.has(key) ? schema.parse(raw.get(key)) : undefined;
  return {
    killed: read('ai.kill_switch', AiKillSwitchSetting) ?? false,
    paused: read('ai.paused_capabilities', AiPausedCapabilitiesSetting) ?? [],
    executorEnabled: read('geometry.executor_enabled', GeometryExecutorEnabledSetting) ?? false,
    timeoutMs: read('ai.timeouts_ms', AiTimeoutsSetting)?.geom_eval ?? DEFAULT_GEOM_EVAL_TIMEOUT_MS,
  };
}

export type PickUpRefusal = 'killed' | 'paused' | 'executor_off';

/**
 * Why a run may not start at pick-up, or null. The kill switch and a `geom_eval` pause stop every
 * row; `geometry.executor_enabled` off stops a row that names Manifold (a row's executor is part
 * of its artefact key and is never swapped). A `part_model` pause stops only proposal rows; the
 * caller ends those and goes on with the rest (`proposalPaused`).
 */
export function pickUpRefusal(c: GeomControls, executorId: string): PickUpRefusal | null {
  if (c.killed) return 'killed';
  if (c.paused.includes('geom_eval')) return 'paused';
  if (executorId !== 'ts-box' && executorId !== 'fake' && !c.executorEnabled) return 'executor_off';
  return null;
}

export const proposalPaused = (c: GeomControls): boolean => c.paused.includes('part_model');

/**
 * The reaper's bound for one running row: twice the longer of the job timeout and the row's own
 * wall clock (the proposed "2 x wall limit", an estimate). Rows may carry a wall clock of up to
 * 30 s, so the bound is per row, never a fixed figure.
 */
export const reapAfterMs = (timeoutMs: number, wallMs: number): number =>
  2 * Math.max(timeoutMs, wallMs);

/**
 * One `ai_run_events` row (step `preview`) for every Tatva AI run whose preview rows ended here:
 * the outcome and the measured facts (CPU, wall clock, peak memory, exit code). Fixed keys only:
 * never the program, the spec or the child's stderr, so a row stays far under 2 KB. A failure to
 * write is logged and never changes the job (the run may have been deleted).
 */
export async function writePreviewEvents(
  sql: Sql,
  ended: readonly EndedRow[],
  facts: {
    started_at: Date;
    status: 'done' | 'failed' | 'cancelled';
    error_code: GeometryErrorCode | null;
    spec_hash: string;
    plan_version: number;
    executor_id: string;
    executor_version: string;
    compiler_version: string;
    cpu_ms: number | null;
    wall_ms: number | null;
    peak_rss_kb: number | null;
    exit_code: number | null;
  },
  log?: { warn: (o: object, m: string) => void },
): Promise<number> {
  const byRun = new Map<string, string>();
  for (const r of ended) if (r.run_id && !byRun.has(r.run_id)) byRun.set(r.run_id, r.id);
  const outcome =
    facts.status === 'done'
      ? 'ok'
      : facts.error_code === 'TIMED_OUT'
        ? 'timed_out'
        : facts.status === 'cancelled'
          ? 'cancelled'
          : 'failed';
  const finished = new Date();
  let written = 0;
  for (const [runId, jobId] of byRun) {
    const detail = {
      executor: 'engine',
      tool: 'geom_eval',
      source: 'worker',
      geometry_job_id: jobId,
      status: facts.status,
      error_code: facts.error_code,
      spec_hash: facts.spec_hash,
      plan_version: facts.plan_version,
      executor_id: facts.executor_id,
      executor_version: facts.executor_version,
      compiler_version: facts.compiler_version,
      cpu_ms: facts.cpu_ms,
      wall_ms: facts.wall_ms,
      peak_rss_kb: facts.peak_rss_kb,
      exit_code: facts.exit_code,
    };
    try {
      const r = await sql`
        INSERT INTO ai_run_events (run_id, step, started_at, finished_at, outcome, latency_ms, detail)
        SELECT ${runId}, 'preview', ${facts.started_at.toISOString()}::timestamptz,
               ${finished.toISOString()}::timestamptz, ${outcome},
               ${Math.max(0, finished.getTime() - facts.started_at.getTime())},
               ${JSON.stringify(detail)}::jsonb
         WHERE EXISTS (SELECT 1 FROM ai_runs WHERE id = ${runId})`;
      written += r.count;
    } catch {
      log?.warn({ run_id: runId, geometry_job_id: jobId }, 'geom-eval event not written');
    }
  }
  return written;
}
