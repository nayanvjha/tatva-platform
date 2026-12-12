import { createHash } from 'node:crypto';
import {
  DEFAULT_GEOMETRY_EVAL,
  GeometryEvalSetting,
  PartProposalResult,
  PartSpec,
  PlanSceneAny,
  type GeometryErrorCode,
  type GeometryExecutorId,
  type GeometryResult,
} from '@tatva/contracts';
import { COMPILER_VERSION, compilePart, specHash, upgradePlan } from '@tatva/design';
import { GeomEvalData, geomStorageKey, type Storage } from '@tatva/storage';
import type { Sql } from 'postgres';
import { readSetting } from '../ai/settings';
import type { WorkerExecutors } from './executor/registry';
import { GlbRefused, checkGlb, checkPng } from './glb-guard';
import {
  moveRows,
  pickUpRefusal,
  proposalPaused,
  readGeomControls,
  writePreviewEvents,
  type EndedRow,
} from './lifecycle';

/**
 * AHS-P02.4: the `geom-eval` job on the `ai` queue. The payload names one `geometry_jobs` row and
 * the spec hash it promises; the worker, never the payload, supplies the spec and the program:
 *
 * 1. The payload must parse strictly (a `program` or `spec` key is refused) and agree with its row.
 * 2. The spec is read from `home_plan_versions.scene` at the row's version (or, for a Tatva AI
 *    proposal preview, from the row's own `part_model` run, AHS-P02.7), re-validated with zod, and
 *    its hash recomputed: a mismatch fails the job as INTERNAL before anything is compiled.
 * 3. The AHS-P02.3 compiler builds the program; the row's executor runs it (Manifold in the
 *    sandboxed child process, `executor/manifold.ts`).
 * 4. The outputs pass `glb-guard.ts`; the GLB is stored once per content address as a private
 *    `geometry_preview` file, the inspection report on the row.
 *
 * One run serves every live row of the same artefact (spec hash, executor id and version,
 * compiler version): they are all marked running together and finished together, and a row queued
 * while the run was under way is finished with it (the result is the same artefact), so a request
 * that attached to a live run is never left waiting on a job id BullMQ deduplicated away. The one
 * exception: a row queued during a run that was then cancelled stays queued until the API's
 * 120 second stale bound lets a new request queue a fresh run.
 * A row whose cancel flag is set is skipped at pick-up; while the child runs, the flags are polled
 * and the child is killed when every row it serves has asked to stop.
 *
 * AHS-P02.9 (doc 27 section 5): at pick-up the kill switch, a `geom_eval` pause or
 * `geometry.executor_enabled` off (for a Manifold row) ends every queued row of the artefact
 * `cancelled` `CANCELLED` without starting the child; a `part_model` pause ends only the proposal
 * rows. The whole job is bounded by `ai.timeouts_ms.geom_eval` (10,000 ms when absent, an
 * estimate): past it the child is killed and the rows fail `TIMED_OUT`. Status moves only forward
 * (`lifecycle.ts`). Every row that ends here keeps its measurements, and each Tatva AI run among
 * them gets one `ai_run_events` row (step `preview`).
 */
export const CANCEL_POLL_MS = 250;
/** A running row older than 60 s no longer counts against the concurrency limit (worker died). */
/** The inspection column holds at most 64 KB (0129); a larger report fails the job. */
export const MAX_INSPECTION_CHARS = 60_000;
export const GEOMETRY_GONE = 'geometry_gone';

export interface GeomEvalDeps {
  sql: Sql;
  storage: Pick<Storage, 'write'>;
  executors: WorkerExecutors;
  log?: { warn: (o: object, m: string) => void; info: (o: object, m: string) => void };
  /** Moves the BullMQ job to delayed and throws (the J-30 pattern); absent in tests. */
  delay?: (ms: number) => Promise<never>;
  pollMs?: number;
}

export type GeomEvalOutcome =
  'done' | 'failed' | 'cancelled' | 'skipped' | 'refused' | typeof GEOMETRY_GONE;

interface Row {
  id: string;
  plan_id: string;
  plan_version: number;
  object_id: string;
  requested_by: string;
  run_id: string | null;
  spec_hash: string;
  executor_id: GeometryExecutorId;
  executor_version: string;
  compiler_version: string;
  status: string;
  cancel_requested_at: Date | null;
}

class JobFailure extends Error {
  constructor(
    readonly code: GeometryErrorCode,
    readonly reason: string,
    readonly result?: GeometryResult,
  ) {
    super(reason);
  }
}

const round = (v: number | null | undefined) =>
  v === null || v === undefined || !Number.isFinite(v) ? null : Math.max(0, Math.round(v));

