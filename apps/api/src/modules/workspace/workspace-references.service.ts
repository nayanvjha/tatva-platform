import { randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  AddWorkspaceReference,
  PatchWorkspaceReference,
  ReferenceAnalysis,
  WORKSPACE_MAX_REFERENCES,
  sortReferences,
  type ProviderFeatures,
  type ReferenceRole,
  type SpecReference,
  type WorkspaceProject,
  type WorkspaceReference,
} from '@tatva/contracts';
import { type AiRegistry } from '@tatva/ai';
import { type DbHandle } from '@tatva/db';
import type { TransactionSql } from 'postgres';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { DB } from '../../infra/infra.module';
import { AiGatewayService } from '../ai/gateway.service';
import { AI_REGISTRY } from '../ai/registry.token';
import { iso } from '../ai/sql-values';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';

/** How long an add waits for a closing analysis run to end before it starts the next one. */
const CLOSING_WAIT_MS = 5_000;
const CLOSING_STEP_MS = 250;

export interface ReferenceRow {
  id: string;
  file_id: string;
  role: string;
  analysis_status: string;
  analysis: unknown;
  created_at: Date | string;
  analysis_run_id?: string | null;
}

function json<T>(v: unknown): T | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'string') {
    try {
      return JSON.parse(v) as T;
    } catch {
      return null;
    }
  }
  return v as T;
}

/** The per-member lock the add route and the J-30 claim step share (the active-run rule is per member). */
export const referenceLockKey = (userId: string) => `ws_ref:${userId}`;

/** ARD 08: a stored row as the payload shows it (an unreadable reading reads as null). */
export function toWorkspaceReference(r: ReferenceRow): WorkspaceReference {
  const a = ReferenceAnalysis.safeParse(json(r.analysis));
  return {
    id: r.id,
    file_id: r.file_id,
    role: r.role as ReferenceRole,
    status: r.analysis_status as WorkspaceReference['status'],
    analysis: a.success ? a.data : null,
    created_at: iso(r.created_at),
  };
}

/** Whether a role says anything in this preservation mode (layout only for conceptual ideas). */
function roleApplies(role: ReferenceRole, mode: string): boolean {
  return role !== 'layout' || mode === 'conceptual';
}

/**
 * ARD 08: member inspiration pictures for a workspace project (`workspace_references`). Kept apart
 * from the catalogue reference path (`referenceFileIds`, permission rows): a member picture is the
 * actor's own `ai_reference` file and is read by `reference_analysis` before any generation uses it.
 *
 * One `reference_analysis` run per member at a time (the active-run rule). An add takes the
 * per-member lock and the project row: with no open run it starts one for every pending row of the
 * project; otherwise the row stays `pending` and the open run claims it before it ends (J-30 takes
 * the same lock). A run that has closed its claims but not yet ended is waited for briefly.
 */
