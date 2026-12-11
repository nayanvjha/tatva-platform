import { Inject, Injectable } from '@nestjs/common';
import {
  AiEnvelopeSetting,
  AiKillSwitchSetting,
  AiPausedCapabilitiesSetting,
  DEFAULT_EXECUTOR_LIMITS,
  GeometryExecutorEnabledSetting,
  InspectionReport,
  type GeometryErrorCode,
  type GeometryJob,
  type GeometryJobList,
  type GeometryJobRequest,
  type GeometryJobStatus,
} from '@tatva/contracts';
import {
  COMPILER_VERSION,
  MANIFOLD_EXECUTOR_VERSION,
  TS_BOX_VERSION,
  specHash,
} from '@tatva/design';
import type { DbHandle } from '@tatva/db';
import {
  GEOM_EVAL_JOB,
  geomArtefactKey,
  geomEvalJobId,
  type GeomEvalData,
  type Storage,
} from '@tatva/storage';
import type { Queue } from 'bullmq';
import { sql } from 'drizzle-orm';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { AI_JOBS, DB, STORAGE } from '../../infra/infra.module';
import { AiGatewayService } from '../ai/gateway.service';
import type { Runner } from '../conversations/conversation-views';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { SETTING } from '../settings/keys';
import { planAccess, roleCan } from './plan-access';
import { previewableProposal, proposalExpired } from './plan-part-proposal-store';
import { readStoredPlan } from './plan-store';
import { PlansService } from './plans.service';

/** The executor every preview is built with (D-AHS-02) while `geometry.executor_enabled` is on. */
export const PREVIEW_EXECUTOR = 'manifold' as const;
/**
 * AHS-P02.9: the executor while `geometry.executor_enabled` is off or absent: the pure TypeScript
 * boxes, labelled "Simplified 3D" (`GeometryJob.simplified`); the child process is never started.
 */
export const SIMPLIFIED_EXECUTOR = 'ts-box' as const;
type PreviewExecutor = typeof PREVIEW_EXECUTOR | typeof SIMPLIFIED_EXECUTOR;
const EXECUTOR_VERSION: Record<PreviewExecutor, string> = {
  manifold: MANIFOLD_EXECUTOR_VERSION,
  'ts-box': TS_BOX_VERSION,
};
/**
 * A queued or running row older than this is treated as lost (its worker died) and no longer
 * holds the spec: the next request makes a new row. An estimate: the hard kill is 10 s at most
 * (doc 30) and queue waits are seconds.
 */
export const STALE_MS = 120_000;
const STALE = sql.raw(`interval '${STALE_MS / 1000} seconds'`);
const PAGE = 20;
/** The preview link lives 5 minutes, as every private file link (doc 25 section 4). */
const LINK_TTL_S = 300;

interface JobRow {
  id: string;
  status: GeometryJobStatus;
  spec_hash: string;
  glb_file_id: string | null;
  png_file_id: string | null;
  inspection: unknown;
  error_code: GeometryErrorCode | null;
  run_id: string | null;
  executor_id: string;
  created_at: Date | string;
}

const COLS = sql`id, status, spec_hash, glb_file_id, png_file_id, inspection, error_code, run_id, executor_id, created_at`;
/**
 * AHS-P02.7: a proposal's preview row (`run_id` set) belongs to the proposal's author alone, as the
 * proposal does; every other reader of the plan sees only the rows of stored specs.
 */
const visibleTo = (me: string) => sql`(run_id IS NULL OR requested_by = ${me})`;