export async function runGeomEval(deps: GeomEvalDeps, raw: unknown): Promise<GeomEvalOutcome> {
  const { sql, log } = deps;
  const parsed = GeomEvalData.safeParse(raw);
  if (!parsed.success) {
    log?.warn({ issues: parsed.error.issues.length }, 'geom-eval payload refused');
    return 'refused';
  }
  const data = parsed.data;
  const [row] = await sql<Row[]>`
    SELECT id, plan_id, plan_version, object_id, requested_by, run_id, spec_hash, executor_id,
           executor_version, compiler_version, status, cancel_requested_at
      FROM geometry_jobs WHERE id = ${data.geometry_job_id}`;
  if (!row) return GEOMETRY_GONE;
  if (row.status !== 'queued') return 'skipped';
  const sameKey = sql`spec_hash = ${row.spec_hash} AND executor_id = ${row.executor_id}
    AND executor_version = ${row.executor_version} AND compiler_version = ${row.compiler_version}`;
  const pickedAt = new Date();
  const eventFacts = {
    spec_hash: row.spec_hash,
    plan_version: row.plan_version,
    executor_id: row.executor_id,
    executor_version: row.executor_version,
    compiler_version: row.compiler_version,
  };
  /** Ends queued rows of this artefact as cancelled before any run (the guarded queued move). */
  const cancelQueued = async (which: ReturnType<typeof sql>) => {
    const ended = await sql<EndedRow[]>`
      UPDATE geometry_jobs SET status = 'cancelled', error_code = 'CANCELLED', finished_at = now()
       WHERE ${sameKey} AND status = 'queued' AND ${which}
      RETURNING id, run_id`;
    await writePreviewEvents(
      sql,
      ended,
      {
        ...eventFacts,
        started_at: pickedAt,
        status: 'cancelled',
        error_code: 'CANCELLED',
        cpu_ms: null,
        wall_ms: null,
        peak_rss_kb: null,
        exit_code: null,
      },
      log,
    );
    return ended;
  };
  const finishCancelled = () => cancelQueued(sql`cancel_requested_at IS NOT NULL`);
  if (
    data.plan_id !== row.plan_id ||
    data.plan_version !== row.plan_version ||
    data.object_id !== row.object_id ||
    data.spec_hash !== row.spec_hash ||
    data.run_id !== row.run_id
  ) {
    await moveRows(sql, [row.id], 'queued', 'failed', 'INTERNAL');
    log?.warn({ geometry_job_id: row.id }, 'geom-eval payload does not match its row');
    return 'failed';
  }
  // AHS-P02.9: the kill switch and the pauses are read again at pick-up (the API read them at
  // enqueue). A refused run never starts the child: its queued rows end cancelled.
  const controls = await readGeomControls(sql);
  const refusal = pickUpRefusal(controls, row.executor_id);
  if (refusal) {
    const ended = await cancelQueued(sql`true`);
    log?.info(
      { geometry_job_id: row.id, refusal, rows: ended.length },
      'geom-eval refused at pick-up',
    );
    return 'cancelled';
  }
  if (proposalPaused(controls)) await cancelQueued(sql`run_id IS NOT NULL`);
  // Every live row of this artefact; nothing to run when all of them asked to stop.
  await finishCancelled();
  const [live] = await sql<{ n: number }[]>`
    SELECT count(*)::int AS n FROM geometry_jobs
     WHERE ${sameKey} AND status = 'queued' AND cancel_requested_at IS NULL`;
  if (!live?.n) return 'cancelled';

  // `geometry.eval` concurrency across the workers (J-30's pattern: a full limit delays the job).
  const limit =
    (await readSetting(sql, 'geometry.eval', GeometryEvalSetting)) ?? DEFAULT_GEOMETRY_EVAL;
  // AHS-P10.4: count runs (distinct artefacts), not rows. One run serves every row of its
  // artefact, so counting rows let one spec requested by many pieces fill the limit for everyone.
  const [busy] = await sql<{ n: number }[]>`
    SELECT count(DISTINCT (spec_hash, executor_id, executor_version, compiler_version))::int AS n
      FROM geometry_jobs
     WHERE status = 'running' AND started_at > now() - interval '60 seconds'`;
  if (deps.delay && (busy?.n ?? 0) >= limit.concurrency) await deps.delay(1_000);

  const ids = (
    await sql<{ id: string }[]>`
      UPDATE geometry_jobs SET status = 'running', started_at = now()
       WHERE ${sameKey} AND status = 'queued' AND cancel_requested_at IS NULL
      RETURNING id`
  ).map((r) => r.id);
  if (!ids.length) return 'skipped';
  const startedAt = new Date();
  // The whole job, read to store, within `ai.timeouts_ms.geom_eval`: past it the child is killed.
  const ac = new AbortController();
  let timedOut = false;
  const deadline = setTimeout(() => {
    timedOut = true;
    ac.abort();
  }, controls.timeoutMs);

  const finish = async (fields: {
    status: 'done' | 'failed' | 'cancelled';
    error_code: GeometryErrorCode | null;
    result?: GeometryResult;
    glb_file_id?: string | null;
  }) => {
    const r = fields.result;
    const inspection =
      fields.status === 'done' && r?.inspection ? JSON.stringify(r.inspection) : null;
    const ended = await sql<EndedRow[]>`
      UPDATE geometry_jobs
         SET status = ${fields.status},
             error_code = ${fields.error_code},
             inspection = ${inspection}::jsonb,
             glb_file_id = ${fields.glb_file_id ?? null},
             cpu_ms = ${round(r?.metrics.cpu_ms)},
             wall_ms = ${round(r?.metrics.wall_ms)},
             peak_rss_kb = ${round(r?.metrics.peak_rss_kb)},
             exit_code = ${r?.exit_code ?? null},
             finished_at = now()
       WHERE (id = ANY(${ids}::uuid[]) AND status = 'running')
          OR (${fields.status !== 'cancelled'} AND ${sameKey} AND status = 'queued'
              AND cancel_requested_at IS NULL)
      RETURNING id, run_id`;
    await writePreviewEvents(
      sql,
      ended,
      {
        ...eventFacts,
        started_at: startedAt,
        status: fields.status,
        error_code: fields.error_code,
        cpu_ms: round(r?.metrics.cpu_ms),
        wall_ms: round(r?.metrics.wall_ms),
        peak_rss_kb: round(r?.metrics.peak_rss_kb),
        exit_code: r?.exit_code ?? null,
      },
      log,
    );
  };

  let result: GeometryResult | undefined;
  try {
    const spec = PartSpec.safeParse(
      row.run_id ? await proposalSpec(sql, row) : await storedSpec(sql, row),
    );
    if (!spec.success) throw new JobFailure('INTERNAL', 'the piece has no valid part spec');
    if ((await specHash(spec.data)) !== row.spec_hash)
      throw new JobFailure('INTERNAL', 'the stored spec does not match the requested hash');
    if (row.compiler_version !== COMPILER_VERSION)
      throw new JobFailure('INTERNAL', 'the row names another compiler version');
    const executor = deps.executors.get(row.executor_id);
    if (executor.version !== row.executor_version)
      throw new JobFailure('INTERNAL', 'the row names another executor version');
    const compiled = compilePart(
      { kind: 'spec', spec: spec.data },
      row.executor_id === 'ts-box' ? 'ts-box' : 'manifold',
      {
        limits: data.limits,
        want: { png: data.outputs.includes('png'), step: false },
        // AHS-P09.4: profile ops are built only where this executor declares them (PS-16).
        capabilities: executor.capabilities,
      },
    );
    if (!compiled.job) throw new JobFailure('GEOMETRY_FAILED', 'the compiler refused the spec');

    const poll = setInterval(() => {
      void sql<{ n: number }[]>`
        SELECT count(*)::int AS n FROM geometry_jobs
         WHERE id = ANY(${ids}::uuid[]) AND cancel_requested_at IS NULL`.then(
        ([r]) => {
          if (!r?.n) ac.abort();
        },
        () => undefined,
      );
    }, deps.pollMs ?? CANCEL_POLL_MS);
    try {
      result = await executor.evaluate(compiled.job, ac.signal);
    } finally {
      clearInterval(poll);
    }
    if (timedOut) throw new JobFailure('TIMED_OUT', 'the job passed its timeout', result);
    if (!result.ok)
      throw new JobFailure(result.error_code ?? 'GEOMETRY_FAILED', 'the executor failed', result);

    // Output checks (doc 27 section 7), whichever executor made them.
    const glb = result.outputs.glb;
    if (!glb) throw new JobFailure('GEOMETRY_FAILED', 'no GLB', result);
    const facts = checkGlb(glb);
    const want = Object.keys(compiled.job.name_map).sort();
    if (JSON.stringify([...facts.node_names].sort()) !== JSON.stringify(want))
      throw new JobFailure('GEOMETRY_FAILED', 'the GLB nodes are not the parts', result);
    if (!result.inspection) throw new JobFailure('GEOMETRY_FAILED', 'no inspection', result);
    if (JSON.stringify(result.inspection).length > MAX_INSPECTION_CHARS)
      throw new JobFailure('LIMIT_EXCEEDED', 'the inspection report is too large', result);
    if (result.outputs.png) await checkPng(result.outputs.png);
    if (timedOut) throw new JobFailure('TIMED_OUT', 'the job passed its timeout', result);

    const fileId = await storeGlb(deps, row, glb);
    await finish({ status: 'done', error_code: null, result, glb_file_id: fileId });
    log?.info(
      { geometry_job_id: row.id, rows: ids.length, wall_ms: round(result.metrics.wall_ms) },
      'geom-eval done',
    );
    return 'done';
  } catch (err) {
    const code: GeometryErrorCode =
      err instanceof JobFailure
        ? err.code
        : err instanceof GlbRefused
          ? 'GEOMETRY_FAILED'
          : 'INTERNAL';
    // Never the program, the spec or the child's stderr: a short reason only.
    log?.warn(
      {
        geometry_job_id: row.id,
        error_code: code,
        reason: err instanceof JobFailure || err instanceof GlbRefused ? err.message : 'error',
      },
      'geom-eval failed',
    );
    await finish({
      status: code === 'CANCELLED' ? 'cancelled' : 'failed',
      error_code: code,
      ...((err instanceof JobFailure ? err.result : result)
        ? { result: (err instanceof JobFailure ? err.result : result)! }
        : {}),
    });
    return code === 'CANCELLED' ? 'cancelled' : 'failed';
  } finally {
    clearTimeout(deadline);
  }
}

