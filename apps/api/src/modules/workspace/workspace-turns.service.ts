import { createHash } from 'node:crypto';
import { Inject, Injectable, Logger } from '@nestjs/common';
import { WORKSPACE_TURN_TOOLS_MARKER, stripPii, type AiRegistry, type JsonSchema } from '@tatva/ai';
import {
  AiProviderError,
  CHAT_CONTEXT_TURNS,
  ChatFigure,
  CreateTurnRequest,
  PROJECT_CHAT_MAX_MODEL_CALLS,
  PROJECT_CHAT_STEP_JSON_SCHEMA,
  ProjectChatStep,
  TURN_PAGE_MAX,
  TURN_STEP_JSON_SCHEMA,
  TurnAction,
  TurnIntent,
  TurnStep,
  WorkspaceSettings,
  WorkspaceTurnListQuery,
  type CreateTurnResponse,
  type DesignSceneAny,
  type GenerateConceptsRequest,
  type RedesignVersion,
  type StructuredRequest,
  type TurnControlsPatch,
  type WorkspaceProject,
  type WorkspaceReading,
  type WorkspaceTurn,
  type WorkspaceTurnList,
} from '@tatva/contracts';
import { searchKnowledge, type DbHandle } from '@tatva/db';
import type { Redis } from 'ioredis';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { DB, VALKEY } from '../../infra/infra.module';
import type { Sql } from 'postgres';
import { CapabilityOutputInvalid, CapabilityRun, estimateCall } from '../ai/call-capability';
import { AiGatewayService } from '../ai/gateway.service';
import { AI_REGISTRY } from '../ai/registry.token';
import { iso } from '../ai/sql-values';
import { WorkflowContextService } from '../ai/workflow-context.service';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { LiveRulesService } from '../rulebook/live-rules.service';
import type { ChatToolResult } from './chat-figures';
import { resultsLine, runChatTool, sceneConfirmed } from './chat-engine-tools';
import { createToolLoop, type ToolLoopState } from './chat-tools';
import { keepFromMessages, mergeKeep } from './keep-list';
import {
  MEMORY_FULL_REPLY,
  MEMORY_SAVED_REPLY,
  addMemory,
  approvedMemory,
  cleanMemoryText,
  rememberRequest,
} from './project-memory';
import { WorkspaceEditsService, segmentLabels } from './workspace-edits.service';
import {
  TURN_STRICTER,
  turnInjectionSuspected,
  turnUserText,
  workspaceTurn,
  type CallModel,
  type EditTarget,
  type ModelCall,
  type ToolFailure,
  type ToolResult,
  type TurnFacts,
  type WorkspaceTurnOutcome,
} from './workspace-turn';

/** The planning prompt row's version (seed 067). The service reads the active row. */
export const TURN_PROMPT_VERSION = 't1';
/**
 * RR-5: while `design_turn t2` (seed 079) is the active row, the context also names the original
 * photo, the current version's id and brief, What stays and the keep list, and the keep list goes to
 * the image step. With t1 active the context and the image steps are exactly as before.
 */
export const TURN_PROMPT_VERSION_T2 = 't2';
/**
 * AI3-06: while `design_turn t3` (seed 101) is the active row and `features.ai_project_chat` is on,
 * the turn may run engine tools, cites their figures and reads and writes project memory. t3 keeps
 * every t2 behaviour (the keep list and the version brief). Otherwise the turn is exactly as before.
 */
export const TURN_PROMPT_VERSION_T3 = 't3';
/** AI3-06: a tool turn's model calls and tools all finish inside this (ESTIMATE; under the nonce claim). */
export const TOOL_TURN_BUDGET_MS = 45_000;
/** One planning call never waits longer than this (ESTIMATE, as the other inline steps). */
export const TURN_TIMEOUT_MS = 25_000;
/** RR-9: how often a repeated turn request checks whether the first one has been answered. */
const TURN_CLAIM_POLL_MS = 200;
/** Output cap (ESTIMATE): one TurnStep is at most about 600 tokens. */
export const TURN_MAX_TOKENS = 900;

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

const encodeCursor = (at: string, id: string) =>
  Buffer.from(JSON.stringify({ at, id })).toString('base64url');
function decodeCursor(raw: string | undefined): { at: string; id: string } | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(Buffer.from(raw, 'base64url').toString('utf8')) as {
      at?: unknown;
      id?: unknown;
    };
    return typeof v.at === 'string' && typeof v.id === 'string' ? { at: v.at, id: v.id } : null;
  } catch {
    return null;
  }
}

/** Confidence words for the model (never a number or a coordinate, prompt 10 H.1). */
function confidenceWord(c: unknown): string {
  if (c === 'high' || (typeof c === 'number' && c >= 0.75)) return 'clearly visible';
  if (c === 'medium' || (typeof c === 'number' && c >= 0.5)) return 'probably there';
  return 'unsure';
}

interface TurnSqlRow {
  id: string;
  role: string;
  text: string;
  intent: unknown;
  planned_changes: unknown;
  action: unknown;
  status: string;
  run_id: string | null;
  created_at: Date | string;
  act_status: string | null;
  act_error: string | null;
  act_progress: unknown;
  edit_status: string | null;
  edit_version: string | null;
  edit_failure: string | null;
}

