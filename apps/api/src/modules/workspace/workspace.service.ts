import { createHash, randomUUID } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { INJECTION_RE, stripPii, type AiRegistry } from '@tatva/ai';
import {
  AiRunErrorCode,
  AiRunStatus,
  AiStage,
  CreateWorkspaceProject,
  GENERATION_SPEC_VERSION,
  GenerateConceptsRequest,
  GenerationSpec,
  RoomRedesignRequest,
  RoomType,
  TurnIntent,
  UpdateWorkspaceSettings,
  WORKSPACE_MAX_CONCEPTS,
  WORKSPACE_MAX_REFERENCES,
  WORKSPACE_PROMPT_MAX,
  WORKSPACE_ROOM_TYPE_LABELS,
  WorkspaceProjectListQuery,
  WorkspaceSettings,
  fromRoomType,
  resolveWorkspaceSettings,
  toRoomType,
  workspaceRoomTypeList,
  workspaceRunStage,
  type WorkspaceLimits,
  type WorkspaceProject,
  type WorkspaceProjectList,
  type WorkspaceProjectSummary,
  type WorkspaceReference,
  type WorkspaceRoomType,
  type WorkspaceRoomTypeList,
  type WorkspaceRun,
  type WorkspaceStyleList,
  type WorkspaceTurn,
  type WorkspaceUses,
} from '@tatva/contracts';
import { type DbHandle } from '@tatva/db';
import { sql as dsql } from 'drizzle-orm';
import type { TransactionSql } from 'postgres';
import type { ZodType } from 'zod';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { IdempotencyService } from '../../common/idempotency/idempotency.service';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { DB } from '../../infra/infra.module';
import { AiGatewayService } from '../ai/gateway.service';
import { RedesignVersionsService } from '../ai/redesign-versions.service';
import { RoomRedesignService } from '../ai/redesign.service';
import { AI_REGISTRY } from '../ai/registry.token';
import { RoomPhotosService } from '../ai/rooms.service';
import { iso, isoOrNull } from '../ai/sql-values';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { TaxonomyService } from '../taxonomy/taxonomy.service';
import { BRIDGE_COMPILER_VERSION, bridgeInstruction } from './bridge-instruction';
import {
  firstSetRedesign,
  listProjects,
  mainPhoto,
  ownProject,
  projectOutput,
  projectReferences,
  projectRuns,
  projectTurns,
  readingRoomType,
  redesignSource,
  runOutputs,
  setHoldingFile,
  type ProjectRow,
} from './workspace-sql';

const PAGE = 50;

/** jsonb read through the raw client may arrive as text (sql-values.ts); this reads both. */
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

function parseBody<T>(schema: ZodType<T>, body: unknown): T {
  return new ZodPipe(schema).transform(body ?? {});
}

function encodeCursor(at: string, id: string): string {
  return Buffer.from(JSON.stringify({ at, id })).toString('base64url');
}

function decodeCursor(raw: string | undefined): { at: string; id: string } | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as {
      at?: unknown;
      id?: unknown;
    };
    if (
      typeof v.at === 'string' &&
      !Number.isNaN(Date.parse(v.at)) &&
      typeof v.id === 'string' &&
      /^[0-9a-f-]{36}$/i.test(v.id)
    ) {
      return { at: v.at, id: v.id };
    }
  } catch {
    // fall through
  }
  throw new ApiError('INVALID_CURSOR');
}

/** The default title: "<room> redesign" with the room's label (04-COPY.md), else "Room redesign". */
function defaultTitle(room: WorkspaceRoomType): string {
  return room === 'auto' ? 'Room redesign' : `${WORKSPACE_ROOM_TYPE_LABELS[room]} redesign`;
}

function storedRoomType(value: string | null): RoomType | null {
  const parsed = RoomType.safeParse(value);
  return parsed.success ? parsed.data : null;
}

/**
 * ARD 03C: the AI Redesign workspace API (D-ARD-01, D-ARD-02). A workspace project is a
 * `design_projects` row with `kind = 'workspace'`; generation is a `room_redesign` run through the
 * existing redesign path (gateway, J-30, versions), with the instruction built by the compiler
 * version 1 bridge from a stored `GenerationSpec`. Every route checks `ai_workspace` first (404
 * while off), then the owner (404 for any miss), then the body.
 */
