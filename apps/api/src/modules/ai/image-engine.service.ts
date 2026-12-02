import { Inject, Injectable } from '@nestjs/common';
import type {
  AiCapability,
  AiImageRun,
  AiRunErrorCode,
  AiRunStatus,
  EnhanceBody,
  ConceptCategory,
  FeatureFlagId,
  ImageConceptBody,
  ImageGenerateBody,
  ImageResultLabel,
  OutpaintBody,
  UpscaleBody,
  VariationsCreate,
  WorkspaceEditCreate,
  WorkspaceEditView,
} from '@tatva/contracts';
import {
  SPATIAL_PLAN_PROMPT_VERSION,
  WORKFLOWS,
  compileConceptInstruction,
  compileSpatialConceptInstruction,
  conceptDomains,
  conceptPromptVersion,
  type SpatialConceptBrief,
} from '@tatva/ai';
import { activeInstructionRules, type DbHandle } from '@tatva/db';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { DB } from '../../infra/infra.module';
import { projectAccess } from '../projects/project-access';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { AiGatewayService } from './gateway.service';

const iso = (v: string | Date) => new Date(v).toISOString().replace(/\.\d{3}Z$/, '.000Z');
const json = <T>(v: unknown): T | null =>
  typeof v === 'string' ? (JSON.parse(v) as T) : (v as T | null);

/** One percent: a mask drawn on a smaller copy of the picture still matches its shape. */
const SHAPE_TOLERANCE = 0.01;

interface EditRow {
  id: string;
  project_id: string;
  base_version_id: string;
  kind: WorkspaceEditView['kind'];
  scope: WorkspaceEditView['scope'];
  status: WorkspaceEditView['status'];
  run_id: string | null;
  result_version_id: string | null;
  failure_code: string | null;
  created_at: string | Date;
  output: unknown;
}

/**
 * G-11 (API_PLAN section 4): the image engine routes. Each checks its `features.image_*` flag (404
 * FEATURE_OFF), then the gateway's preflight (503 AI_DISABLED with `not_set_up` when no adapter is
 * set up here, the kill switch, consent), ownership (a version, an output, a mask that is not the
 * caller's answers 404), and an optional spine project the caller can edit (`projectAccess`). The
 * gateway prices the run against the envelope and `ai.limits` before the row exists.
 */