/**
 * The GLB as a private `geometry_preview` file at its content address. The same artefact always
 * has the same bytes, so a second build reuses the row; a row already marked deleted (an erased
 * owner's file waiting for J-15) is left alone and this build is stored under its own job name.
 */
/**
 * The piece's stored part spec at the row's version (`home_plan_versions.scene`). AHS-P03.5: the
 * piece export job reads the spec through this too.
 */
export async function storedSpec(
  sql: Sql,
  row: { plan_id: string; plan_version: number; object_id: string },
): Promise<unknown> {
  const [version] = await sql<{ scene: unknown }[]>`
    SELECT scene FROM home_plan_versions
     WHERE plan_id = ${row.plan_id} AND version = ${row.plan_version}`;
  if (!version) throw new JobFailure('INTERNAL', 'the plan version is gone');
  const scene = PlanSceneAny.safeParse(version.scene);
  if (!scene.success) throw new JobFailure('INTERNAL', 'the stored plan does not parse');
  return upgradePlan(scene.data).furniture.find((f) => f.id === row.object_id)?.part_spec;
}

/**
 * AHS-P02.7: the spec of a Tatva AI proposal preview, from the row's own `part_model` run
 * (`ai_runs.output.part_proposal`): the requester's run, not deleted, for the row's plan, piece and
 * base version. Never from the payload. Expiry is the API's check when the row is made: a run
 * already queued still builds.
 */
