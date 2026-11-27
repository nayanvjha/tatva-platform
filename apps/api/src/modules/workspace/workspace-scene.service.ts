import { Inject, Injectable } from '@nestjs/common';
import {
  APPROXIMATE_ROOM_BOUNDS,
  ApproximateSceneRequest,
  FromThisDesignQuery,
  GenerationSpec,
  type ApproximateSceneCheck,
  type ApproximateSceneFailure,
  type ApproximateSceneResult,
  type DesignSceneAny,
  type FromThisDesign,
  type RoomType,
  type WorkspaceReading,
  type WorkspaceSceneProject,
  type WorkspaceSceneSizes,
  type DesignOutputStatus,
  type MeasurementState,
  type WorkspaceDesignStatuses,
  applyReadingEdits,
  deriveDesignStatus,
  styleSpec,
} from '@tatva/contracts';
import type { DbHandle } from '@tatva/db';
import {
  FromPhotoError,
  approximateSceneFromPhoto,
  clearanceLines,
  conceptPieces,
  type ConceptPiece,
} from '@tatva/design';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { DB } from '../../infra/infra.module';
import { DesignService } from '../design/design.service';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { LiveRulesService } from '../rulebook/live-rules.service';

/** jsonb read through the raw client may arrive as text; this reads both. */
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