@Injectable()
export class ImageEngineService {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly gateway: AiGatewayService,
    private readonly features: FeatureFlagsService,
  ) {}

  private async on(flag: FeatureFlagId): Promise<void> {
    if (!(await this.features.isOn(flag))) throw new ApiError('FEATURE_OFF');
  }

  private async project(actor: UserActor, id: string | undefined): Promise<string | null> {
    if (!id) return null;
    const head = await projectAccess(this.db.db, actor.userId, id, 'edit');
    if (head.archived) throw new ApiError('PROJECT_ARCHIVED');
    return head.id;
  }

  private async view(editId: string): Promise<WorkspaceEditView> {
    const [r] = await this.db.sql<EditRow[]>`
      SELECT e.id, e.project_id, e.base_version_id, e.kind, e.scope, e.status, e.run_id, e.result_version_id,
             e.failure_code, e.created_at, r.output
        FROM workspace_edits e LEFT JOIN ai_runs r ON r.id = e.run_id
       WHERE e.id = ${editId}`;
    if (!r) throw new ApiError('NOT_FOUND');
    const notes = json<{ notes?: string[] }>(r.output)?.notes ?? [];
    return {
      id: r.id,
      project_id: r.project_id,
      base_version_id: r.base_version_id,
      kind: r.kind,
      scope: r.scope,
      status: r.status,
      run_id: r.run_id,
      result_version_id: r.result_version_id,
      failure_code: r.failure_code,
      notes,
      created_at: iso(r.created_at),
    };
  }

  /** `POST /workspace/projects/{id}/masked-edits` (G-11; ARD 09 owns `/edits`): a masked (or whole) edit of a version. */
  async createEdit(
    actor: UserActor,
    projectId: string,
    body: WorkspaceEditCreate,
    key: string | undefined,
  ): Promise<{ edit: WorkspaceEditView; replayed: boolean }> {
    await this.on('image_edit');
    await this.gateway.preflight(actor, 'room_edit');
    if (!key || !/^[0-9a-f-]{36}$/i.test(key)) throw new ApiError('IDEMPOTENCY_KEY_REQUIRED');
    const [version] = await this.db.sql<
      { id: string; file_id: string; width: number; height: number }[]
    >`
      SELECT v.id, v.file_id, f.width, f.height
        FROM redesign_versions v
        JOIN design_projects p ON p.id = v.project_id AND p.owner_user_id = ${actor.userId} AND p.deleted_at IS NULL
        JOIN files f ON f.id = v.file_id AND f.deleted_at IS NULL
       WHERE v.id = ${body.base_version_id} AND v.project_id = ${projectId}`;
    if (!version) throw new ApiError('NOT_FOUND');
    if (body.mask_file_id) {
      const [mask] = await this.db.sql<
        {
          scan_status: string;
          width: number | null;
          height: number | null;
          refused: string | null;
        }[]
      >`
        SELECT scan_status::text AS scan_status, width, height, variants_meta ->> 'mask_refused' AS refused
          FROM files
         WHERE id = ${body.mask_file_id} AND owner_user_id = ${actor.userId} AND purpose = 'ai_mask' AND deleted_at IS NULL`;
      if (!mask) throw new ApiError('NOT_FOUND');
      if (mask.refused === 'MASK_EMPTY' || mask.refused === 'MASK_FULL')
        throw new ApiError(mask.refused);
      if (mask.scan_status !== 'clean' || !mask.width || !mask.height)
        throw new ApiError('VALIDATION_FAILED', {
          issues: [{ path: '$.mask_file_id', rule: 'mask_not_ready' }],
        });
      const a = mask.width / mask.height;
      const b = version.width / version.height;
      if (Math.abs(a - b) / b > SHAPE_TOLERANCE) throw new ApiError('MASK_SIZE');
    }
    const homeProject = await this.project(actor, body.home_project_id);
    const replay = await this.db.sql<{ id: string }[]>`
      SELECT e.id FROM workspace_edits e JOIN ai_runs r ON r.id = e.run_id
       WHERE e.user_id = ${actor.userId} AND r.nonce = ${key} LIMIT 1`;
    if (replay[0]) return { edit: await this.view(replay[0].id), replayed: true };
    const [edit] = await this.db.sql<{ id: string }[]>`
      INSERT INTO workspace_edits (project_id, user_id, base_version_id, mask_file_id, kind, scope, instruction)
      VALUES (${projectId}, ${actor.userId}, ${version.id}, ${body.mask_file_id ?? null}, ${body.kind}, ${body.scope}, ${body.instruction})
      RETURNING id`;
    try {
      const run = await this.gateway.createRun(actor, {
        capability: 'room_edit',
        inputFileIds: [version.file_id],
        params: {
          engine: 'g11',
          instruction: body.instruction,
          edit_id: edit!.id,
          base_version_id: version.id,
          kind: body.kind,
          scope: body.scope,
          concepts: 1,
        },
        nonce: key,
        projectId: homeProject,
        negativePrompt: body.negative ?? null,
        maskFileId: body.mask_file_id ?? null,
      });
      await this.db.sql`UPDATE workspace_edits SET run_id = ${run.runId} WHERE id = ${edit!.id}`;
      return { edit: await this.view(edit!.id), replayed: run.replayed };
    } catch (err) {
      // Refused before the run existed (limit, envelope, consent): the edit says so and keeps no run.
      const code = err instanceof ApiError ? err.code : 'INTERNAL';
      await this.db
        .sql`UPDATE workspace_edits SET status = 'refused', failure_code = ${code.slice(0, 64)} WHERE id = ${edit!.id}`;
      throw err;
    }
  }

  async getEdit(actor: UserActor, projectId: string, editId: string): Promise<WorkspaceEditView> {
    await this.on('image_edit');
    const [own] = await this.db.sql<{ id: string }[]>`
      SELECT id FROM workspace_edits WHERE id = ${editId} AND project_id = ${projectId} AND user_id = ${actor.userId}`;
    if (!own) throw new ApiError('NOT_FOUND');
    return this.view(editId);
  }

  /**
   * The picture the next run reads: an output the caller owns (through its run), or (G-12, so the
   * Studio can act on any version, the original included) one of the caller's own versions.
   */
  private async output(actor: UserActor, outputId: string): Promise<{ file_id: string }> {
    const [o] = await this.db.sql<{ file_id: string }[]>`
      SELECT o.file_id FROM ai_run_outputs o JOIN ai_runs r ON r.id = o.run_id
        JOIN files f ON f.id = o.file_id AND f.deleted_at IS NULL
       WHERE o.id = ${outputId} AND r.user_id = ${actor.userId} AND r.deleted_at IS NULL
      UNION ALL
      SELECT v.file_id FROM redesign_versions v
        JOIN design_projects p ON p.id = v.project_id AND p.owner_user_id = ${actor.userId} AND p.deleted_at IS NULL
        JOIN files f ON f.id = v.file_id AND f.deleted_at IS NULL
       WHERE v.id = ${outputId}
      LIMIT 1`;
    if (!o) throw new ApiError('NOT_FOUND');
    return o;
  }

  private async start(
    actor: UserActor,
    cap: AiCapability,
    input: {
      inputFileIds: string[];
      params: Record<string, unknown>;
      key: string | undefined;
      homeProjectId?: string;
      negative?: string;
      parentRunId?: string;
    },
  ): Promise<{ run: AiImageRun; replayed: boolean }> {
    if (!input.key || !/^[0-9a-f-]{36}$/i.test(input.key))
      throw new ApiError('IDEMPOTENCY_KEY_REQUIRED');
    const projectId = await this.project(actor, input.homeProjectId);
    const run = await this.gateway.createRun(actor, {
      capability: cap,
      inputFileIds: input.inputFileIds,
      params: input.params,
      nonce: input.key,
      projectId,
      negativePrompt: input.negative ?? null,
      ...(input.parentRunId ? { parentRunId: input.parentRunId } : {}),
    });
    return { run: await this.read(actor, run.runId), replayed: run.replayed };
  }

  async generate(actor: UserActor, body: ImageGenerateBody, key: string | undefined) {
    await this.on('image_generate');
    await this.gateway.preflight(actor, 'image_generate');
    return this.start(actor, 'image_generate', {
      inputFileIds: [],
      params: {
        instruction: body.instruction,
        concepts: body.count,
        ...(body.aspect ? { aspect: body.aspect } : {}),
      },
      key,
      homeProjectId: body.home_project_id,
      negative: body.negative,
    });
  }

  /**
   * AI3-07 `POST /ai/images/concepts`: "Start from an idea". The same gates as `generate` (flag, then
   * the gateway's preflight); then the category's stored prompt (seed 102, read by exact version; a
   * missing row answers "not set up yet"), the active instruction rules of its domains, and the
   * brief compiled into the run's words. The brief and the prompt version are kept on the run.
   */
  async concept(actor: UserActor, body: ImageConceptBody, key: string | undefined) {
    await this.on('image_generate');
    await this.gateway.preflight(actor, 'image_generate');
    const category = body.brief.category;
    const version = conceptPromptVersion(category);
    const [prompt] = await this.db.sql<{ template: string }[]>`
      SELECT template FROM ai_prompts
       WHERE capability = 'image_generate'::ai_capability AND version = ${version}`;
    if (!prompt) throw new ApiError('AI_DISABLED', { reason: 'not_set_up' });
    const rules = await activeInstructionRules(this.db.sql, conceptDomains(category));
    const compiled = compileConceptInstruction({
      template: prompt.template,
      brief: body.brief,
      rules,
    });
    return this.start(actor, 'image_generate', {
      inputFileIds: [],
      params: {
        instruction: compiled.instruction,
        concepts: body.count,
        ...(body.aspect ? { aspect: body.aspect } : {}),
        concept: { category, brief: body.brief, prompt_version: version, rules: compiled.rules },
      },
      key,
      homeProjectId: body.home_project_id,
    });
  }

  /**
   * AI3-11: the optional concept of a room planned from typed sizes (`POST /workspace/spatial-plans`,
   * which has checked its own flag and built the scene). The same gates as `concept`: the
   * `image_generate` flag (404), the gateway's preflight, then the stored `spatial_plan.p1` row (read
   * by exact version; missing is "not set up"), the active instruction rules of the `spatial_plan`
   * workflow, and the room, layout words and brief compiled into the run's words.
   */
  async spatialConcept(
    actor: UserActor,
    input: {
      designProjectId: string;
      brief: SpatialConceptBrief;
      layout: readonly string[];
      count: number;
      aspect?: string;
      homeProjectId?: string;
    },
    key: string | undefined,
  ) {
    await this.on('image_generate');
    await this.gateway.preflight(actor, 'image_generate');
    const [prompt] = await this.db.sql<{ template: string }[]>`
      SELECT template FROM ai_prompts
       WHERE capability = 'image_generate'::ai_capability AND version = ${SPATIAL_PLAN_PROMPT_VERSION}`;
    if (!prompt) throw new ApiError('AI_DISABLED', { reason: 'not_set_up' });
    const rules = await activeInstructionRules(this.db.sql, WORKFLOWS.spatial_plan.domains);
    const compiled = compileSpatialConceptInstruction({
      template: prompt.template,
      brief: input.brief,
      layout: input.layout,
      rules,
    });
    return this.start(actor, 'image_generate', {
      inputFileIds: [],
      params: {
        instruction: compiled.instruction,
        concepts: input.count,
        ...(input.aspect ? { aspect: input.aspect } : {}),
        spatial_plan: {
          design_project_id: input.designProjectId,
          prompt_version: SPATIAL_PLAN_PROMPT_VERSION,
          layout_lines: compiled.layout,
          rules: compiled.rules,
        },
      },
      key,
      homeProjectId: input.homeProjectId,
    });
  }

  async outpaint(actor: UserActor, outputId: string, body: OutpaintBody, key: string | undefined) {
    await this.on('image_outpaint');
    await this.gateway.preflight(actor, 'image_outpaint');
    const o = await this.output(actor, outputId);
    return this.start(actor, 'image_outpaint', {
      inputFileIds: [o.file_id],
      params: {
        instruction: body.instruction ?? '',
        target_aspect: body.target_aspect,
        concepts: 1,
      },
      key,
      homeProjectId: body.home_project_id,
    });
  }

  async enhance(actor: UserActor, outputId: string, body: EnhanceBody, key: string | undefined) {
    await this.on('image_enhance');
    await this.gateway.preflight(actor, 'image_enhance');
    const o = await this.output(actor, outputId);
    return this.start(actor, 'image_enhance', {
      inputFileIds: [o.file_id],
      params: { tier: body.tier, concepts: 1 },
      key,
      homeProjectId: body.home_project_id,
    });
  }

  async upscale(actor: UserActor, outputId: string, body: UpscaleBody, key: string | undefined) {
    await this.on('image_upscale');
    await this.gateway.preflight(actor, 'image_upscale');
    const o = await this.output(actor, outputId);
    return this.start(actor, 'image_upscale', {
      inputFileIds: [o.file_id],
      params: { factor: body.factor, concepts: 1 },
      key,
      homeProjectId: body.home_project_id,
    });
  }

  /** `POST /workspace/projects/{id}/variations`: more takes on a version, a child of its run. */
  async variations(
    actor: UserActor,
    projectId: string,
    body: VariationsCreate,
    key: string | undefined,
  ) {
    await this.on('image_generate');
    await this.gateway.preflight(actor, 'room_redesign');
    const [v] = await this.db.sql<
      { file_id: string; run_id: string | null; instruction: string | null }[]
    >`
      SELECT v.file_id, v.run_id, r.params ->> 'instruction' AS instruction
        FROM redesign_versions v
        JOIN design_projects p ON p.id = v.project_id AND p.owner_user_id = ${actor.userId} AND p.deleted_at IS NULL
        LEFT JOIN ai_runs r ON r.id = v.run_id
       WHERE v.id = ${body.version_id} AND v.project_id = ${projectId}`;
    if (!v) throw new ApiError('NOT_FOUND');
    return this.start(actor, 'room_redesign', {
      inputFileIds: [v.file_id],
      params: {
        instruction: v.instruction ?? '',
        concepts: body.count,
        variations_of: body.version_id,
      },
      key,
      homeProjectId: body.home_project_id,
      ...(v.run_id ? { parentRunId: v.run_id } : {}),
    });
  }

  /** The caller's own image run with its outputs and labels. */
  async read(actor: UserActor, runId: string): Promise<AiImageRun> {
    const [r] = await this.db.sql<
      {
        id: string;
        capability: AiCapability;
        status: AiRunStatus;
        error_code: AiRunErrorCode | null;
        output: unknown;
        params: unknown;
        project_id: string | null;
        parent_run_id: string | null;
        created_at: string | Date;
      }[]
    >`
      SELECT id, capability::text AS capability, status::text AS status, error_code, output, params, project_id,
             parent_run_id, created_at
        FROM ai_runs WHERE id = ${runId} AND user_id = ${actor.userId} AND deleted_at IS NULL`;
    if (!r) throw new ApiError('NOT_FOUND');
    const outputs = await this.db.sql<
      { id: string; file_id: string | null; variant_index: number; seed_used: number | null }[]
    >`
      SELECT id, file_id, variant_index, seed_used FROM ai_run_outputs WHERE run_id = ${runId} ORDER BY variant_index`;
    const out = json<{ notes?: string[]; labels?: ImageResultLabel[] }>(r.output) ?? {};
    const params = json<Record<string, unknown>>(r.params) ?? {};
    const labels: ImageResultLabel[] =
      out.labels ??
      (r.capability === 'image_upscale'
        ? ['enlarged_no_detail']
        : r.capability === 'image_enhance' && params.tier === 'basic'
          ? ['adjusted_no_ai']
          : ['made_with_ai']);
    if (
      r.parent_run_id &&
      r.capability === 'room_redesign' &&
      outputs.every((o) => o.seed_used === null) &&
      !labels.includes('variations_not_reproducible')
    )
      labels.push('variations_not_reproducible');
    return {
      run_id: r.id,
      capability: r.capability,
      status: r.status,
      error_code: r.error_code,
      outputs: outputs.map((o) => ({
        output_id: o.id,
        file_id: o.file_id,
        variant_index: o.variant_index,
      })),
      labels,
      notes: out.notes ?? [],
      home_project_id: r.project_id,
      created_at: iso(r.created_at),
      ...(r.capability === 'image_generate'
        ? {
            // AI3-07: a picture from words has no design behind it.
            design_status: 'visual_concept' as const,
            ...(conceptOf(params) ? { concept_category: conceptOf(params)! } : {}),
          }
        : {}),
    };
  }
}

const CATEGORIES: readonly string[] = ['furniture', 'ceiling', 'wall', 'exterior'];

/** The category of a stored concept run, or null (an older or plain generate run). */
function conceptOf(params: Record<string, unknown>): ConceptCategory | null {
  const c = params.concept as { category?: unknown } | undefined;
  return typeof c?.category === 'string' && CATEGORIES.includes(c.category)
    ? (c.category as ConceptCategory)
    : null;
}