/** What the workspace service lends the turn service, so chat and the buttons share one path. */
export interface TurnHooks {
  project: WorkspaceProjectContext;
  reading: () => Promise<WorkspaceReading | null>;
  /** RR-5: `keepList` is what the member asked to keep unchanged (the compiler states it). */
  generate: (
    body: GenerateConceptsRequest,
    opts?: { keepList?: string[] },
  ) => Promise<{ runId: string }>;
  saveSettings: (settings: WorkspaceSettings) => Promise<void>;
  styleId: (slugOrId: string) => Promise<string | null>;
}

export interface WorkspaceProjectContext {
  id: string;
  currentVersionId: string | null;
  /** RR-5: the member's own photo (`design_projects.source_file_id`), null for a photo-set project. */
  sourceFileId?: string | null;
  settings: WorkspaceSettings;
  versions: RedesignVersion[];
  maxConcepts: number;
}

const apiFailure = (err: unknown): { code: ToolFailure; reset_at?: string } | null => {
  if (!(err instanceof ApiError)) return null;
  const details = (err as unknown as { details?: Record<string, unknown> }).details ?? {};
  switch (err.code) {
    case 'AI_RUN_IN_PROGRESS':
      return { code: 'busy' };
    case 'AI_DISABLED':
      return { code: 'not_set_up' };
    case 'AI_LIMIT_REACHED':
      return {
        code: 'limit',
        ...(typeof details.reset_at === 'string' ? { reset_at: details.reset_at } : {}),
      };
    case 'AI_CONSENT_REQUIRED':
      return { code: 'consent' };
    case 'VALIDATION_FAILED':
    case 'NOT_FOUND':
    case 'AI_INPUT_NOT_ALLOWED':
      return { code: 'invalid' };
    default:
      return null;
  }
};

/** Deep-merges a controls patch into the draft (lighting and materials are objects). */
export function mergeControls(
  draft: WorkspaceSettings,
  patch: TurnControlsPatch,
): WorkspaceSettings {
  const next: Record<string, unknown> = { ...draft, ...patch };
  if (patch.lighting) next.lighting = { ...(draft.lighting ?? {}), ...patch.lighting };
  if (patch.materials) next.materials = { ...(draft.materials ?? {}), ...patch.materials };
  return WorkspaceSettings.parse(next);
}

/**
 * ARD 10: the workspace chat (`POST` and `GET /workspace/projects/:id/turns`). Order for a send:
 * flag `ai_workspace_chat` (404), body (400), the nonce replay, the gateway preflight for
 * `design_turn` (503, 403), the fair-use limit (429), the version (404). Then: read the context with
 * plain queries (no transaction), call Claude inline (D-ARD-15), run at most one image action through
 * the same 06 generation or 09 edit service the buttons use (a queued J-30 run), and write both turns
 * and the planning `ai_runs` row in one short transaction after every provider call has returned.
 */