/** T2-7b: what the scene needs from one concept: its furniture words, style and preservation. */
export interface SceneConcept {
  lines: string[];
  styleSlug: string | null;
  /** Strict keeps the member's furniture, so a concept piece only fills a missing category. */
  strict: boolean;
}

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
    private readonly live: LiveRulesService,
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
    // T2-7b: the chosen concept (404 unless it is a live output of this member's project).
    const concept =
      body.source_output_id !== undefined
        ? await this.concept(actor.userId, projectId, body.source_output_id)
        : null;
    if (body.source_output_id !== undefined && !concept) throw new ApiError('NOT_FOUND');
    const r = await reading();
    if (!r || r.status !== 'done' || r.version !== 3 || !r.v3 || r.refusal) {
      throw invalid('analysis_required');
    }
    // The reading as the member sees it (their corrections applied); only words and positions are used.
    const v3 = applyReadingEdits(r.v3, r.edits);
    let built: ReturnType<typeof approximateSceneFromPhoto>;
    try {
      built = concept
        ? approximateSceneFromPhoto(v3, body, undefined, {
            pieces: piecesOf(concept, body.room_type),
            replace: !concept.strict,
          })
        : approximateSceneFromPhoto(v3, body);
    } catch (e) {
      if (e instanceof FromPhotoError) throw invalid(e.code, e.details);
      throw e;
    }
    const created = await this.design.createApproximate(actor, {
      title: body.name,
      roomType: body.room_type,
      scene: built.scene,
      sourceWorkspaceProjectId: projectId,
      sourceOutputId: concept ? body.source_output_id : null,
    });
    return {
      design_project_id: created.id,
      readiness: created.readiness,
      placed: built.placed,
      not_placed: built.not_placed,
      labels: { approximate: true },
    };
  }

  // ---- T2-7 -----------------------------------------------------------------------------------

  /**
   * T2-7b: one concept of this member's project (the same lookup as the design report): the
   * direction's furniture words, else the style's; null when the output is not theirs or is gone.
   */
  async concept(userId: string, projectId: string, outputId: string): Promise<SceneConcept | null> {
    const [row] = await this.db.sql<{ variant_index: number; spec: unknown }[]>`
      SELECT o.variant_index, s.spec
        FROM ai_run_outputs o
        JOIN room_redesigns r ON r.run_id = o.run_id
        JOIN ai_runs a ON a.id = o.run_id AND a.deleted_at IS NULL
        LEFT JOIN workspace_specs s ON s.id = a.spec_id
       WHERE o.id = ${outputId} AND r.project_id = ${projectId} AND r.user_id = ${userId}`;
    if (!row) return null;
    const parsed = GenerationSpec.safeParse(json(row.spec));
    const spec = parsed.success ? parsed.data : null;
    const index = Number(row.variant_index) || 0;
    const directions = spec?.directions ?? [];
    const direction = directions.find((d) => d.index === index + 1) ?? directions[index];
    const styleSlug = direction?.style_slug ?? spec?.style_slug ?? null;
    const lines = direction?.furniture_language?.length
      ? direction.furniture_language
      : (styleSpec(styleSlug)?.furniture_language ?? []);
    return { lines: [...lines], styleSlug, strict: spec?.preservation === 'strict' };
  }

  /** T2-7a: the sizes typed for the newest room made from this project (null before any). */
  async sizes(userId: string, projectId: string): Promise<WorkspaceSceneSizes> {
    const [row] = await this.db.sql<{ scene: unknown }[]>`
      SELECT v.scene
        FROM design_projects p
        JOIN design_versions v ON v.project_id = p.id AND v.version = p.current_version
       WHERE p.source_workspace_project_id = ${projectId} AND p.owner_user_id = ${userId}
         AND p.kind = 'design' AND p.deleted_at IS NULL
       ORDER BY p.created_at DESC, p.id DESC
       LIMIT 1`;
    const scene = json<DesignSceneAny>(row?.scene);
    const room = scene?.room;
    if (!room?.width || !room.depth || !room.ceiling_height) return { sizes: null };
    const confirmed = [room.width, room.depth, room.ceiling_height].every(
      (m) => m.state === 'site_verified',
    );
    return {
      sizes: {
        width_mm: room.width.value_mm,
        depth_mm: room.depth.value_mm,
        ceiling_height_mm: room.ceiling_height.value_mm,
        on_site_confirmed: confirmed,
      },
    };
  }

  /**
   * T2-7b and T2-7c: the concept's pieces in one room made from this project (placed while the
   * piece is still in the scene) and up to three clearance lines on the room as it is now.
   */
  async check(userId: string, projectId: string, designId: string): Promise<ApproximateSceneCheck> {
    const [row] = await this.db.sql<
      { source_output_id: string | null; room_type: string; scene: unknown }[]
    >`
      SELECT p.source_output_id, p.room_type, v.scene
        FROM design_projects p
        JOIN design_versions v ON v.project_id = p.id AND v.version = p.current_version
       WHERE p.id = ${designId} AND p.source_workspace_project_id = ${projectId}
         AND p.owner_user_id = ${userId} AND p.kind = 'design' AND p.deleted_at IS NULL`;
    const scene = json<DesignSceneAny>(row?.scene);
    if (!row || !scene) throw new ApiError('NOT_FOUND');
    const concept = row.source_output_id
      ? await this.concept(userId, projectId, row.source_output_id)
      : null;
    const ids = new Set(scene.objects.map((o) => o.id));
    const pieces = concept ? piecesOf(concept, row.room_type as RoomType) : [];
    // The rule's source text quotes its working figure, so only the rule id reaches the phone.
    const lines = clearanceLines(scene, this.live.base()).map(
      ({ source: _source, ...line }) => line,
    );
    const confirmed = [scene.room.width, scene.room.depth, scene.room.ceiling_height].every(
      (m) => m.state === 'site_verified',
    );
    return {
      design_project_id: designId,
      source_output_id: row.source_output_id,
      pieces: pieces.map((p) => ({
        ref: p.ref,
        words: p.phrase,
        category: p.category,
        state: ids.has(p.ref) ? 'placed' : 'not_placed',
        size: 'estimated',
      })),
      lines,
      labels: {
        estimate: !confirmed || lines.some((l) => l.estimate) || pieces.some((p) => ids.has(p.ref)),
      },
    };
  }

  /**
   * AI3-02: `GET /workspace/projects/:id/design-status`. Every made concept is a picture only
   * (`visual_concept`); every room made from this project gets `roomDesignStatus`. No approval or
   * validation record exists before AI3-10, so nothing here is above `dimensioned_design`.
   */
  async designStatuses(userId: string, projectId: string): Promise<WorkspaceDesignStatuses> {
    const concepts = await this.db.sql<{ id: string }[]>`
      SELECT o.id
        FROM ai_run_outputs o
        JOIN room_redesigns r ON r.run_id = o.run_id
        JOIN ai_runs a ON a.id = o.run_id AND a.deleted_at IS NULL
       WHERE r.project_id = ${projectId} AND r.user_id = ${userId} AND o.file_id IS NOT NULL
       ORDER BY a.created_at DESC, o.variant_index, o.id
       LIMIT 200`;
    const rooms = await this.db.sql<{ id: string; scene: unknown }[]>`
      SELECT p.id, v.scene
        FROM design_projects p
        LEFT JOIN design_versions v ON v.project_id = p.id AND v.version = p.current_version
       WHERE p.source_workspace_project_id = ${projectId} AND p.owner_user_id = ${userId}
         AND p.kind = 'design' AND p.deleted_at IS NULL
       ORDER BY p.created_at DESC, p.id DESC
       LIMIT 20`;
    return {
      concepts: concepts.map((c) => ({
        output_id: c.id,
        design_status: deriveDesignStatus({ hasDesign: false }),
      })),
      rooms: rooms.map((r) => ({
        design_project_id: r.id,
        design_status: roomDesignStatus(json<DesignSceneAny>(r.scene)),
      })),
    };
  }

  /**
   * T2-7d: the 3D rooms and moodboards made from the same concept as one board or one room. A
   * board knows its concept through its concept picture (`ai_design` item, T2-3b); a room through
   * `design_projects.source_output_id` (0087). 404 for anything not the caller's or not from a
   * concept (a board saved before T2-3b, or whose picture was held, has no link).
   */
  async fromDesign(userId: string, rawQuery: unknown): Promise<FromThisDesign> {
    const q = new ZodPipe(FromThisDesignQuery).transform(rawQuery ?? {});
    const [src] = q.board_id
      ? await this.db.sql<{ output_id: string | null }[]>`
          SELECT (SELECT i.ai_run_output_id FROM board_items i
                   WHERE i.board_id = b.id AND i.kind = 'ai_design' AND i.ai_run_output_id IS NOT NULL
                   ORDER BY i.sort_order, i.id LIMIT 1) AS output_id
            FROM boards b
           WHERE b.id = ${q.board_id} AND b.owner_user_id = ${userId} AND b.deleted_at IS NULL AND b.made_with_ai`
      : await this.db.sql<{ output_id: string | null }[]>`
          SELECT p.source_output_id AS output_id FROM design_projects p
           WHERE p.id = ${q.design_project_id!} AND p.owner_user_id = ${userId}
             AND p.kind = 'design' AND p.deleted_at IS NULL`;
    const outputId = src?.output_id ?? null;
    if (!outputId) throw new ApiError('NOT_FOUND');
    const [project] = await this.db.sql<{ id: string }[]>`
      SELECT w.id
        FROM ai_run_outputs o
        JOIN ai_runs a ON a.id = o.run_id AND a.deleted_at IS NULL AND a.user_id = ${userId}
        JOIN room_redesigns r ON r.run_id = o.run_id AND r.user_id = ${userId}
        JOIN design_projects w ON w.id = r.project_id AND w.kind = 'workspace' AND w.deleted_at IS NULL
                              AND w.owner_user_id = ${userId}
       WHERE o.id = ${outputId}`;
    if (!project) throw new ApiError('NOT_FOUND');
    const rooms = await this.db.sql<{ id: string; title: string }[]>`
      SELECT p.id, p.title FROM design_projects p
       WHERE p.source_output_id = ${outputId} AND p.owner_user_id = ${userId}
         AND p.kind = 'design' AND p.deleted_at IS NULL
       ORDER BY p.created_at DESC, p.id DESC
       LIMIT 20`;
    const boards = await this.db.sql<{ id: string; name: string }[]>`
      SELECT b.id, b.name FROM boards b
       WHERE b.owner_user_id = ${userId} AND b.deleted_at IS NULL AND b.made_with_ai
         AND EXISTS (SELECT 1 FROM board_items i WHERE i.board_id = b.id AND i.kind = 'ai_design'
                       AND i.ai_run_output_id = ${outputId})
       ORDER BY b.created_at DESC, b.id DESC
       LIMIT 20`;
    return {
      output_id: outputId,
      workspace_project_id: project.id,
      rooms: rooms.map((r) => ({ id: r.id, title: r.title })),
      moodboards: boards.map((b) => ({ id: b.id, name: b.name.slice(0, 80) })),
    };
  }
}

/**
 * AI3-02: the status of one room made from a concept. The room's sizes (width, depth, ceiling and
 * every opening width) carry their own state; a piece placed from the concept picture
 * (`concept-<n>`) has an estimated size, as `check` labels it. So a room is "Design with sizes"
 * only when every typed size is measured on site and no concept piece is in it.
 */
export function roomDesignStatus(scene: DesignSceneAny | null): DesignOutputStatus {
  if (!scene) return deriveDesignStatus({ hasDesign: true, sizes: [] });
  const room = scene.room;
  const sizes: MeasurementState[] = [room.width, room.depth, room.ceiling_height]
    .filter(Boolean)
    .map((m) => m.state);
  for (const o of room.openings ?? []) if (o.width) sizes.push(o.width.state);
  for (const o of scene.objects ?? []) if (/^concept-\d{1,2}$/.test(o.id)) sizes.push('estimated');
  return deriveDesignStatus({ hasDesign: true, sizes });
}

/** The concept's pieces for a room type (the same every time, so the check matches the scene). */
function piecesOf(concept: SceneConcept, roomType: RoomType): ConceptPiece[] {
  return conceptPieces(concept.lines, roomType, concept.styleSlug);
}