/**
 * AHS-P02.4: geometry previews of a plan's furniture pieces (`/plans/{id}/geometry-jobs`, the
 * preview link). A request names a version and a piece; the server reads that piece's stored part
 * spec, hashes it and either answers from a built preview (200) or records a `geometry_jobs` row and
 * queues `geom-eval` on the existing `ai` queue (202). The worker builds it with Manifold in a
 * sandboxed child process. The request never carries a spec or a program.
 *
 * One run per artefact: every request for the same spec hash and executor takes a transaction
 * advisory lock on the artefact key, so two requests at once (on one plan or on two) see each
 * other's row; the queue job id is the artefact key, and the worker finishes every live row of the
 * key when its one run ends. A cached preview is served only after the asking plan's own access
 * check, and only for a piece of that plan whose stored spec has the same hash.
 *
 * Access: any reader reads jobs and the preview (404 for a stranger, an older version needs
 * history); starting a run and cancelling need write (403 for a viewer or commenter). 404 for
 * everything while `features.part_model` or the plan studio is off, and nothing is queued.
 *
 * AHS-P02.7: a request with `proposal_id` previews a Tatva AI proposal instead of the stored spec.
 * The spec is read from the caller's own `part_model` run for this plan (`previewableProposal`),
 * at the proposal's base version and piece, and refused once expired (`EXPIRED`); the row and the
 * job carry the run id, and the worker reads the spec from the same run. The same spec-hash
 * dedupe and reuse apply (a proposal that matches a built spec reuses its file). Proposal rows are
 * seen only by their author (`visibleTo`), and the piece's preview link never serves one.
 *
 * AHS-P02.9: the executor is Manifold while `geometry.executor_enabled` is on and `ts-box` (a
 * "Simplified 3D" preview) while it is off or absent; the executor is part of the artefact key, so
 * the two never answer for each other. A new run is refused while the kill switch, the monthly
 * envelope or a pause says so (`assertMayRun`); built previews are still answered.
 */
@Injectable()
export class PlanGeometryService {
  constructor(
    @Inject(DB) private readonly handle: DbHandle,
    private readonly plans: PlansService,
    private readonly flags: FeatureFlagsService,
    @Inject(STORAGE) private readonly storage: Storage,
    @Inject(AI_JOBS) private readonly jobs: Queue,
    private readonly gateway: AiGatewayService,
  ) {}

  private get db() {
    return this.handle.db;
  }

  private async on() {
    await this.plans.assertOn();
    await this.flags.assertOn('part_model', () => new ApiError('NOT_FOUND'));
  }

  static view(r: JobRow): GeometryJob {
    const inspection = r.inspection === null ? null : InspectionReport.safeParse(r.inspection);
    return {
      job_id: r.id,
      status: r.status,
      spec_hash: r.spec_hash,
      artefacts: { glb_file_id: r.glb_file_id, png_file_id: r.png_file_id },
      inspection: inspection?.success ? inspection.data : null,
      error_code: r.error_code,
      proposal_id: r.run_id,
      simplified: r.executor_id === SIMPLIFIED_EXECUTOR,
    };
  }

  /**
   * AHS-P02.9: the staff controls, read uncached in one query so a change applies to the next
   * request: the kill switch, the paused list, the monthly envelope and the executor switch. A
   * missing row is the safe value (not killed, nothing paused, no envelope, executor off).
   */
  private async controls() {
    const keys = [
      SETTING.aiKillSwitch.key,
      SETTING.aiPaused.key,
      SETTING.aiEnvelope.key,
      SETTING.geometryExecutorEnabled.key,
    ];
    const rows = (await this.db.execute(sql`
      SELECT key, value FROM settings WHERE key IN (${sql.join(
        keys.map((k) => sql`${k}`),
        sql`, `,
      )})`)) as unknown as { key: string; value: unknown }[];
    const raw = new Map(
      rows.map((r) => [r.key, typeof r.value === 'string' ? JSON.parse(r.value) : r.value]),
    );
    const read = <T>(key: string, schema: { parse: (v: unknown) => T }): T | undefined =>
      raw.has(key) ? schema.parse(raw.get(key)) : undefined;
    return {
      kill: read(SETTING.aiKillSwitch.key, AiKillSwitchSetting) ?? false,
      paused: read(SETTING.aiPaused.key, AiPausedCapabilitiesSetting) ?? [],
      envelope: read(SETTING.aiEnvelope.key, AiEnvelopeSetting),
      executor: read(SETTING.geometryExecutorEnabled.key, GeometryExecutorEnabledSetting)
        ? PREVIEW_EXECUTOR
        : SIMPLIFIED_EXECUTOR,
    };
  }