@Injectable()
export class WorkspaceTurnsService {
  private readonly logger = new Logger(WorkspaceTurnsService.name);

  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(AI_REGISTRY) private readonly registry: AiRegistry,
    private readonly features: FeatureFlagsService,
    private readonly settings: SettingsService,
    private readonly gateway: AiGatewayService,
    private readonly edits: WorkspaceEditsService,
    @Inject(VALKEY) private readonly valkey: Redis,
    private readonly workflowContext: WorkflowContextService,
    private readonly live: LiveRulesService,
  ) {}

  /** AI3-06: the newest room designer scene made from this workspace project (as `sizes`). */
  private async latestScene(userId: string, projectId: string): Promise<DesignSceneAny | null> {
    const [row] = await this.db.sql<{ scene: unknown }[]>`
      SELECT v.scene
        FROM design_projects p
        JOIN design_versions v ON v.project_id = p.id AND v.version = p.current_version
       WHERE p.source_workspace_project_id = ${projectId} AND p.owner_user_id = ${userId}
         AND p.kind = 'design' AND p.deleted_at IS NULL
       ORDER BY p.created_at DESC, p.id DESC
       LIMIT 1`;
    const scene = json<DesignSceneAny>(row?.scene);
    return scene?.room?.width && scene.room.depth && scene.room.ceiling_height ? scene : null;
  }

  async state(actor: UserActor): Promise<NonNullable<WorkspaceProject['chat_state']>> {
    if (!(await this.features.isOn('ai_workspace_chat'))) return 'off';
    const s = await this.gateway
      .capabilityStatus(actor, 'design_turn')
      .catch(() => ({ enabled: false }));
    return s.enabled ? 'on' : 'not_set_up';
  }

  // ---- reads -------------------------------------------------------------------------------------

  private async rows(
    projectId: string,
    opts: { limit: number; before?: { at: string; id: string } | null; ids?: string[] },
  ): Promise<TurnSqlRow[]> {
    const before = opts.before ?? null;
    return this.db.sql<TurnSqlRow[]>`
      SELECT t.id, t.role, t.text, t.intent, t.planned_changes, t.action, t.status, t.run_id, t.created_at,
             r.status::text AS act_status, r.error_code AS act_error, r.progress AS act_progress,
             e.status AS edit_status, e.result_version_id AS edit_version, e.failure_code AS edit_failure
        FROM workspace_turns t
        LEFT JOIN ai_runs r ON r.id = CASE WHEN t.action->>'run_id' ~ '^[0-9a-f-]{36}$'
                                           THEN (t.action->>'run_id')::uuid END
        LEFT JOIN workspace_edits e ON e.id = CASE WHEN t.action->>'edit_id' ~ '^[0-9a-f-]{36}$'
                                                   THEN (t.action->>'edit_id')::uuid END
       WHERE t.project_id = ${projectId}
         ${opts.ids ? this.db.sql`AND t.id = ANY(${opts.ids}::uuid[])` : this.db.sql``}
         ${
           before
             ? this.db
                 .sql`AND (t.created_at, t.id) < (${before.at}::timestamptz, ${before.id}::uuid)`
             : this.db.sql``
         }
       ORDER BY t.created_at DESC, t.id DESC
       LIMIT ${opts.limit}`;
  }

  /** A stored turn as the clients read it; a queued action follows its run (prompt 10 E, AI 3). */
  private toTurn(r: TurnSqlRow): WorkspaceTurn {
    const intent = TurnIntent.safeParse(json(r.intent));
    const stored = json<Record<string, unknown>>(r.action);
    const keep = Array.isArray(stored?.keep)
      ? (stored.keep as unknown[]).filter((k): k is string => typeof k === 'string').slice(0, 8)
      : [];
    // RR-5: `keep_list` is the conversation's keep list, stored for the next turn, not shown.
    // AI3-06: `figures` are the reply's cited engine figures, shown beside the reply.
    const { keep: _k, keep_list: _kl, figures: rawFigures, ...actionRaw } = stored ?? {};
    const figures = Array.isArray(rawFigures)
      ? rawFigures.flatMap((f) => {
          const p = ChatFigure.safeParse(f);
          return p.success ? [p.data] : [];
        })
      : [];
    const parsedAction = stored ? TurnAction.safeParse(actionRaw) : null;
    let action = parsedAction?.success ? parsedAction.data : null;
    let status = r.status as WorkspaceTurn['status'];
    if (status === 'queued' && action) {
      const progress = json<Record<string, unknown>>(r.act_progress) ?? {};
      const edit = r.edit_status;
      const run = r.act_status;
      if (edit === 'done' || (!edit && run === 'done')) {
        status = 'done';
        action = { ...action, ...(r.edit_version ? { version_id: r.edit_version } : {}) };
      } else if (
        (edit && ['failed', 'refused', 'cancelled'].includes(edit)) ||
        (run && !['queued', 'running', 'partial', 'done'].includes(run))
      ) {
        status = 'failed';
        action = {
          ...action,
          failure_code: (r.edit_failure ?? r.act_error ?? run ?? 'failed').slice(0, 64),
          ...(progress.use_returned === true ? { use_returned: true } : {}),
        };
      }
    }
    const planned = json<unknown>(r.planned_changes);
    return {
      id: r.id,
      role: r.role as WorkspaceTurn['role'],
      text: r.text,
      intent: intent.success ? intent.data : null,
      planned_changes:
        Array.isArray(planned) && planned.every((p) => typeof p === 'string') ? planned : null,
      ...(r.role === 'assistant' ? { keep, action } : {}),
      status,
      run_id: r.run_id,
      // Only when there are figures, so a turn reads exactly as before for clients without them.
      ...(r.role === 'assistant' && figures.length ? { figures } : {}),
      created_at: iso(r.created_at),
    };
  }

  /** The payload's turns: the last 100, oldest first. */
  async list(projectId: string): Promise<WorkspaceTurn[]> {
    const rows = await this.rows(projectId, { limit: 100 });
    return rows.reverse().map((r) => this.toTurn(r));
  }

  /** `GET /workspace/projects/:id/turns?before=&limit=`: newest first, at most 50. */
  async page(projectId: string, rawQuery: unknown): Promise<WorkspaceTurnList> {
    await this.features.assertOn('ai_workspace_chat');
    const q = new ZodPipe(WorkspaceTurnListQuery).transform(rawQuery ?? {});
    const limit = Math.min(q.limit ?? TURN_PAGE_MAX, TURN_PAGE_MAX);
    const rows = await this.rows(projectId, { limit: limit + 1, before: decodeCursor(q.before) });
    const page = rows.slice(0, limit);
    const last = page.at(-1);
    return {
      items: page.map((r) => this.toTurn(r)),
      next: rows.length > limit && last ? encodeCursor(iso(last.created_at), last.id) : null,
    };
  }

  /**
   * RR-5: the name and brief of a version, for the planner: a concept's label and its spec summary,
   * or what an AI edit was asked to change. Words only, cut short; never a picture.
   */
  private async versionBrief(
    v: RedesignVersion,
  ): Promise<{ name: string | null; brief: string | null } | null> {
    if (!v.run_id && v.kind !== 'ai_edit') return null;
    const [concept, change] = await Promise.all([
      v.run_id
        ? this.db.sql<{ concept_label: string | null; summary: string | null }[]>`
            SELECT o.concept_label, s.spec->>'explanation_summary' AS summary
              FROM ai_run_outputs o
              JOIN ai_runs r ON r.id = o.run_id
              LEFT JOIN workspace_specs s ON s.id = r.spec_id
             WHERE o.run_id = ${v.run_id} AND o.file_id = ${v.file_id}
             LIMIT 1`
        : Promise.resolve([]),
      v.kind === 'ai_edit'
        ? this.db.sql<{ instruction: string }[]>`
            SELECT instruction FROM workspace_edits WHERE result_version_id = ${v.id} LIMIT 1`
        : Promise.resolve([]),
    ]);
    const words = (x: string | null | undefined, max: number) =>
      x ? stripPii(x).text.replace(/\s+/g, ' ').trim().slice(0, max) || null : null;
    const name = words(concept[0]?.concept_label, 64);
    const brief = words(
      change[0]?.instruction ? `Changed: ${change[0].instruction}` : concept[0]?.summary,
      300,
    );
    return name || brief ? { name, brief } : null;
  }

  // ---- send ----------------------------------------------------------------------------------------

  private async replay(
    userId: string,
    projectId: string,
    nonce: string,
  ): Promise<CreateTurnResponse | null> {
    const [run] = await this.db.sql<{ id: string; member_turn_id: string | null }[]>`
      SELECT id, params->>'member_turn_id' AS member_turn_id FROM ai_runs
       WHERE user_id = ${userId} AND capability = 'design_turn' AND nonce = ${nonce}
         AND params->>'project_id' = ${projectId} AND deleted_at IS NULL
       ORDER BY created_at DESC LIMIT 1`;
    if (!run) return null;
    const [assistant] = await this.db.sql<{ id: string }[]>`
      SELECT id FROM workspace_turns WHERE run_id = ${run.id} AND role = 'assistant' LIMIT 1`;
    if (!assistant || !run.member_turn_id) return null;
    const rows = await this.rows(projectId, {
      limit: 2,
      ids: [assistant.id, run.member_turn_id],
    });
    const member = rows.find((r) => r.role === 'member');
    const reply = rows.find((r) => r.role === 'assistant');
    if (!member || !reply) return null;
    return { member_turn: this.toTurn(member), assistant_turn: this.toTurn(reply) };
  }

  async create(
    actor: UserActor,
    rawBody: unknown,
    hooks: TurnHooks,
  ): Promise<{ response: CreateTurnResponse; replayed: boolean }> {
    await this.features.assertOn('ai_workspace_chat');
    const body = new ZodPipe(CreateTurnRequest).transform(rawBody ?? {});
    const me = actor.userId;
    const project = hooks.project;
    // RR-9: one request per nonce reaches the planner. A double tap or a network retry that lands
    // while the first is still being answered waits for it and replays its turns (one run, one use).
    const claim = `ws:turn:${me}:${project.id}:${body.nonce}`;
    const deadline = Date.now() + TURN_TIMEOUT_MS + 5_000;
    for (;;) {
      const replayed = await this.replay(me, project.id, body.nonce);
      if (replayed) return { response: replayed, replayed: true };
      if (await this.claimNonce(claim)) break;
      if (Date.now() > deadline) throw new ApiError('IDEMPOTENCY_IN_PROGRESS');
      await new Promise((r) => setTimeout(r, TURN_CLAIM_POLL_MS));
    }
    try {
      return await this.send(actor, body, hooks);
    } catch (err) {
      // A failed send frees the nonce, so a retry runs again.
      await this.valkey.del(claim).catch(() => undefined);
      throw err;
    }
  }

  /** RR-9: claims a turn nonce for the planner call (expires on its own; fails open without Valkey). */
  private async claimNonce(key: string): Promise<boolean> {
    try {
      const ok = await this.valkey.set(key, '1', 'PX', TURN_TIMEOUT_MS + 30_000, 'NX');
      return ok === 'OK';
    } catch {
      return true;
    }
  }

  private async send(
    actor: UserActor,
    body: CreateTurnRequest,
    hooks: TurnHooks,
  ): Promise<{ response: CreateTurnResponse; replayed: boolean }> {
    const me = actor.userId;
    const project = hooks.project;
    const { route, consentVersion } = await this.gateway.preflight(actor, 'design_turn');
    await this.gateway.assertWithinLimits(me, 'design_turn');
    const baseVersionId = body.version_id ?? project.currentVersionId;
    const base = baseVersionId ? project.versions.find((v) => v.id === baseVersionId) : null;
    if (body.version_id && !base) throw new ApiError('NOT_FOUND');

    // ---- context, read with plain queries outside any transaction (H.1) ------------------------
    const [reading, segments, refs, active, history, workspace, routes, providers, prompt, kept] =
      await Promise.all([
        hooks.reading().catch(() => null),
        this.edits.segments(actor, base?.id ?? null).catch(() => null),
        this.db.sql<{ role: string; analysis: unknown }[]>`
          SELECT role, analysis FROM workspace_references
           WHERE project_id = ${project.id} AND deleted_at IS NULL AND analysis_status = 'ready'
           ORDER BY created_at LIMIT 3`,
        this.db.sql<{ capability: string }[]>`
          SELECT capability::text AS capability FROM ai_runs
           WHERE user_id = ${me} AND status IN ('queued', 'running', 'partial') AND deleted_at IS NULL
             AND capability IN ('room_redesign', 'room_edit')`,
        this.db.sql<{ role: string; text: string; intent: unknown }[]>`
          SELECT role, text, intent FROM workspace_turns WHERE project_id = ${project.id}
           ORDER BY created_at DESC LIMIT 50`,
        this.settings.getOptional(SETTING.aiWorkspace.key, SETTING.aiWorkspace.schema),
        this.settings.get(SETTING.aiRoutes.key, SETTING.aiRoutes.schema),
        this.settings.get(SETTING.aiProviders.key, SETTING.aiProviders.schema),
        this.db.sql<{ version: string; system: string; template: string; schema: unknown }[]>`
          SELECT version, system, template, schema FROM ai_prompts
           WHERE capability = 'design_turn' AND active LIMIT 1`,
        // RR-5: the keep list the last assistant turn stored (it outlives the 8-turn window).
        this.db.sql<{ keep_list: unknown }[]>`
          SELECT action->'keep_list' AS keep_list FROM workspace_turns
           WHERE project_id = ${project.id} AND role = 'assistant' AND action ? 'keep_list'
           ORDER BY created_at DESC, id DESC LIMIT 1`,
      ]);
    if (!prompt[0]) throw new ApiError('AI_DISABLED', { reason: 'not_set_up' });
    const promptRow = prompt[0];
    let resolved;
    try {
      resolved = this.registry.resolve('design_turn', routes, providers);
    } catch {
      throw new ApiError('AI_DISABLED', { reason: 'no_adapter' });
    }
    const contextTurns = workspace?.chat_context_turns ?? CHAT_CONTEXT_TURNS;
    // AI3-06: t3 is t2 plus the tools, so every t2 behaviour stays on with it.
    const t3 = promptRow.version === TURN_PROMPT_VERSION_T3;
    const t2 = promptRow.version === TURN_PROMPT_VERSION_T2 || t3;
    const toolMode = t3 && (await this.features.isOn('ai_project_chat'));
    const [memory, scene] = toolMode
      ? await Promise.all([
          approvedMemory(this.db.sql, project.id),
          this.latestScene(me, project.id).catch(() => null),
        ])
      : [[] as string[], null];
    const v3 = reading?.v3 ?? null;
    const labels = [...new Set([...segmentLabels(v3), 'walls'])];
    const segLabels =
      segments?.state === 'ready' && segments.version_id === base?.id
        ? segments.items.map((s) => s.label)
        : null;
    const noUses: { remaining?: number } = {};
    const [edits, usesStatus] = await Promise.all([
      this.edits.uses(actor).catch(() => noUses),
      this.gateway.capabilityStatus(actor, 'room_redesign').catch(() => noUses),
    ]);
    const concepts = project.settings.concepts ?? 3;
    const facts: TurnFacts = {
      labels,
      segmentLabels: segLabels,
      segmentation:
        segments !== null && segments.state !== 'off' && segments.state !== 'not_set_up',
      selection: body.selection !== undefined,
      hasVersion: base !== null && base !== undefined,
      activeImage: active
        .map((a) => a.capability)
        .filter(
          (c): c is 'room_redesign' | 'room_edit' => c === 'room_redesign' || c === 'room_edit',
        ),
      allowedNumbers: [
        concepts,
        project.maxConcepts,
        ...project.versions.map((v) => v.number),
        Math.max(0, ...project.versions.map((v) => v.number)) + 1,
        ...(typeof usesStatus.remaining === 'number' ? [usesStatus.remaining] : []),
        ...(typeof edits.remaining === 'number' ? [edits.remaining] : []),
        1,
        2,
        3,
        4,
      ],
    };

    const memberWords = stripPii(body.text).text.trim();
    const injection = turnInjectionSuspected(memberWords);
    // RR-5: the conversation's keep list after this message. Stored lists win; a conversation from
    // before RR-5 is read from its member messages (the last 50), oldest first.
    const storedKeep = json<unknown>(kept[0]?.keep_list);
    const previousKeep = Array.isArray(storedKeep)
      ? storedKeep.filter((k): k is string => typeof k === 'string')
      : keepFromMessages(
          history
            .filter((t) => t.role === 'member')
            .map((t) => stripPii(t.text).text)
            .reverse(),
        );
    const keepList = injection ? previousKeep : mergeKeep(previousKeep, memberWords);
    if (t2) facts.keepList = keepList;
    const brief = t2 && base ? await this.versionBrief(base).catch(() => null) : null;
    const furniture = v3?.furniture ?? [];
    const context = {
      settings: project.settings,
      current_version: base
        ? {
            number: base.number,
            kind: base.kind,
            label: base.label ?? null,
            made_from_version: base.source_version_id
              ? (project.versions.find((v) => v.id === base.source_version_id)?.number ?? null)
              : null,
          }
        : null,
      versions: project.versions.length,
      room: {
        labels: furniture.map((f) => ({
          label: f.category.replace(/-/g, ' '),
          seen: confidenceWord((f as { confidence?: unknown }).confidence),
        })),
        architecture: [
          'floor',
          'walls',
          'ceiling',
          ...(v3?.windows.length ? ['window'] : []),
          ...(v3?.doors.length ? ['door'] : []),
        ],
      },
      labels,
      segment_labels: segLabels,
      segmentation: facts.segmentation,
      selection: facts.selection,
      references: refs.map((r) => {
        const a = json<{ style_words?: string[]; materials?: string[] }>(r.analysis) ?? {};
        return {
          role: r.role,
          summary: [...(a.style_words ?? []), ...(a.materials ?? [])].slice(0, 6).join(', '),
        };
      }),
      active_image_runs: facts.activeImage,
      recent_turns: history
        .slice(0, contextTurns)
        .reverse()
        .map((t) => ({
          role: t.role,
          text: stripPii(t.text).text.slice(0, 300),
          intent: (json<{ kind?: string }>(t.intent) ?? {}).kind ?? null,
        })),
      uses_left: usesStatus.remaining ?? null,
      edit_uses_left: edits.remaining ?? null,
      // RR-5 (t2 only, so the t1 context stays byte-identical): what persists across the chat.
      ...(t2
        ? {
            original_photo: {
              file_id: project.sourceFileId ?? base?.original_file_id ?? null,
            },
            // The same key as t1's, with the id, the name and the brief added.
            current_version: base
              ? {
                  id: base.id,
                  number: base.number,
                  kind: base.kind,
                  name: base.label ?? brief?.name ?? null,
                  brief: brief?.brief ?? null,
                  made_from_version: base.source_version_id
                    ? (project.versions.find((v) => v.id === base.source_version_id)?.number ??
                      null)
                    : null,
                }
              : null,
            what_stays: project.settings.preservation ?? 'strict',
            keep_list: keepList,
          }
        : {}),
      // AI3-06 (tool turns only): approved memory lines and whether a room with sizes exists.
      ...(toolMode
        ? {
            project_memory: memory,
            room_model: { exists: scene !== null, confirmed_on_site: sceneConfirmed(scene) },
          }
        : {}),
    };
    // The member's words are quoted between fixed markers, last, as data (security 1).
    const userText = turnUserText(promptRow.template, context, memberWords);
    const schema = (json<JsonSchema>(promptRow.schema) ??
      (t3 ? PROJECT_CHAT_STEP_JSON_SCHEMA : TURN_STEP_JSON_SCHEMA)) as JsonSchema;
    // AI3-05: rules and knowledge after the stored system text when `ai.workflows.context` lists
    // design_turn (off by seed: unchanged and nothing read). Not on a refused message.
    const ctx = injection
      ? { block: '', detail: null, startedAt: Date.now(), latencyMs: 0 }
      : await this.workflowContext.build('design_turn', { text: memberWords });
    const req: StructuredRequest = {
      capability: 'design_turn',
      model_id: resolved.modelId,
      prompt_version: promptRow.version,
      system: this.workflowContext.apply(promptRow.system, ctx),
      user_text: userText,
      images: [],
      schema,
      max_output_tokens: TURN_MAX_TOKENS,
    };
    // W0.05: the usage row and the envelope reserve (W0.02 Part 5) come from callCapability.
    const run = await CapabilityRun.start(
      { sql: this.db.sql, gateway: this.gateway, settings: this.settings },
      {
        userId: me,
        capability: 'design_turn',
        promptVersion: promptRow.version,
        inputHash: AiGatewayService.inputHash([], { project_id: project.id }, memberWords),
        consentVersion,
        route,
        // AI3-06: a tool turn reserves for every model call it may make.
        estimatePaise:
          estimateCall(resolved, 'generateText', req) *
          (toolMode ? PROJECT_CHAT_MAX_MODEL_CALLS : 1),
      },
    );
    let answeredModel: string | null = null;
    const turnStarted = Date.now();
    const timeLeft = () => turnStarted + TOOL_TURN_BUDGET_MS - Date.now();
    const callOnce = async (r: StructuredRequest): Promise<ModelCall> => {
      const timeoutMs = toolMode ? Math.min(TURN_TIMEOUT_MS, timeLeft()) : TURN_TIMEOUT_MS;
      if (timeoutMs < 1_000) throw new AiProviderError('timeout', 'design_turn_timeout');
      try {
        const res = await run.call({
          resolved,
          op: 'generateText',
          req: r,
          timeoutMs,
          timeoutMessage: 'design_turn_timeout',
          // The step contract; the turn's stricter retry still reads the answer.
          validate: (o) => {
            // The step contract follows the prompt row: t3 answers a ProjectChatStep.
            if (t3) ProjectChatStep.parse(o);
            else TurnStep.parse(o);
            return o;
          },
        });
        answeredModel = res.answered_model;
        return {
          output: res.raw,
          tokens_in: res.usage.tokens_in,
          tokens_out: res.usage.tokens_out,
          cost_paise: res.cost_paise,
          provider: res.provider,
          model_id: res.model_id,
          region: res.region,
        };
      } catch (err) {
        // Every route answered outside the contract: the turn reads the last answer as before.
        if (!(err instanceof CapabilityOutputInvalid)) throw err;
        return {
          output: err.output,
          tokens_in: err.answer.usage.tokens_in,
          tokens_out: err.answer.usage.tokens_out,
          cost_paise: err.answer.cost_paise,
          provider: err.answer.provider,
          model_id: err.answer.model_id,
          region: err.answer.region,
        };
      }
    };
    const stricter = (attempt: number) => (attempt === 0 ? '' : TURN_STRICTER);
    let loop: { call: CallModel; state: ToolLoopState } | null = null;
    // AI3-06: t3 always answers through the loop; with the switch off or on a suspected injection
    // its tool budget is 0, so it is one call and every citation it writes is removed.
    if (t3) {
      // AI3-06: the engine tools over this project's newest room. No tools on a suspected injection.
      const toolCtx = {
        scene,
        rules: this.live.base(),
        memory,
        searchKnowledge: async (query: string) =>
          (await searchKnowledge(this.db.sql, { text: stripPii(query).text, limit: 3 })).map(
            (h) => ({ title: h.title, body: h.body }),
          ),
      };
      loop = createToolLoop({
        maxToolCalls: injection || !toolMode ? 0 : undefined,
        timeLeft,
        runTool: async (c, id): Promise<ChatToolResult> => {
          try {
            return await runChatTool(c, id, toolCtx);
          } catch (err) {
            this.logger.warn(`chat tool ${c.tool} failed: ${(err as Error).message}`);
            return { id, tool: c.tool, status: 'refused', numbers: [], facts: {} };
          }
        },
        callStep: (results, opts) => {
          const extra = [
            ...(results.length ? [`${WORKSPACE_TURN_TOOLS_MARKER}${resultsLine(results)}`] : []),
            // Only after tools ran (a turn with no budget is told nothing new: its context is t3's).
            ...(opts.final && results.length
              ? ['Tool budget: none left. Answer now with tool_calls as an empty list.']
              : []),
          ];
          return callOnce({
            ...req,
            system: `${req.system}${stricter(opts.attempt)}`,
            user_text: turnUserText(promptRow.template, context, memberWords, extra),
          });
        },
      });
    }
    const call: CallModel = loop
      ? loop.call
      : (attempt) => callOnce({ ...req, system: `${req.system}${stricter(attempt)}` });

    try {
      const started = Date.now();
      const subNonce = (tag: string) =>
        createHash('sha256')
          .update(`${project.id}:${body.nonce}:${tag}`)
          .digest('hex')
          .slice(0, 40);
      const tools = {
        apply_settings_patch: async (patch: TurnControlsPatch): Promise<ToolResult> => {
          try {
            await hooks.saveSettings(mergeControls(project.settings, patch));
            return { ok: true, action: { kind: 'settings' } };
          } catch (err) {
            const f = apiFailure(err);
            if (f) return { ok: false, ...f };
            if (err instanceof Error && err.name === 'ZodError')
              return { ok: false, code: 'invalid' };
            throw err;
          }
        },
        queue_generation: async (
          intent: Extract<TurnIntent, { kind: 'generate' }>,
        ): Promise<ToolResult> => {
          try {
            const styleId = intent.style_id ? await hooks.styleId(intent.style_id) : undefined;
            const settings = WorkspaceSettings.parse({
              ...project.settings,
              prompt: intent.direction,
              ...(styleId ? { style_id: styleId } : {}),
              ...(intent.preservation ? { preservation: intent.preservation } : {}),
            });
            const n = Math.min(
              intent.concepts ?? project.settings.concepts ?? 3,
              project.maxConcepts,
            );
            const { runId } = await hooks.generate(
              { settings, concepts: n, regenerate: false },
              t2 ? { keepList } : undefined,
            );
            return { ok: true, action: { kind: 'generation', run_id: runId } };
          } catch (err) {
            const f = apiFailure(err);
            if (f) return { ok: false, ...f };
            throw err;
          }
        },
        queue_edit: async (
          intent: Extract<TurnIntent, { kind: 'edit' }>,
          target: EditTarget,
        ): Promise<ToolResult> => {
          try {
            const selection =
              target.kind === 'selection'
                ? body.selection
                : target.kind === 'segment' && segments?.run_id
                  ? {
                      kind: 'segment' as const,
                      segment_run_id: segments.run_id,
                      label: target.label,
                    }
                  : undefined;
            const out = await this.edits.start(
              actor,
              project.id,
              {
                base_version_id: base!.id,
                kind: target.kind === 'whole' ? 'lighting' : intent.edit_kind,
                instruction: intent.change,
                ...(selection ? { selection } : {}),
                nonce: subNonce('edit'),
              },
              t2 ? { keepList } : undefined,
            );
            return { ok: true, action: { kind: 'edit', run_id: out.run_id, edit_id: out.edit_id } };
          } catch (err) {
            const f = apiFailure(err);
            if (f) return { ok: false, ...f };
            throw err;
          }
        },
        request_segments: async (): Promise<ToolResult> => {
          try {
            const out = await this.edits.startSegments(
              actor,
              project.id,
              { version_id: base!.id },
              () => Promise.resolve(segmentLabels(v3)),
            );
            return { ok: true, action: { kind: 'segments', run_id: out.run_id } };
          } catch (err) {
            const f = apiFailure(err);
            if (f) return { ok: false, ...f };
            throw err;
          }
        },
        // Reads the stored spec and version facts already in the context: no new AI call.
        explain_from_spec: (): Promise<ToolResult> =>
          Promise.resolve({ ok: true, action: { kind: 'none' } }),
      };

      const outcome: WorkspaceTurnOutcome = await workspaceTurn({
        facts,
        injection,
        call,
        tools,
        memberWords,
        ...(loop ? { toolResults: loop.state.results } : {}),
      });
      // AI3-06: "remember this" in the member's own words (never on a suspected injection). The line
      // is the words after it, or the member's previous message when there are none.
      const remember = toolMode && !injection ? rememberRequest(memberWords) : null;
      const rememberText = remember
        ? cleanMemoryText(
            remember.text ?? stripPii(history.find((t) => t.role === 'member')?.text ?? '').text,
          )
        : null;

      // ---- one short write after every provider call has returned (no transaction spans a call) ----
      const params = {
        kind: 'workspace_turn',
        project_id: project.id,
        base_version_id: base?.id ?? null,
        injection_suspected: injection,
        tools: outcome.tools,
        blocked: outcome.blocked,
        detail: outcome.detail.slice(0, 10),
        intent_kind: outcome.intent.kind,
        user_text: memberWords,
        ...(loop
          ? {
              chat_tools: loop.state.results.map((r) => ({
                id: r.id,
                tool: r.tool,
                status: r.status,
              })),
              chat_model_calls: loop.state.modelCalls,
              chat_tool_limit: loop.state.limited,
              figures: outcome.figures.map((f) => f.ref),
            }
          : {}),
      };
      const hash = AiGatewayService.inputHash([], { project_id: project.id }, memberWords);
      const now = new Date();
      const written = await this.db.sql.begin(async (tx) => {
        const [memberTurn] = await tx<{ id: string }[]>`
        INSERT INTO workspace_turns (project_id, user_id, role, text, status)
        VALUES (${project.id}, ${me}, 'member', ${body.text.slice(0, 2000)}, 'done')
        RETURNING id`;
        let reply = outcome.reply;
        if (rememberText) {
          const saved = await addMemory(tx, {
            projectId: project.id,
            userId: me,
            kind: 'requirement',
            text: rememberText,
            sourceTurnId: memberTurn!.id,
            approved: true,
          });
          reply = `${reply} ${saved === 'full' ? MEMORY_FULL_REPLY : MEMORY_SAVED_REPLY}`;
        }
        const runId = await run.finish(tx as unknown as Sql, {
          status: outcome.run_status,
          provider: outcome.provider ?? route.primary,
          model_id: outcome.model_id ?? route.model_id,
          region: outcome.region ?? route.region,
          answered_model: outcome.provider ? answeredModel : null,
          input_hash: hash,
          params: { ...params, member_turn_id: memberTurn!.id },
          output: outcome.step,
          tokens_in: outcome.usage.tokens_in,
          tokens_out: outcome.usage.tokens_out,
          cost_paise: outcome.usage.tokens_in === 0 ? 0 : outcome.usage.cost_paise,
          error_code: outcome.error_code,
          started,
          nonce: body.nonce,
        });
        const [assistantTurn] = await tx<{ id: string }[]>`
        INSERT INTO workspace_turns (project_id, user_id, role, text, intent, planned_changes, action, status, run_id,
                                     created_at)
        VALUES (${project.id}, ${me}, 'assistant', ${reply.slice(0, 2000)},
                ${JSON.stringify(outcome.intent)}::jsonb, ${JSON.stringify(outcome.planned_changes)}::jsonb,
                ${JSON.stringify({
                  ...outcome.action,
                  keep: outcome.keep,
                  keep_list: keepList,
                  ...(outcome.figures.length ? { figures: outcome.figures } : {}),
                })}::jsonb, ${outcome.status},
                ${runId}, clock_timestamp())
        RETURNING id`;
        // Fair use of the planning step (`ai.limits.design_turn`); never a picture use (D-ARD-12).
        if (outcome.usage.tokens_in > 0) {
          const limits = await this.settings.getOptional(
            SETTING.aiLimits.key,
            SETTING.aiLimits.schema,
          );
          const periodMs = (limits?.design_turn?.period_days ?? 7) * 86_400_000;
          const periodStart = new Date(Math.floor(now.getTime() / periodMs) * periodMs)
            .toISOString()
            .slice(0, 10);
          await tx`
          INSERT INTO ai_usage (user_id, capability, period_start, count)
          VALUES (${me}, 'design_turn', ${periodStart}::date, 1)
          ON CONFLICT (user_id, capability, period_start) DO UPDATE SET count = ai_usage.count + 1`;
        }
        await tx`UPDATE design_projects SET updated_at = now() WHERE id = ${project.id}`;
        return { memberId: memberTurn!.id, assistantId: assistantTurn!.id, runId };
      });
      // After the commit, so a failed event write never undoes the turn (it never throws).
      await this.workflowContext.record(written.runId, ctx);
      this.logger.log(
        JSON.stringify({
          event: 'workspace.turn',
          project_id: project.id,
          run_id: written.runId,
          intent: outcome.intent.kind,
          tools: outcome.tools,
          status: outcome.status,
          blocked: outcome.blocked,
          injection_suspected: injection,
        }),
      );
      const rows = await this.rows(project.id, {
        limit: 2,
        ids: [written.memberId, written.assistantId],
      });
      const member = rows.find((r) => r.role === 'member')!;
      const reply = rows.find((r) => r.role === 'assistant')!;
      return {
        response: { member_turn: this.toTurn(member), assistant_turn: this.toTurn(reply) },
        replayed: false,
      };
    } finally {
      await run.settle();
    }
  }
}
