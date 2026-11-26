import { Inject, Injectable } from '@nestjs/common';
import {
  APPROXIMATE_ROOM_BOUNDS,
  ApproximateSceneRequest,
  type ApproximateSceneFailure,
  type ApproximateSceneResult,
  type WorkspaceReading,
  type WorkspaceSceneProject,
  applyReadingEdits,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import { FromPhotoError, approximateSceneFromPhoto } from '@tatva/design';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { DB } from '../../infra/infra.module';
import { DesignService } from '../design/design.service';
import { FeatureFlagsService } from '../settings/feature-flags.service';

const invalid = (reason: ApproximateSceneFailure, details: Record<string, unknown> = {}) =>
  new ApiError('WORKSPACE_SCENE_INVALID', { reason, ...details });

/**
 * The 422 size checks run on the raw body before the schema, so a missing or out-of-range size is
 * `dimensions_required` or `dimensions_out_of_range` rather than a generic 400.
 */
export function checkRawDimensions(body: unknown): void {
  const dims =
    body && typeof body === 'object' ? (body as { dimensions?: unknown }).dimensions : undefined;
  if (!dims || typeof dims !== 'object') throw invalid('dimensions_required');
  for (const key of ['width_mm', 'depth_mm', 'ceiling_height_mm'] as const) {
    const v = (dims as Record<string, unknown>)[key];
    if (v === undefined || v === null || v === '') throw invalid('dimensions_required');
    const b = APPROXIMATE_ROOM_BOUNDS[key];
    if (typeof v !== 'number' || !Number.isInteger(v) || v < b.min || v > b.max) {
      throw invalid('dimensions_out_of_range', { field: key });
    }
  }
}

/**
 * ARD 11: "Make an approximate room" (`POST /workspace/projects/:id/scene`). Code over the stored
 * reading and the member's own input: no provider call, no file or photo copied into the scene.
 * Sizes come only from the body (never from the reading text, depth or masks).
 */
@Injectable()
export class WorkspaceSceneService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly features: FeatureFlagsService,
    private readonly design: DesignService,
  ) {}

  /** `on` when `ai_workspace_scene` resolves on (it requires `ai_workspace` and `design_canvas`). */
  async state(): Promise<'on' | 'off'> {
    return (await this.features.isOn('ai_workspace_scene')) ? 'on' : 'off';
  }

  /** 404 unless the flag (and the flags it requires) is on. */
  assertOn(): Promise<void> {
    return this.features.assertOn('ai_workspace_scene');
  }

  /** Room designer projects made from this workspace project, newest first. */
  async list(userId: string, projectId: string): Promise<WorkspaceSceneProject[]> {
    const rows = await this.db.sql<
      { id: string; title: string; created_at: Date | string; readiness: string | null }[]
    >`
      SELECT p.id, p.title, p.created_at, v.readiness
        FROM design_projects p
        LEFT JOIN design_versions v ON v.project_id = p.id AND v.version = p.current_version
       WHERE p.source_workspace_project_id = ${projectId} AND p.owner_user_id = ${userId}
         AND p.kind = 'design' AND p.deleted_at IS NULL
       ORDER BY p.created_at DESC, p.id DESC
       LIMIT 20`;
    return rows.map((r) => ({
      id: r.id,
      title: r.title,
      created_at: (r.created_at instanceof Date
        ? r.created_at
        : new Date(r.created_at)
      ).toISOString(),
      readiness: (r.readiness as WorkspaceSceneProject['readiness']) ?? null,
    }));
  }

  /**
   * The caller has checked the flag and the owner. Order here: sizes (422), body (400), version of
   * this project (404), a done v3 reading (422 `analysis_required`), the scene (422), then the
   * project through `DesignService.createApproximate`.
   */
  async create(
    actor: UserActor,
    projectId: string,
    rawBody: unknown,
    reading: () => Promise<WorkspaceReading | null>,
  ): Promise<ApproximateSceneResult> {
    checkRawDimensions(rawBody);
    const body = new ZodPipe(ApproximateSceneRequest).transform(rawBody ?? {});
    if (body.source_version_id !== null) {
      const [version] = await this.db.sql<{ id: string }[]>`
        SELECT id FROM redesign_versions WHERE id = ${body.source_version_id} AND project_id = ${projectId}`;
      if (!version) throw new ApiError('NOT_FOUND');
    }
    const r = await reading();
    if (!r || r.status !== 'done' || r.version !== 3 || !r.v3 || r.refusal) {
      throw invalid('analysis_required');
    }
    // The reading as the member sees it (their corrections applied); only words and positions are used.
    const v3 = applyReadingEdits(r.v3, r.edits);
    let built: ReturnType<typeof approximateSceneFromPhoto>;
    try {
      built = approximateSceneFromPhoto(v3, body);
    } catch (e) {
      if (e instanceof FromPhotoError) throw invalid(e.code, e.details);
      throw e;
    }
    const created = await this.design.createApproximate(actor, {
      title: body.name,
      roomType: body.room_type,
      scene: built.scene,
      sourceWorkspaceProjectId: projectId,
    });
    return {
      design_project_id: created.id,
      readiness: created.readiness,
      placed: built.placed,
      not_placed: built.not_placed,
      labels: { approximate: true },
    };
  }
}
