import { Inject, Injectable, Logger } from '@nestjs/common';
import {
  SpatialPlanRequest,
  type SceneClearanceLine,
  type SpatialExplainFallback,
  type SpatialPlanConceptReason,
  type SpatialPlanExplanation,
  type SpatialPlanResult,
} from '@tatva/contracts';
import { dataLeavesIndia, planWorkflow, type WorkflowPlan } from '@tatva/ai';
import type { DbHandle } from '@tatva/db';
import {
  FromPhotoError,
  assertDataStaysInIndia,
  clearanceLines,
  layoutDescription,
  roomDesignStatus,
  roomWord,
  spatialPlanExplainUserText,
  spatialPlanFindings,
  typedRoomScene,
  type SpatialPlanFinding,
} from '@tatva/design';
import type { UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { DB } from '../../infra/infra.module';
import { AiGatewayService } from '../ai/gateway.service';
import { ImageEngineService } from '../ai/image-engine.service';
import { DesignService } from '../design/design.service';
import { PlanAiService } from '../plans/plan-ai.service';
import { LiveRulesService } from '../rulebook/live-rules.service';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { SETTING } from '../settings/keys';
import { SettingsService } from '../settings/settings.service';
import { checkRawDimensions } from './workspace-scene.service';

const KEY_RE = /^[0-9a-f-]{36}$/i;

/** Model text, prose only: no control characters, single spaces, at most 400 characters. */
function clean(text: string): string {
  return Array.from(text, (ch) => {
    const code = ch.charCodeAt(0);
    return code < 0x20 || code === 0x7f ? ' ' : ch;
  })
    .join('')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 400);
}

/**
 * AI3-11: "Plan a room from its sizes" (`POST /workspace/spatial-plans`), the `spatial_plan`
 * workflow (TATVA-DOCS/43-TATVA-AI-3). No photo is needed. Steps, as the router plans them:
 * 1. `requirements` (optional Claude step): left out; the member's form gives the typed sizes, the
 *    doors and windows and one furniture piece a line.
 * 2. `scene` (engine): the ARD 11 typed-room builder makes the room designer room, the T2-7b matcher
 *    places the named pieces from templates, `clearanceLines` measures up to three gaps, and the
 *    layout is written in words from the scene positions. Stored through
 *    `DesignService.createApproximate` (the same project limit, re-validation and version 1).
 * 3. `explain` (optional Claude step): the engine's own words per clearance line; one
 *    `spatial_explain` call may reword them where that capability is on, the member has agreed and
 *    the route stays in India (the SI-008 hook refuses any number the engine did not give).
 * 4. `concept` (optional Gemini step, only when asked): one `image_generate` run whose words carry the
 *    layout, through the AI3-07 gates; when it cannot start, the plan still answers with the reason.
 * Every executed step is written as one `ai_run_events` row on the run the workflow made (the
 * concept run, else the explanation run); with no run, there is nowhere to write and nothing is.
 */