async function proposalSpec(sql: Sql, row: Row): Promise<unknown> {
  const [run] = await sql<{ output: Record<string, unknown> | null }[]>`
    SELECT output FROM ai_runs
     WHERE id = ${row.run_id} AND user_id = ${row.requested_by} AND capability = 'part_model'
       AND params->>'plan_id' = ${row.plan_id} AND deleted_at IS NULL`;
  if (!run) throw new JobFailure('INTERNAL', 'the proposal run is gone');
  const stored = PartProposalResult.safeParse(run.output?.part_proposal);
  if (!stored.success || stored.data.kind !== 'proposal')
    throw new JobFailure('INTERNAL', 'the run holds no proposal');
  const p = stored.data.proposal;
  if (
    p.proposal_id !== row.run_id ||
    p.plan_id !== row.plan_id ||
    p.object_id !== row.object_id ||
    p.base_version !== row.plan_version
  )
    throw new JobFailure('INTERNAL', 'the proposal does not match its row');
  return p.spec;
}

async function storeGlb(deps: GeomEvalDeps, row: Row, glb: Uint8Array): Promise<string> {
  const { sql, storage } = deps;
  const sha = createHash('sha256').update(glb).digest('hex');
  const put = async (name: 'model.glb' | `model-${string}.glb`) => {
    const key = geomStorageKey(row.executor_id, row.executor_version, row.spec_hash, name);
    await storage.write(key, Buffer.from(glb), 'model/gltf-binary');
    const [made] = await sql<{ id: string }[]>`
      INSERT INTO files (owner_user_id, purpose, visibility, storage_key, mime, size_bytes, sha256,
                         scan_status, exif_stripped, moderation_status, upload_completed_at)
      VALUES (${row.requested_by}, 'geometry_preview', 'private', ${key}, 'model/gltf-binary',
              ${glb.byteLength}, ${sha}, 'clean', true, 'not_applicable', now())
      ON CONFLICT (storage_key) DO NOTHING
      RETURNING id`;
    if (made) return made.id;
    const [had] = await sql<{ id: string; deleted: boolean }[]>`
      SELECT id, deleted_at IS NOT NULL AS deleted FROM files WHERE storage_key = ${key}`;
    return had && !had.deleted ? had.id : null;
  };
  return (await put('model.glb')) ?? (await put(`model-${row.id}.glb`))!;
}