  /**
   * AHS-P02.9: a new run is refused (503 `AI_DISABLED`) while the kill switch is on or the monthly
   * envelope is reached (`paused`, as every Tatva AI route), while `geom_eval` is paused, and, for
   * a Tatva AI proposal's preview, while `part_model` is paused (`capability_paused`). A preview
   * that is already built is still answered: nothing new runs.
   */
  private async assertMayRun(
    c: Awaited<ReturnType<PlanGeometryService['controls']>>,
    runId: string | null,
  ) {
    if (c.kill || (await this.gateway.envelopeReached(c.envelope)))
      throw new ApiError('AI_DISABLED', { reason: 'paused' });
    if (c.paused.includes('geom_eval') || (runId !== null && c.paused.includes('part_model')))
      throw new ApiError('AI_DISABLED', { reason: 'capability_paused' });
  }

  /**
   * The stored part spec of one piece at one version, after the version access rule. AHS-P03.5:
   * the piece export request reads the spec through this too.
   */
  static async specAt(
    tx: Runner,
    planId: string,
    current: number,
    role: Parameters<typeof roleCan>[0],
    version: number,
    objectId: string,
  ) {
    if (version !== current && !roleCan(role, 'history')) throw new ApiError('NOT_FOUND');
    const [stored] = (await tx.execute(sql`
      SELECT scene FROM home_plan_versions WHERE plan_id = ${planId} AND version = ${version}`)) as unknown as {
      scene: unknown;
    }[];
    if (!stored) throw new ApiError('NOT_FOUND');
    const piece = readStoredPlan(planId, stored.scene).furniture.find((f) => f.id === objectId);
    if (!piece?.part_spec) throw new ApiError('NOT_FOUND');
    return piece.part_spec;
  }