@Injectable()
export class WorkspaceReferencesService {
  private readonly logger = new Logger(WorkspaceReferencesService.name);
  /** Tests shorten it. */
  closingWaitMs = CLOSING_WAIT_MS;

  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly features: FeatureFlagsService,
    private readonly settings: SettingsService,
    private readonly gateway: AiGatewayService,
    @Inject(AI_REGISTRY) private readonly registry: AiRegistry,
  ) {}

  /** 404 unless `ai_workspace_references` is on (the workspace flag is checked by the caller). */
  assertOn(): Promise<void> {
    return this.features.assertOn('ai_workspace_references');
  }

  list(projectId: string): Promise<ReferenceRow[]> {
    return this.db.sql<ReferenceRow[]>`
      SELECT id, file_id, role, analysis_status, analysis, created_at, analysis_run_id
        FROM workspace_references
       WHERE project_id = ${projectId} AND deleted_at IS NULL
       ORDER BY created_at`;
  }

  /** `references_state` for the payload. */
  async state(actor: UserActor): Promise<WorkspaceProject['references_state']> {
    if (!(await this.features.isOn('ai_workspace_references'))) return 'off';
    const status = await this.gateway
      .capabilityStatus(actor, 'reference_analysis')
      .catch(() => ({ enabled: false }));
    return status.enabled ? 'on' : 'not_set_up';
  }

  private async maxReferences(): Promise<number> {
    const stored = await this.settings.getOptional(
      SETTING.aiWorkspace.key,
      SETTING.aiWorkspace.schema,
    );
    return stored?.max_references ?? WORKSPACE_MAX_REFERENCES;
  }

  /**
   * `POST /workspace/projects/:id/references`. Order (after flag and owner): body (400), the
   * gateway's refusals for `reference_analysis` (503, 403) before any write, the file (404), its
   * size (422 `too_small`), then under the lock: the limit (422 `reference_limit`), a duplicate (422
   * `duplicate`), the row, and the run (quota 429 rolls the row back).
   */
  async add(actor: UserActor, projectId: string, rawBody: unknown): Promise<void> {
    await this.assertOn();
    const body = new ZodPipe(AddWorkspaceReference).transform(rawBody ?? {});
    await this.gateway.preflight(actor, 'reference_analysis');
    const [file] = await this.db.sql<{ width: number | null; height: number | null }[]>`
      SELECT width, height FROM files
       WHERE id = ${body.file_id} AND owner_user_id = ${actor.userId} AND purpose = 'ai_reference'
         AND scan_status = 'clean' AND deleted_at IS NULL`;
    if (!file) throw new ApiError('NOT_FOUND');
    const intake = await this.settings.get(SETTING.aiIntake.key, SETTING.aiIntake.schema);
    if (Math.min(Number(file.width ?? 0), Number(file.height ?? 0)) < intake.min_edge) {
      throw new ApiError('VALIDATION_FAILED', {
        issues: [{ path: '$.file_id', rule: 'too_small', min: intake.min_edge }],
      });
    }
    const max = await this.maxReferences();
    // Quota and envelope answer before any write (429, 503).
    await this.gateway.assertWithinLimits(actor.userId, 'reference_analysis');
    let inserted = '';
    await this.withLock(actor.userId, projectId, async (tx) => {
      const live = await tx<{ file_id: string }[]>`
        SELECT file_id FROM workspace_references WHERE project_id = ${projectId} AND deleted_at IS NULL`;
      if (live.some((r) => r.file_id === body.file_id)) {
        throw new ApiError('VALIDATION_FAILED', {
          issues: [{ path: '$.file_id', rule: 'duplicate' }],
        });
      }
      if (live.length >= max) {
        throw new ApiError('VALIDATION_FAILED', {
          issues: [{ path: '$.file_id', rule: 'reference_limit', max }],
        });
      }
      const [row] = await tx<{ id: string }[]>`
        INSERT INTO workspace_references (project_id, user_id, file_id, role)
        VALUES (${projectId}, ${actor.userId}, ${body.file_id}, ${body.role})
        RETURNING id`;
      inserted = row!.id;
    });
    // The gateway checks the live row from its own connection, so the row is committed first; a
    // refusal there (quota, envelope) removes it again, so a refused add leaves nothing behind.
    try {
      await this.withLock(actor.userId, projectId, (tx) => this.startIfIdle(tx, actor, projectId));
    } catch (err) {
      await this.db
        .sql`DELETE FROM workspace_references WHERE id = ${inserted} AND analysis_status = 'pending'`;
      throw err;
    }
  }

  /** `PATCH .../references/:refId`: the role (no new reading), or `retry` on a failed picture. */
  async patch(actor: UserActor, projectId: string, refId: string, rawBody: unknown): Promise<void> {
    await this.assertOn();
    const body = new ZodPipe(PatchWorkspaceReference).transform(rawBody ?? {});
    const row = await this.row(actor, projectId, refId);
    if (body.retry) {
      if (row.analysis_status !== 'failed') {
        throw new ApiError('INVALID_STATE', { reason: 'reference_not_failed' });
      }
      await this.gateway.preflight(actor, 'reference_analysis');
    }
    await this.withLock(actor.userId, projectId, async (tx) => {
      if (body.role) {
        await tx`UPDATE workspace_references SET role = ${body.role} WHERE id = ${refId}`;
      }
      if (body.retry) {
        await tx`
          UPDATE workspace_references SET analysis_status = 'pending', analysis = NULL, analysis_run_id = NULL
           WHERE id = ${refId} AND analysis_status = 'failed'`;
      }
    });
    if (body.retry) {
      try {
        await this.withLock(actor.userId, projectId, (tx) =>
          this.startIfIdle(tx, actor, projectId),
        );
      } catch (err) {
        await this.db.sql`
          UPDATE workspace_references SET analysis_status = 'failed'
           WHERE id = ${refId} AND analysis_status = 'pending'`;
        throw err;
      }
    }
  }

  /** `DELETE .../references/:refId`: the row and its picture are soft deleted at once (J-15 purges). */
  async remove(actor: UserActor, projectId: string, refId: string): Promise<void> {
    await this.assertOn();
    const row = await this.row(actor, projectId, refId);
    await this.db.sql.begin(async (tx) => {
      await tx`UPDATE workspace_references SET deleted_at = now() WHERE id = ${refId} AND deleted_at IS NULL`;
      await tx`
        UPDATE files SET deleted_at = coalesce(deleted_at, now())
         WHERE id = ${row.file_id} AND owner_user_id = ${actor.userId} AND purpose = 'ai_reference'`;
    });
  }

  private async row(actor: UserActor, projectId: string, refId: string): Promise<ReferenceRow> {
    const [row] = await this.db.sql<ReferenceRow[]>`
      SELECT id, file_id, role, analysis_status, analysis, created_at
        FROM workspace_references
       WHERE id = ${refId} AND project_id = ${projectId} AND user_id = ${actor.userId}
         AND deleted_at IS NULL`;
    if (!row) throw new ApiError('NOT_FOUND');
    return row;
  }

  private withLock(
    userId: string,
    projectId: string,
    work: (tx: TransactionSql) => Promise<void>,
  ): Promise<void> {
    return this.db.sql
      .begin(async (tx) => {
        await tx`SELECT pg_advisory_xact_lock(hashtext(${referenceLockKey(userId)}))`;
        await tx`SELECT 1 FROM design_projects WHERE id = ${projectId} FOR UPDATE`;
        await work(tx);
      })
      .then(() => undefined);
  }

  /**
   * Inside the lock: when no open `reference_analysis` run of this member exists, starts one for
   * the project's pending rows (at most three) and marks them `analysing`. An open run claims them.
   */
  private async startIfIdle(tx: TransactionSql, actor: UserActor, projectId: string) {
    const open = await this.activeRun(tx, actor.userId);
    if (open && !open.closed) return;
    const pending = await tx<{ id: string; file_id: string; role: string }[]>`
      SELECT id, file_id, role FROM workspace_references
       WHERE project_id = ${projectId} AND deleted_at IS NULL AND analysis_status = 'pending'
       ORDER BY created_at LIMIT ${WORKSPACE_MAX_REFERENCES}`;
    if (pending.length === 0) return;
    if (open?.closed) await this.waitForEnd(tx, actor.userId);
    const { runId } = await this.gateway.createRun(actor, {
      capability: 'reference_analysis',
      inputFileIds: [],
      memberReferences: pending.map((p) => ({ file_id: p.file_id, role: p.role })),
      memberReferencesProjectId: projectId,
      params: { project_id: projectId },
      nonce: randomUUID(),
      priority: 'interactive',
    });
    await tx`
      UPDATE workspace_references SET analysis_status = 'analysing', analysis_run_id = ${runId}
       WHERE id = ANY (${pending.map((p) => p.id)}::uuid[])`;
    this.logger.log(
      JSON.stringify({
        event: 'workspace.reference_analysis',
        project_id: projectId,
        run_id: runId,
        n: pending.length,
      }),
    );
  }

  private async activeRun(
    tx: TransactionSql,
    userId: string,
  ): Promise<{ id: string; closed: boolean } | null> {
    const [r] = await tx<{ id: string; closed: boolean }[]>`
      SELECT id, coalesce((params->>'claims_closed')::boolean, false) AS closed FROM ai_runs
       WHERE user_id = ${userId} AND capability = 'reference_analysis'
         AND status IN ('queued', 'running', 'partial') AND deleted_at IS NULL
       LIMIT 1`;
    return r ?? null;
  }

  /** A run that closed its claims ends within moments; wait for it rather than leave a row behind. */
  private async waitForEnd(tx: TransactionSql, userId: string) {
    const until = Date.now() + this.closingWaitMs;
    while (Date.now() < until) {
      const open = await this.activeRun(tx, userId);
      if (!open) return;
      await new Promise((r) => setTimeout(r, CLOSING_STEP_MS));
    }
  }

  /**
   * ARD 08 (task 13): the project's ready references as spec entries with their frozen readings, in
   * role order, and which go to the image service as pictures: while the routed adapter takes more
   * pictures (`max_refs`, after any products) and never trains on inputs. The rest are words only.
   */
  async forGeneration(
    projectId: string,
    preservation: string,
    productCount = 0,
  ): Promise<{
    references: SpecReference[];
    images: { file_id: string; role: string }[];
    asWords: number;
  }> {
    if (!(await this.features.isOn('ai_workspace_references'))) {
      return { references: [], images: [], asWords: 0 };
    }
    const rows = (await this.list(projectId))
      .filter((r) => r.analysis_status === 'ready')
      .map((r) => ({ row: r, ref: toWorkspaceReference(r) }))
      .filter((x) => x.ref.analysis !== null && x.ref.analysis.refusal === null);
    const sorted = sortReferences(rows.map((x) => ({ ...x.ref, created_at: x.ref.created_at })));
    const features = await this.imageFeatures();
    let room =
      features && !features.trains_on_inputs ? Math.max(0, features.max_refs - productCount) : 0;
    const references: SpecReference[] = [];
    const images: { file_id: string; role: string }[] = [];
    let asWords = 0;
    for (const r of sorted) {
      if (!roleApplies(r.role, preservation)) {
        references.push({
          reference_id: r.id,
          role: r.role,
          file_id: r.file_id,
          analysis: r.analysis!,
          as_image: false,
        });
        continue;
      }
      const asImage = room > 0;
      if (asImage) {
        room -= 1;
        images.push({ file_id: r.file_id, role: r.role });
      } else asWords += 1;
      references.push({
        reference_id: r.id,
        role: r.role,
        file_id: r.file_id,
        analysis: r.analysis!,
        as_image: asImage,
      });
    }
    return { references, images, asWords };
  }

  private async imageFeatures(): Promise<ProviderFeatures | null> {
    try {
      const [routes, providers] = await Promise.all([
        this.settings.get(SETTING.aiRoutes.key, SETTING.aiRoutes.schema),
        this.settings.get(SETTING.aiProviders.key, SETTING.aiProviders.schema),
      ]);
      return this.registry.resolve('room_redesign', routes, providers).primary.features;
    } catch {
      return null;
    }
  }
}