@Injectable()
export class WorkspaceService {
  private readonly logger = new Logger(WorkspaceService.name);

  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly features: FeatureFlagsService,
    private readonly settings: SettingsService,
    private readonly gateway: AiGatewayService,
    private readonly redesigns: RoomRedesignService,
    private readonly versions: RedesignVersionsService,
    private readonly rooms: RoomPhotosService,
    private readonly taxonomy: TaxonomyService,
    private readonly idempotency: IdempotencyService,
    @Inject(AI_REGISTRY) private readonly registry: AiRegistry,
  ) {}

  /** 404 unless `ai_workspace` is on; every route calls it first. */
  assertWorkspaceOn(): Promise<void> {
    return this.features.assertOn('ai_workspace');
  }

  private async own(actor: UserActor, projectId: string): Promise<ProjectRow> {
    const row = await ownProject(this.db.sql, actor.userId, projectId);
    if (!row) throw new ApiError('NOT_FOUND');
    return row;
  }

  // ---- reads -----------------------------------------------------------------------------------

  async list(actor: UserActor, rawQuery: unknown): Promise<WorkspaceProjectList> {
    await this.assertWorkspaceOn();
    const query = parseBody(WorkspaceProjectListQuery, rawQuery);
    const rows = await listProjects(
      this.db.sql,
      actor.userId,
      PAGE + 1,
      decodeCursor(query.before),
    );
    const page = rows.slice(0, PAGE);
    const last = page.at(-1);
    return {
      items: page.map((r) => this.summary(r)),
      next: rows.length > PAGE && last ? encodeCursor(last.activity_at, last.id) : null,
    };
  }

  async get(actor: UserActor, projectId: string): Promise<WorkspaceProject> {
    await this.assertWorkspaceOn();
    await this.own(actor, projectId);
    await this.db.sql`
      UPDATE design_projects SET last_opened_at = now() WHERE id = ${projectId}`;
    return this.payload(actor, await this.own(actor, projectId));
  }

  styles(): Promise<WorkspaceStyleList> {
    return this.taxonomy.activeStyles().then((list) => ({
      items: list.data.map((s) => ({ id: s.id, name: s.name, slug: s.slug })),
    }));
  }

  roomTypes(): WorkspaceRoomTypeList {
    return workspaceRoomTypeList();
  }

  // ---- writes ----------------------------------------------------------------------------------

  /**
   * `POST /workspace/projects`. From a saved room, from one own clean photo (a one-photo saved room
   * is made first, so generation always has a set), or from an earlier redesign (hand-off; a second
   * hand-off answers the same project with 200).
   */
  async create(
    actor: UserActor,
    rawBody: unknown,
    key: string | undefined,
  ): Promise<{ status: number; project: WorkspaceProject }> {
    await this.assertWorkspaceOn();
    const body = parseBody(CreateWorkspaceProject, rawBody);
    if (body.from_redesign_run_id)
      return this.handOff(actor, body.from_redesign_run_id, body.title);

    let setId: string;
    if (body.source_photo_set_id) {
      // Owner check (404) and the room_upload switch, through the saved-room service.
      setId = (await this.rooms.get(actor, body.source_photo_set_id)).id;
    } else {
      const fileId = body.source_file_id!;
      const [file] = await this.db.sql<{ id: string }[]>`
        SELECT id FROM files
         WHERE id = ${fileId} AND owner_user_id = ${actor.userId} AND purpose = 'ai_input'
           AND scan_status = 'clean' AND deleted_at IS NULL`;
      if (!file) throw new ApiError('NOT_FOUND');
      // A photo is in one saved room at most: reuse it, so a retried request makes no second room.
      setId =
        (await setHoldingFile(this.db.sql, actor.userId, fileId)) ??
        (await this.rooms.create(actor, { file_ids: [fileId] })).id;
    }
    const sourceFileId = await mainPhoto(this.db.sql, setId);
    if (!sourceFileId) throw new ApiError('NOT_FOUND');
    const reading = storedRoomType(await readingRoomType(this.db.sql, setId));
    const roomType: RoomType = reading ?? 'other';
    const title = body.title ?? defaultTitle(fromRoomType(roomType));

    const result = await this.db.db.transaction((tx) =>
      this.idempotency.run(
        tx,
        { userId: actor.userId, scope: 'POST /workspace/projects', key, body },
        async () => {
          const rows = (await tx.execute(dsql`
            INSERT INTO design_projects (owner_user_id, title, room_type, kind, workspace_settings,
                                         source_photo_set_id, source_file_id, last_opened_at)
            VALUES (${actor.userId}, ${title}, ${roomType}::room_type, 'workspace', '{}'::jsonb,
                    ${setId}, ${sourceFileId}, now())
            RETURNING id`)) as unknown as { id: string }[];
          const id = rows[0]!.id;
          return { status: 201, resourceType: 'workspace_project', resourceId: id, body: id };
        },
        (_type, id) => Promise.resolve(id),
      ),
    );
    return {
      status: result.status,
      project: await this.payload(actor, await this.own(actor, result.body)),
    };
  }

  private async handOff(
    actor: UserActor,
    runId: string,
    title: string | undefined,
  ): Promise<{ status: number; project: WorkspaceProject }> {
    const source = await redesignSource(this.db.sql, actor.userId, runId);
    if (!source) throw new ApiError('NOT_FOUND');
    if (source.kind !== 'workspace') {
      // A revision has no saved room of its own: the project's first redesign from a room has it.
      const root = source.set_id
        ? { set_id: source.set_id, source_file_id: source.source_file_id }
        : await firstSetRedesign(this.db.sql, source.project_id);
      const settings = this.settingsFromRequest(json(source.request));
      const updated = await this.db.sql<{ id: string }[]>`
        UPDATE design_projects
           SET kind = 'workspace', source_photo_set_id = ${root?.set_id ?? null},
               source_file_id = ${root?.source_file_id ?? null},
               workspace_settings = ${JSON.stringify(settings)}::jsonb,
               title = coalesce(${title ?? null}, title),
               last_opened_at = now(), updated_at = now()
         WHERE id = ${source.project_id} AND owner_user_id = ${actor.userId} AND kind <> 'workspace'
        RETURNING id`;
      if (updated.length > 0) {
        return {
          status: 201,
          project: await this.payload(actor, await this.own(actor, source.project_id)),
        };
      }
    }
    // Already a workspace project (this hand-off ran before): the same project, 200.
    return {
      status: 200,
      project: await this.payload(actor, await this.own(actor, source.project_id)),
    };
  }

  /** A redesign's stored request as a settings draft (only what maps exactly). */
  private settingsFromRequest(request: unknown): WorkspaceSettings {
    const parsed = RoomRedesignRequest.safeParse(request);
    if (!parsed.success) return {};
    const r = parsed.data;
    const draft: WorkspaceSettings = {
      preservation: r.budget === 'makeover' ? 'flexible' : 'strict',
      concepts: Math.min(Math.max(r.variations, 1), WORKSPACE_MAX_CONCEPTS),
      ...(r.style_id ? { style_id: r.style_id } : {}),
      ...(r.description ? { prompt: r.description } : {}),
    };
    const checked = WorkspaceSettings.safeParse(draft);
    return checked.success ? checked.data : {};
  }

  async update(actor: UserActor, projectId: string, rawBody: unknown): Promise<WorkspaceProject> {
    await this.assertWorkspaceOn();
    await this.own(actor, projectId);
    const body = parseBody(UpdateWorkspaceSettings, rawBody);
    if (body.settings) await this.checkDraft(body.settings, body.settings.concepts);
    await this.db.sql.begin(async (tx) => {
      if (body.title !== undefined) {
        await tx`UPDATE design_projects SET title = ${body.title}, updated_at = now() WHERE id = ${projectId}`;
      }
      if (body.settings) await this.saveDraft(tx, projectId, body.settings);
    });
    return this.payload(actor, await this.own(actor, projectId));
  }

  async remove(actor: UserActor, projectId: string): Promise<void> {
    await this.assertWorkspaceOn();
    await this.own(actor, projectId);
    // Soft delete; runs and files follow the retention rules (03A, D-ARD-04).
    await this.db.sql`
      UPDATE design_projects SET deleted_at = now(), updated_at = now()
       WHERE id = ${projectId} AND owner_user_id = ${actor.userId} AND deleted_at IS NULL`;
  }

  /**
   * `POST /workspace/projects/:id/generations`. Order: flag (404), owner (404), body (400), the
   * gateway's refusals (503, 403) before any write, the concepts cap (400), then the spec row, the
   * run (dedupe, quota 429, envelope 503, active run 409) and the redesign row.
   */
  async generate(
    actor: UserActor,
    projectId: string,
    rawBody: unknown,
  ): Promise<{ run: WorkspaceRun; replayed: boolean }> {
    await this.assertWorkspaceOn();
    const project = await this.own(actor, projectId);
    const body = parseBody(GenerateConceptsRequest, rawBody);
    await this.gateway.preflight(actor, 'room_redesign');
    await this.checkDraft(body.settings, body.concepts);
    if (!project.source_photo_set_id) {
      throw new ApiError('VALIDATION_FAILED', {
        issues: [{ path: '$.source_photo_set_id', rule: 'no_photo' }],
      });
    }
    await this.db.sql.begin((tx) => this.saveDraft(tx, projectId, body.settings));

    const resolved = resolveWorkspaceSettings(body.settings);
    // Personal details are stripped before the spec is stored or sent (as the gateway does).
    const promptText = stripPii(resolved.prompt_text).text;
    let styleName: string | null = null;
    if (resolved.style_id) {
      const [style] = await this.db.sql<{ name: string }[]>`
        SELECT name FROM styles WHERE id = ${resolved.style_id} AND status = 'active'`;
      if (!style) {
        throw new ApiError('VALIDATION_FAILED', {
          issues: [{ path: '$.settings.style_id', rule: 'unknown_style' }],
        });
      }
      styleName = style.name;
    }
    const content = {
      ...resolved,
      prompt_text: promptText,
      concepts: body.concepts,
      // References arrive with P08; until then a draft's references are not sent.
      references: [],
    };
    // A double press with the same settings dedupes; Try again (`regenerate`) is always new.
    const nonce = body.regenerate
      ? randomUUID()
      : createHash('sha256')
          .update(JSON.stringify(sortKeys(content)))
          .digest('hex');
    const spec = GenerationSpec.parse({
      spec_version: GENERATION_SPEC_VERSION,
      ...content,
      directions: [],
      nonce,
      flags: { injection_suspected: INJECTION_RE.test(promptText) },
    });
    const bridge = bridgeInstruction(spec, styleName);
    const instructionHash = createHash('sha256').update(bridge.instruction).digest('hex');
    const promptVersion = await this.gateway.promptVersion('room_redesign');
    const [specRow] = await this.db.sql<{ id: string }[]>`
      INSERT INTO workspace_specs (project_id, user_id, spec, compiler_version, prompt_version, instruction_hash)
      VALUES (${projectId}, ${actor.userId}, ${JSON.stringify(spec)}::jsonb, ${BRIDGE_COMPILER_VERSION},
              ${promptVersion}, ${instructionHash})
      RETURNING id`;
    const specId = specRow!.id;

    let started: Awaited<ReturnType<RoomRedesignService['startForWorkspace']>>;
    try {
      started = await this.redesigns.startForWorkspace(actor, {
        projectId,
        setId: project.source_photo_set_id,
        instruction: bridge.instruction,
        choices: {
          description: promptText,
          style_id: spec.style_id,
          style_name: styleName,
          budget: bridge.budget,
          keep: bridge.keep,
        },
        concepts: spec.concepts,
        specId,
        nonce,
        seed: spec.seed,
        instructionHash,
      });
    } catch (err) {
      await this.db.sql`DELETE FROM workspace_specs WHERE id = ${specId}`;
      throw err;
    }
    // A replay answers the earlier run, which points at its own spec.
    if (started.replayed) await this.db.sql`DELETE FROM workspace_specs WHERE id = ${specId}`;
    const runId = started.redesign.run.id;
    this.logger.log(
      JSON.stringify({
        event: 'workspace.generation',
        project_id: projectId,
        run_id: runId,
        spec_id: started.replayed ? null : specId,
        concepts: spec.concepts,
        replayed: started.replayed,
      }),
    );
    const run = (await this.runs(projectId, [runId]))[0];
    if (!run) throw new ApiError('NOT_FOUND');
    return { run, replayed: started.replayed };
  }

  /** `POST /workspace/projects/:id/versions/:versionId/keep`: the version id is a concept output id. */
  async keep(actor: UserActor, projectId: string, outputId: string): Promise<WorkspaceProject> {
    await this.assertWorkspaceOn();
    await this.own(actor, projectId);
    const output = await projectOutput(this.db.sql, actor.userId, projectId, outputId);
    if (!output?.file_id) throw new ApiError('NOT_FOUND');
    await this.redesigns.keep(actor, output.run_id, output.file_id);
    return this.payload(actor, await this.own(actor, projectId));
  }

  // ---- helpers ---------------------------------------------------------------------------------

  private async limits(): Promise<WorkspaceLimits> {
    const stored = await this.settings.getOptional(
      SETTING.aiWorkspace.key,
      SETTING.aiWorkspace.schema,
    );
    return {
      max_concepts: stored?.max_concepts ?? WORKSPACE_MAX_CONCEPTS,
      prompt_max_chars: stored?.prompt_max_chars ?? WORKSPACE_PROMPT_MAX,
      max_references: stored?.max_references ?? WORKSPACE_MAX_REFERENCES,
    };
  }

  /** The stored limits (`ai.workspace`) on top of the contract's own. */
  private async checkDraft(settings: WorkspaceSettings, concepts: number | undefined) {
    const limits = await this.limits();
    const issues: { path: string; rule: string; max: number }[] = [];
    if (concepts !== undefined && concepts > limits.max_concepts) {
      issues.push({ path: '$.concepts', rule: 'max_concepts', max: limits.max_concepts });
    }
    if ((settings.prompt ?? '').length > limits.prompt_max_chars) {
      issues.push({ path: '$.settings.prompt', rule: 'too_long', max: limits.prompt_max_chars });
    }
    if ((settings.references ?? []).length > limits.max_references) {
      issues.push({ path: '$.settings.references', rule: 'too_many', max: limits.max_references });
    }
    if (issues.length > 0) throw new ApiError('VALIDATION_FAILED', { issues });
  }

  /** Replaces the draft whole; the project's room type follows the draft's (nearest stored value). */
  private async saveDraft(
    tx: TransactionSql,
    projectId: string,
    settings: WorkspaceSettings,
  ): Promise<void> {
    await tx`
      UPDATE design_projects SET workspace_settings = ${JSON.stringify(settings)}::jsonb, updated_at = now()
       WHERE id = ${projectId}`;
    if (settings.room_type && settings.room_type !== 'auto') {
      await tx`
        UPDATE design_projects SET room_type = ${toRoomType(settings.room_type)}::room_type
         WHERE id = ${projectId}`;
    }
  }

  private draft(row: ProjectRow): WorkspaceSettings {
    const parsed = WorkspaceSettings.safeParse(json(row.workspace_settings) ?? {});
    return parsed.success ? parsed.data : {};
  }

  private summary(row: ProjectRow): WorkspaceProjectSummary {
    const stored = storedRoomType(row.room_type) ?? 'other';
    return {
      id: row.id,
      title: row.title,
      room_type: this.draft(row).room_type ?? fromRoomType(stored),
      thumbnail_file_id: row.thumbnail_file_id,
      current_version_id: row.current_version_id,
      updated_at: iso(row.updated_at),
      last_opened_at: isoOrNull(row.last_opened_at),
      active_run: row.active_run,
    };
  }

  /** Whether the image adapter on the `room_redesign` route applies a seed (03B features). */
  private async seedSupported(): Promise<boolean> {
    try {
      const [routes, providers] = await Promise.all([
        this.settings.get(SETTING.aiRoutes.key, SETTING.aiRoutes.schema),
        this.settings.get(SETTING.aiProviders.key, SETTING.aiProviders.schema),
      ]);
      return this.registry.resolve('room_redesign', routes, providers).primary.features.seed;
    } catch {
      return false;
    }
  }

  private async runs(projectId: string, only?: string[]): Promise<WorkspaceRun[]> {
    const rows = (await projectRuns(this.db.sql, projectId)).filter(
      (r) => !only || only.includes(r.id),
    );
    const outputs = await runOutputs(
      this.db.sql,
      rows.map((r) => r.id),
    );
    const seedSupported = rows.some((r) => r.seed !== null) ? await this.seedSupported() : false;
    return rows.map((r) => {
      const progress = json<Record<string, unknown>>(r.progress) ?? {};
      const output = json<Record<string, unknown>>(r.output) ?? {};
      const mine = outputs.filter((o) => o.run_id === r.id);
      const status = AiRunStatus.parse(r.status);
      const stage = AiStage.safeParse(progress.stage);
      const seed = r.seed === null ? null : Number(r.seed);
      const notes = Array.isArray(output.notes) ? (output.notes as unknown[]) : [];
      const code = AiRunErrorCode.safeParse(r.error_code);
      const whole = (v: unknown) => (Number.isInteger(v) && Number(v) >= 1 ? Number(v) : null);
      return {
        run_id: r.id,
        status,
        stage: workspaceRunStage(status, stage.success ? stage.data : undefined, mine.length),
        concept: whole(progress.concept),
        of: whole(progress.of),
        error_code: code.success ? code.data : null,
        use_returned: progress.use_returned === true,
        concepts: mine.map((o) => ({
          output_id: o.id,
          file_id: o.file_id,
          concept_label: o.concept_label,
          kept: o.kept,
        })),
        spec_id: r.spec_id,
        seed,
        seed_applied:
          seed === null
            ? null
            : notes.includes('seed_unsupported')
              ? false
              : mine.some((o) => o.seed_used !== null)
                ? true
                : seedSupported,
        created_at: iso(r.created_at),
      };
    });
  }

  private async uses(actor: UserActor): Promise<WorkspaceUses> {
    const [status, limits] = await Promise.all([
      this.gateway.capabilityStatus(actor, 'room_redesign'),
      this.settings.getOptional(SETTING.aiLimits.key, SETTING.aiLimits.schema),
    ]);
    const limit = limits?.room_redesign;
    if (!limit || status.remaining === undefined) return {};
    return {
      remaining: status.remaining,
      limit: limit.count,
      ...(status.reset_at ? { reset_at: status.reset_at } : {}),
      period_days: limit.period_days,
    };
  }

  private async payload(actor: UserActor, row: ProjectRow): Promise<WorkspaceProject> {
    const [timeline, runs, references, turns, uses, limits, seedSupported] = await Promise.all([
      this.versions.listFor(actor.userId, row.id),
      this.runs(row.id),
      projectReferences(this.db.sql, row.id),
      projectTurns(this.db.sql, row.id),
      this.uses(actor),
      this.limits(),
      this.seedSupported(),
    ]);
    return {
      ...this.summary(row),
      settings: this.draft(row),
      source_photo_set_id: row.source_photo_set_id,
      source_file_id: row.source_file_id,
      versions: timeline.items,
      runs,
      references: references.map((r): WorkspaceReference => ({
        id: r.id,
        file_id: r.file_id,
        role: r.role as WorkspaceReference['role'],
        status: r.analysis_status as WorkspaceReference['status'],
        analysis: json<Record<string, unknown>>(r.analysis),
        created_at: iso(r.created_at),
      })),
      turns: turns.map((t): WorkspaceTurn => {
        const intent = TurnIntent.safeParse(json(t.intent));
        const planned = json<unknown>(t.planned_changes);
        return {
          id: t.id,
          role: t.role as WorkspaceTurn['role'],
          text: t.text,
          intent: intent.success ? intent.data : null,
          planned_changes:
            Array.isArray(planned) && planned.every((p) => typeof p === 'string') ? planned : null,
          status: t.status as WorkspaceTurn['status'],
          run_id: t.run_id,
          created_at: iso(t.created_at),
        };
      }),
      uses,
      limits,
      seed_supported: seedSupported,
    };
  }
}

/** Canonical JSON input for the settings hash (keys sorted at every level). */
function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === 'object') {
    return Object.fromEntries(
      Object.keys(v)
        .sort()
        .map((k) => [k, sortKeys((v as Record<string, unknown>)[k])]),
    );
  }
  return v;
}