  async enqueue(
    actor: UserActor,
    planId: string,
    body: GeometryJobRequest,
  ): Promise<{ status: 200 | 202; body: GeometryJob }> {
    await this.on();
    const me = actor.userId;
    const controls = await this.controls();
    const executor = controls.executor;
    const executorVersion = EXECUTOR_VERSION[executor];
    const out = await this.db.transaction(async (tx) => {
      const { plan, role } = await planAccess(tx, me, planId, 'read', true);
      const runId = body.proposal_id ?? null;
      let spec;
      if (runId) {
        // Only the author's own proposal: a viewer or commenter has none (`propose` needs write).
        const p = await previewableProposal(tx, me, planId, runId, {
          version: body.version,
          objectId: body.object_id,
        });
        if (proposalExpired(p)) throw new ApiError('EXPIRED');
        spec = p.spec;
      } else
        spec = await PlanGeometryService.specAt(
          tx,
          planId,
          plan.current_version,
          role,
          body.version,
          body.object_id,
        );
      // Recomputed, never the stored proposal's `spec_hash`: the worker checks the same.
      const hash = await specHash(spec);
      const key = geomArtefactKey(hash, executor, executorVersion);
      // Serialise every request for this artefact, whichever plan asks (released at commit).
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${key}, 0))`);
      const same = sql`spec_hash = ${hash} AND executor_id = ${executor}
        AND executor_version = ${executorVersion} AND compiler_version = ${COMPILER_VERSION}`;
      // 1. This piece's own row for this artefact: built with its file still there, or still live.
      //    (An erased requester's file goes in J-10; the piece then builds again.)
      const [own] = (await tx.execute(sql`
        SELECT ${COLS} FROM geometry_jobs
         WHERE plan_id = ${planId} AND plan_version = ${body.version} AND object_id = ${body.object_id}
           AND run_id IS NOT DISTINCT FROM ${runId}::uuid AND ${same}
           AND ((status = 'done' AND EXISTS (SELECT 1 FROM files f
                                             WHERE f.id = glb_file_id AND f.deleted_at IS NULL))
                OR (status IN ('queued', 'running') AND cancel_requested_at IS NULL
                    AND created_at > now() - ${STALE}))
         ORDER BY (status = 'done') DESC, created_at DESC LIMIT 1`)) as unknown as JobRow[];
      if (own) return { row: own, queue: false };
      // Anything further writes a row: a viewer or commenter may not.
      if (!roleCan(role, 'write')) throw new ApiError('FORBIDDEN');
      // 2. The same artefact already built for any plan, with its file still there: reuse it.
      const [built] = (await tx.execute(sql`
        SELECT g.glb_file_id, g.png_file_id, g.inspection FROM geometry_jobs g
          JOIN files f ON f.id = g.glb_file_id AND f.deleted_at IS NULL
         WHERE g.status = 'done' AND g.spec_hash = ${hash}
           AND g.executor_id = ${executor} AND g.executor_version = ${executorVersion}
           AND g.compiler_version = ${COMPILER_VERSION}
         ORDER BY g.finished_at DESC LIMIT 1`)) as unknown as {
        glb_file_id: string;
        png_file_id: string | null;
        inspection: unknown;
      }[];
      const limits = JSON.stringify(DEFAULT_EXECUTOR_LIMITS);
      if (built) {
        const [row] = (await tx.execute(sql`
          INSERT INTO geometry_jobs (plan_id, plan_version, object_id, requested_by, run_id, spec_hash,
                                     executor_id, executor_version, compiler_version, status, limits,
                                     inspection, glb_file_id, png_file_id, started_at, finished_at)
          VALUES (${planId}, ${body.version}, ${body.object_id}, ${me}, ${runId}::uuid, ${hash}, ${executor},
                  ${executorVersion}, ${COMPILER_VERSION}, 'done', ${limits}::jsonb,
                  ${built.inspection === null ? null : JSON.stringify(built.inspection)}::jsonb,
                  ${built.glb_file_id}, ${built.png_file_id}, now(), now())
          RETURNING ${COLS}`)) as unknown as JobRow[];
        return { row: row!, queue: false };
      }
      // 3. A new run (or another plan's live run of the same artefact, which finishes this row too).
      //    AHS-P02.9: only while the kill switch, the envelope and the pauses allow a new run.
      await this.assertMayRun(controls, runId);
      const [row] = (await tx.execute(sql`
        INSERT INTO geometry_jobs (plan_id, plan_version, object_id, requested_by, run_id, spec_hash,
                                   executor_id, executor_version, compiler_version, limits)
        VALUES (${planId}, ${body.version}, ${body.object_id}, ${me}, ${runId}::uuid, ${hash}, ${executor},
                ${executorVersion}, ${COMPILER_VERSION}, ${limits}::jsonb)
        RETURNING ${COLS}`)) as unknown as JobRow[];
      return { row: row!, queue: true, key };
    });
    if (out.queue && out.key) {
      const data: GeomEvalData = {
        geometry_job_id: out.row.id,
        run_id: out.row.run_id,
        plan_id: planId,
        plan_version: body.version,
        object_id: body.object_id,
        spec_hash: out.row.spec_hash,
        outputs: ['glb', 'inspection'],
        limits: DEFAULT_EXECUTOR_LIMITS,
      };
      // The job id is the artefact: BullMQ ignores a second add while the first job exists, and
      // the job is removed when it ends, so a later retry of a failed spec can queue again.
      await this.jobs.add(GEOM_EVAL_JOB, data, {
        jobId: geomEvalJobId(out.key),
        attempts: 1,
        removeOnComplete: true,
        removeOnFail: true,
      });
    }
    return {
      status: out.row.status === 'done' ? 200 : 202,
      body: PlanGeometryService.view(out.row),
    };
  }

  async get(actor: UserActor, planId: string, jobId: string): Promise<GeometryJob> {
    await this.on();
    await planAccess(this.db, actor.userId, planId, 'read');
    const [row] = (await this.db.execute(sql`
      SELECT ${COLS} FROM geometry_jobs
       WHERE id = ${jobId} AND plan_id = ${planId} AND ${visibleTo(actor.userId)}`)) as unknown as JobRow[];
    if (!row) throw new ApiError('NOT_FOUND');
    return PlanGeometryService.view(row);
  }

  static cursorOf(r: JobRow): string {
    const at = r.created_at instanceof Date ? r.created_at.toISOString() : r.created_at;
    return Buffer.from(`${at}|${r.id}`, 'utf8').toString('base64url');
  }

  static readCursor(cursor: string): { at: string; id: string } {
    const [at, id] = Buffer.from(cursor, 'base64url').toString('utf8').split('|');
    if (
      !at ||
      !id ||
      Number.isNaN(Date.parse(at)) ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(id)
    )
      throw new ApiError('VALIDATION_FAILED', { fields: [{ path: 'cursor', rule: 'invalid' }] });
    return { at, id };
  }

  async list(actor: UserActor, planId: string, cursor?: string): Promise<GeometryJobList> {
    await this.on();
    await planAccess(this.db, actor.userId, planId, 'read');
    const after = cursor ? PlanGeometryService.readCursor(cursor) : null;
    const rows = (await this.db.execute(sql`
      SELECT ${COLS} FROM geometry_jobs
       WHERE plan_id = ${planId} AND ${visibleTo(actor.userId)}
         ${after ? sql`AND (created_at, id) < (${after.at}::timestamptz, ${after.id}::uuid)` : sql``}
       ORDER BY created_at DESC, id DESC LIMIT ${PAGE + 1}`)) as unknown as JobRow[];
    const page = rows.slice(0, PAGE);
    return {
      items: page.map((r) => PlanGeometryService.view(r)),
      next_cursor: rows.length > PAGE ? PlanGeometryService.cursorOf(page.at(-1)!) : null,
    };
  }

  /**
   * Asks the worker to stop a queued or running job (AHS-P02.9, doc 27 section 5): the row's
   * `cancel_requested_at` is set; the worker skips a queued row at pick-up and, while the child
   * runs, polls the flag every 250 ms, kills the child's process group and writes `cancelled`
   * `CANCELLED`. 409 `AI_RUN_NOT_CANCELLABLE` once the job has ended. The status is never moved
   * here: one queue job serves every live row of the artefact, so only the worker ends rows.
   */
  async cancel(actor: UserActor, planId: string, jobId: string): Promise<GeometryJob> {
    await this.on();
    return this.db.transaction(async (tx) => {
      const { role } = await planAccess(tx, actor.userId, planId, 'read', true);
      const [row] = (await tx.execute(sql`
        SELECT ${COLS} FROM geometry_jobs
         WHERE id = ${jobId} AND plan_id = ${planId} AND ${visibleTo(actor.userId)}
         FOR UPDATE`)) as unknown as JobRow[];
      if (!row) throw new ApiError('NOT_FOUND');
      if (!roleCan(role, 'write')) throw new ApiError('FORBIDDEN');
      if (row.status !== 'queued' && row.status !== 'running')
        throw new ApiError('AI_RUN_NOT_CANCELLABLE');
      await tx.execute(sql`
        UPDATE geometry_jobs SET cancel_requested_at = coalesce(cancel_requested_at, now())
         WHERE id = ${jobId}`);
      return PlanGeometryService.view(row);
    });
  }

  /**
   * A 5-minute signed link to the newest built preview of one piece at one version, of its stored
   * spec only (never a proposal's row). With `proposalId`, the newest built preview of the caller's
   * own proposal for that piece instead (still readable after the proposal expires).
   */
  async previewLink(
    actor: UserActor,
    planId: string,
    objectId: string,
    version?: number,
    proposalId?: string,
  ): Promise<string> {
    await this.on();
    const { plan, role } = await planAccess(this.db, actor.userId, planId, 'read');
    let at: number;
    if (proposalId) {
      const p = await previewableProposal(this.db, actor.userId, planId, proposalId, {
        version,
        objectId,
      });
      at = p.base_version;
    } else {
      at = version ?? plan.current_version;
      if (at !== plan.current_version && !roleCan(role, 'history')) throw new ApiError('NOT_FOUND');
    }
    const [file] = (await this.db.execute(sql`
      SELECT f.storage_key FROM geometry_jobs g
        JOIN files f ON f.id = g.glb_file_id AND f.deleted_at IS NULL
                    AND f.purpose = 'geometry_preview'
       WHERE g.plan_id = ${planId} AND g.plan_version = ${at} AND g.object_id = ${objectId}
         AND g.status = 'done'
         AND ${proposalId ? sql`g.run_id = ${proposalId} AND g.requested_by = ${actor.userId}` : sql`g.run_id IS NULL`}
       ORDER BY g.finished_at DESC NULLS LAST, g.created_at DESC LIMIT 1`)) as unknown as {
      storage_key: string;
    }[];
    if (!file) throw new ApiError('NOT_FOUND');
    return (await this.storage.signedRead(file.storage_key, 'model/gltf-binary', LINK_TTL_S)).url;
  }
}