@Injectable()
export class SpatialPlanService {
  private readonly log = new Logger(SpatialPlanService.name);

  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly features: FeatureFlagsService,
    private readonly design: DesignService,
    private readonly live: LiveRulesService,
    private readonly planAi: PlanAiService,
    private readonly settings: SettingsService,
    private readonly images: ImageEngineService,
  ) {}

  /**
   * Order: flag (404), sizes (422 as the scene route), body (400), the idempotency key when a concept
   * is asked for (400, before anything is made), the room (422), the project (404 for a workspace
   * project that is not the caller's; 409 at the project limit), then the optional steps.
   */
  async create(
    actor: UserActor,
    rawBody: unknown,
    key: string | undefined,
  ): Promise<SpatialPlanResult> {
    await this.features.assertOn('spatial_plan');
    checkRawDimensions(rawBody);
    const body = new ZodPipe(SpatialPlanRequest).transform(rawBody ?? {});
    if (body.concept && (!key || !KEY_RE.test(key))) throw new ApiError('IDEMPOTENCY_KEY_REQUIRED');

    const plan = planWorkflow({
      intent: 'spatial',
      state: { hasPhoto: false, hasVersion: false, hasRoomSizes: true },
      inputHash: AiGatewayService.inputHash([], body, ''),
      omit: ['requirements', ...(body.concept ? [] : ['concept'])],
    });
    if (!plan || plan.workflow !== 'spatial_plan') throw new ApiError('NOT_FOUND');
    const started: Record<string, number> = { scene: Date.now() };

    let built: ReturnType<typeof typedRoomScene>;
    try {
      built = typedRoomScene({
        name: body.name,
        room_type: body.room_type,
        dimensions: body.dimensions,
        on_site_confirmed: body.on_site_confirmed,
        openings: body.openings,
        furniture: body.brief.furniture,
      });
    } catch (e) {
      if (e instanceof FromPhotoError)
        throw new ApiError('WORKSPACE_SCENE_INVALID', { reason: e.code, ...e.details });
      throw e;
    }
    const created = await this.design.createApproximate(actor, {
      title: body.name,
      roomType: body.room_type,
      scene: built.scene,
      sourceWorkspaceProjectId: body.workspace_project_id ?? null,
    });
    // The rule's source text quotes its working figure, so only the rule id goes out (as T2-7c).
    const lines: SceneClearanceLine[] = clearanceLines(built.scene, this.live.base()).map(
      ({ source: _source, ...line }) => line,
    );
    const layout = layoutDescription(built.scene, body.room_type);
    const findings = spatialPlanFindings(lines);
    const sceneMs = Date.now() - started.scene!;

    started.explain = Date.now();
    const explained = await this.explain(actor, created.id, findings);
    const explainMs = Date.now() - started.explain;

    started.concept = Date.now();
    const concept = body.concept
      ? await this.concept(actor, key, {
          designProjectId: created.id,
          brief: {
            room: roomWord(body.room_type),
            furniture: body.brief.furniture,
            ...(body.brief.style ? { style: body.brief.style } : {}),
            ...(body.brief.materials ? { materials: body.brief.materials } : {}),
            ...(body.brief.colours ? { colours: body.brief.colours } : {}),
            ...(body.brief.notes ? { notes: body.brief.notes } : {}),
          },
          layout: layout.lines,
          count: body.concept.count,
          ...(body.concept.aspect ? { aspect: body.concept.aspect } : {}),
          ...(body.home_project_id ? { homeProjectId: body.home_project_id } : {}),
        })
      : { status: 'not_started' as const, reason: 'not_requested' as const, run: null };
    const conceptMs = Date.now() - started.concept;

    const runId = concept.run?.run_id ?? explained.runId;
    if (runId) {
      await this.recordSteps(runId, plan, {
        scene: { outcome: 'done', ms: sceneMs, at: started.scene! },
        explain: { outcome: explained.value.reader, ms: explainMs, at: started.explain },
        concept: {
          outcome: concept.status === 'started' ? 'started' : (concept.reason ?? 'not_started'),
          ms: conceptMs,
          at: started.concept,
        },
      });
    }

    const tight = lines.some((l) => l.verdict === 'tight');
    return {
      workflow: 'spatial_plan',
      design_project_id: created.id,
      readiness: created.readiness,
      design_status: roomDesignStatus(built.scene),
      pieces: built.pieces.map((p) => ({
        ref: p.ref,
        words: p.phrase,
        category: p.category,
        state: built.placed.includes(p.ref) ? ('placed' as const) : ('not_placed' as const),
        size: 'estimated' as const,
      })),
      lines,
      clearances: lines.length === 0 ? 'none' : tight ? 'tight' : 'fine',
      layout: { facing: layout.facing, lines: layout.lines },
      explanation: explained.value,
      concept,
      labels: { estimate: true },
    };
  }

  /**
   * The engine's words, reworded by one `spatial_explain` call only where it may run (the SI-008
   * gates and India-region guard). Every refusal, limit or failure answers the engine's words with
   * a reason, never an error. The model may only reword: a finding it skips keeps the engine's text.
   */
  private async explain(
    actor: UserActor,
    designProjectId: string,
    findings: readonly SpatialPlanFinding[],
  ): Promise<{ value: SpatialPlanExplanation; runId: string | null }> {
    const plain = (reason: SpatialExplainFallback | null) => ({
      value: {
        reader: 'rules' as const,
        fallback_reason: reason,
        items: findings.map((f) => ({ finding_id: f.id, text: f.text })),
      },
      runId: null,
    });
    if (findings.length === 0) return plain(null);
    const reason = await this.planAi.reasonFor(actor, 'spatial_explain');
    if (reason === 'consent_required') return plain('consent_required');
    if (reason === 'no_adapter') return plain('not_set_up');
    if (reason !== 'on') return plain('ai_off');
    const routes = await this.settings.get(SETTING.aiRoutes.key, SETTING.aiRoutes.schema);
    const route = routes.spatial_explain;
    try {
      if (route) assertDataStaysInIndia(route.region, dataLeavesIndia);
    } catch {
      return plain('not_set_up');
    }
    try {
      const res = await this.planAi.call(actor, 'spatial_explain', {
        userText: spatialPlanExplainUserText(findings),
        inputsText: findings.map((f) => f.text).join('\n'),
        params: {
          design_project_id: designProjectId,
          workflow: 'spatial_plan',
          finding_ids: findings.map((f) => f.id),
        },
      });
      if (!res.ok) return { ...plain('model_failed'), runId: res.run_id };
      const worded = new Map(
        res.output.explanations.map((e) => [e.finding_id, clean(e.text)] as const),
      );
      const items = findings.map((f) => ({
        finding_id: f.id,
        text: worded.get(f.id) || f.text,
      }));
      const used = findings.some((f) => (worded.get(f.id) ?? '').length > 0);
      return {
        value: {
          reader: used ? 'model' : 'rules',
          fallback_reason: used ? null : 'model_failed',
          items,
        },
        runId: res.run_id,
      };
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      if (err.code === 'AI_LIMIT_REACHED') return plain('limit_reached');
      if (err.code === 'AI_CONSENT_REQUIRED') return plain('consent_required');
      if (err.code === 'AI_DISABLED')
        return plain(err.details.reason === 'not_set_up' ? 'not_set_up' : 'ai_off');
      return plain('model_failed');
    }
  }

  /** The optional concept run; a gate that refuses answers why instead of failing the plan. */
  private async concept(
    actor: UserActor,
    key: string | undefined,
    input: Parameters<ImageEngineService['spatialConcept']>[1],
  ): Promise<SpatialPlanResult['concept']> {
    const not = (reason: SpatialPlanConceptReason) => ({
      status: 'not_started' as const,
      reason,
      run: null,
    });
    try {
      const { run } = await this.images.spatialConcept(actor, input, key);
      return { status: 'started', reason: null, run: run };
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      if (err.code === 'FEATURE_OFF') return not('off');
      if (err.code === 'AI_CONSENT_REQUIRED') return not('consent_required');
      if (err.code === 'AI_LIMIT_REACHED') return not('limit_reached');
      if (err.code === 'AI_DISABLED') {
        const r = err.details.reason;
        return not(r === 'not_set_up' || r === 'no_adapter' ? 'not_set_up' : 'off');
      }
      throw err;
    }
  }

  /** One `ai_run_events` row per step of the plan (`spatial_plan.<step>`), best effort. */
  private async recordSteps(
    runId: string,
    plan: WorkflowPlan,
    done: Record<string, { outcome: string; ms: number; at: number }>,
  ): Promise<void> {
    try {
      for (const s of plan.steps) {
        const d = done[s.step.id];
        const at = d?.at ?? Date.now();
        const ms = Math.max(0, Math.round(d?.ms ?? 0));
        await this.db.sql`
          INSERT INTO ai_run_events (run_id, step, started_at, finished_at, outcome, latency_ms, detail)
          VALUES (${runId}, ${`spatial_plan.${s.step.id}`}, ${new Date(at).toISOString()}::timestamptz,
                  ${new Date(at + ms).toISOString()}::timestamptz, ${s.action === 'run' ? (d?.outcome ?? 'run') : s.action},
                  ${ms}, ${JSON.stringify({ workflow: plan.workflow, step_id: s.step.id, executor: s.step.executor, action: s.action })}::jsonb)`;
      }
    } catch {
      this.log.warn(JSON.stringify({ event: 'spatial_plan.steps_not_recorded', run_id: runId }));
    }
  }
}
