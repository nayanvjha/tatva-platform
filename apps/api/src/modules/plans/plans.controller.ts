import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  StreamableFile,
  Res,
} from '@nestjs/common';
import {
  CreatePlan,
  CreateA3Set,
  CreatePartExport,
  CreatePlanSheets,
  CreateSpatialSnapshot,
  GeneratePlanRequest,
  PlanBoqQuery,
  FinishScheduleQuery,
  PlanReportQuery,
  PlanGlbQuery,
  type PlanValidationReport,
  PlanAssistantTurnRequest,
  type PlanAssistantTurnResult,
  PlanExplainRequest,
  type PlanExplainResult,
  PlanBriefReadRequest,
  PlanInterpretRequest,
  type PlanInterpretResponse,
  type PlanBriefReadResult,
  SavePlan,
  type PlanBoq,
  type PlanMaterialBoq,
  type FinishSchedule,
  type PlanExport,
  type GeneratePlanResult,
  type PlanDetail,
  type PlanAiStatus,
  type PlanList,
  PlanListQuery,
  type PlanStatus,
  PutSpatialCapture,
  type SpatialCaptureRecord,
  SpatialExplainRequest,
  type SpatialExplainResult,
  type SpatialIndex,
} from '@tatva/contracts';
import type { Response } from 'express';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { PlanAiService } from './plan-ai.service';
import { PlanAssistantService } from './plan-assistant.service';
import { PlanExplainService } from './plan-explain.service';
import { SpatialExplainService } from './spatial-explain.service';
import { PlanBriefService } from './plan-brief.service';
import { PlanInterpretService } from './plan-interpret.service';
import { PlanExportsService } from './plan-exports.service';
import { PlanGlbService } from './plan-glb.service';
import { PlansService } from './plans.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
const versionInt = new ParseIntPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
const READ = {
  realm: 'app',
  auth: 'session',
  states: ['active', 'suspended'],
  role: 'any',
} as const;
const WRITE = { realm: 'app', auth: 'session', states: ['active'], role: 'any' } as const;

/** DS-044: the brief reader shares the AI write rate (`limits.rate.ai_write_per_min`, L-41). */
const AI_WRITE = {
  id: 'L-41',
  limit: 20,
  windowS: 60,
  key: 'user',
  limitSetting: 'ai_write_per_min',
} as const;

/** Plan writes share the design write rate (`limits.rate.design_write_per_min`, seed 019). */
const L_PLAN = {
  id: 'L-PLAN',
  limit: 60,
  windowS: 60,
  key: 'user',
  limitSetting: 'design_write_per_min',
} as const;

/**
 * Plan Studio API (PS1.6, 32-AI-DESIGN-STUDIO/03 §2). `status` and `generate` are declared before
 * `:id`. Body size is bounded by the contract limits (400 walls, 200 openings, 100 rooms).
 */
@Controller('plans')
// DS-010 (BF-081): every /plans route also accepts the web session cookie (with the CSRF check on
// writes) while `features.web_member_signin` is on. Bearer callers see no change.
@WebSession()
export class PlansController {
  constructor(
    private readonly plans: PlansService,
    private readonly planAi: PlanAiService,
    private readonly briefs: PlanBriefService,
    private readonly assistant: PlanAssistantService,
    private readonly exports: PlanExportsService,
    private readonly explainer: PlanExplainService,
    private readonly spatialExplainer: SpatialExplainService,
    private readonly interpreter: PlanInterpretService,
    private readonly glbs: PlanGlbService,
  ) {}

  @Get('status')
  @Access({ realm: 'app', auth: 'optional' })
  status(): Promise<PlanStatus> {
    return this.plans.status();
  }

  /**
   * DS-042 (D-DS-205): the Studio AI capabilities for this member, each with the gateway's reason.
   * Behind `features.plan_studio` (404 when off, as every plan route). Reads no plan. With the
   * seeds every capability reads off.
   */
  @Get('ai/status')
  @Access(READ)
  async aiStatus(@CurrentUser() actor: UserActor): Promise<PlanAiStatus> {
    await this.plans.assertOn();
    return this.planAi.status(actor);
  }

  /**
   * DS-044 (D-DS-233; proposal): read the person's words into a brief draft. Always answers: with
   * `plan_brief` off (every seed) the fixed reader answers (`reader: 'grammar'`, `fallback_reason`);
   * an AI refusal is never an error. Returns a brief, never a plan; stores nothing but the model
   * run when the model path runs. 404 while `features.plan_studio` is off (the module's code).
   */
  @Post('brief/read')
  @Access(WRITE)
  @RateLimit(AI_WRITE)
  @HttpCode(200)
  async readBrief(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(PlanBriefReadRequest)) body: PlanBriefReadRequest,
  ): Promise<PlanBriefReadResult> {
    await this.plans.assertOn();
    return this.briefs.read(actor, body.text);
  }

  /**
   * BF-110 (D-BF-1100, REVIEW): stateless interpret. The person's words, the design context (never
   * raw geometry) and the purpose in; an `InterpretResult` and who answered out. Needs no stored
   * plan. With every seed the rule-based reader answers (`fallback: 'switch_off'`); no switch is
   * changed here. 404 while `features.plan_studio` is off.
   */
  @Post('interpret')
  @Access(WRITE)
  @RateLimit(AI_WRITE)
  @HttpCode(200)
  async interpret(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(PlanInterpretRequest)) body: PlanInterpretRequest,
  ): Promise<PlanInterpretResponse> {
    await this.plans.assertOn();
    return this.interpreter.interpret(actor, body);
  }

  @Post('generate')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  @HttpCode(200)
  generate(
    @Body(new ZodPipe(GeneratePlanRequest)) body: GeneratePlanRequest,
  ): Promise<GeneratePlanResult> {
    return this.plans.generate(body.brief, body.site, body.engine);
  }

  /** DS-009: `?project_id=` lists one home project's plans. */
  @Get()
  @Access(READ)
  list(
    @CurrentUser() actor: UserActor,
    @Query(new ZodPipe(PlanListQuery)) query: PlanListQuery,
  ): Promise<PlanList> {
    return this.plans.list(actor, query.project_id);
  }

  @Post()
  @Access(WRITE)
  @RateLimit(L_PLAN)
  create(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(CreatePlan)) body: CreatePlan,
  ): Promise<PlanDetail> {
    return this.plans.create(actor, body);
  }

  @Get(':id')
  @Access(READ)
  get(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<PlanDetail> {
    return this.plans.get(actor, id);
  }

  /** DS-056: the bill of quantities of the current version (or `?version=n`), no rates. Owner
   * only (TODO(DS-059): shared roles). Declared with `:id` reads; no other `:id/...` route clashes. */
  @Get(':id/boq')
  @Access(READ)
  async boq(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Query(new ZodPipe(PlanBoqQuery)) query: PlanBoqQuery,
  ): Promise<PlanBoq | PlanMaterialBoq> {
    return (await this.plans.boqGrouped(actor, id, query)).boq;
  }

  /**
   * Scenario 2 W2.08: the finish schedule of a stored version, every surface with its finish and
   * area (quantities only). 403 for a member without access to the plan; 404 for a missing version.
   */
  @Get(':id/versions/:version/finish-schedule')
  @Access(READ)
  finishSchedule(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('version', versionInt) version: number,
    @Query(new ZodPipe(FinishScheduleQuery)) query: FinishScheduleQuery,
  ): Promise<FinishSchedule> {
    return this.plans.finishSchedule(actor, id, version, query);
  }

  /**
   * SI-002: the read-only Spatial Intelligence index of the current version, behind
   * `features.spatial_index` (404 when off). Uncalibrated and never a professional assessment.
   */
  @Get(':id/spatial-index')
  @Access(READ)
  spatialIndex(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
  ): Promise<SpatialIndex> {
    return this.plans.spatialIndex(actor, id);
  }

  /**
   * SI-008: one Spatial finding explained in plain words, recomputed from the stored plan. The
   * engine's template answers; a model may only reword it as prose (never a number). `spatial_findings`
   * gates it (404 when off).
   */
  @Post(':id/spatial-explain')
  @Access(WRITE)
  @RateLimit(AI_WRITE)
  @HttpCode(200)
  spatialExplain(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(SpatialExplainRequest)) body: SpatialExplainRequest,
  ): Promise<SpatialExplainResult> {
    return this.spatialExplainer.explain(actor, id, body);
  }

  /** SI-003: the confirm-geometry record of an uploaded plan (`spatial_capture`; 404 when off). */
  @Get(':id/spatial-capture')
  @Access(READ)
  getSpatialCapture(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
  ): Promise<SpatialCaptureRecord> {
    return this.plans.getSpatialCapture(actor, id);
  }

  /** SI-003: record the confirmations and the stored upload; needs the right to change the plan. */
  @Put(':id/spatial-capture')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  putSpatialCapture(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(PutSpatialCapture)) body: PutSpatialCapture,
  ): Promise<SpatialCaptureRecord> {
    return this.plans.putSpatialCapture(actor, id, body);
  }

  /** DS-053 (BF-141): the validation report of the current version (or `?version=n`). */
  @Get(':id/report')
  @Access(READ)
  report(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Query(new ZodPipe(PlanReportQuery)) query: PlanReportQuery,
  ): Promise<PlanValidationReport> {
    return this.plans.report(actor, id, query);
  }

  /** DS-056: the same as CSV, as a download (`units` picks metric or imperial). */
  @Get(':id/boq.csv')
  @Access(READ)
  @Header('Content-Type', 'text/csv; charset=utf-8')
  async boqCsv(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Query(new ZodPipe(PlanBoqQuery)) query: PlanBoqQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<string> {
    const { csv, filename } = await this.plans.boqCsv(actor, id, query);
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    return csv;
  }

  /**
   * DS-045 (D-DS-263; proposal): one plan assistant turn on the member's own stored plan. With
   * `plan_edit` off (every seed) the fixed reader answers (`reader: 'grammar'`). Returns a previewed
   * proposal, never a saved plan: it writes no plan or version. 409 when `version` is stale.
   */
  @Post(':id/assistant/turn')
  @Access(WRITE)
  @RateLimit(AI_WRITE)
  @HttpCode(200)
  assistantTurn(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(PlanAssistantTurnRequest)) body: PlanAssistantTurnRequest,
  ): Promise<PlanAssistantTurnResult> {
    return this.assistant.turn(actor, id, body);
  }

  /**
   * DS-046 (D-DS-272; proposal): "Why?" for one finding or one generated layout of the member's own
   * stored plan, grounded in the plan rule catalogue. The server recomputes the finding (or the
   * layouts) from the stored version; a rule id the checker does not raise there is a 404. With
   * `plan_explain` off (every seed) the rule-table template answers. Writes nothing.
   */
  @Post(':id/explain')
  @Access(WRITE)
  @RateLimit(AI_WRITE)
  @HttpCode(200)
  explain(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(PlanExplainRequest)) body: PlanExplainRequest,
  ): Promise<PlanExplainResult> {
    return this.explainer.explain(actor, id, body);
  }

  /** DS-063: drawing sheets made on the server (J-39). Owner only, while `features.plan_studio`
   * and `features.plan_sheets` are on. 201 for a new export, 200 for the active one. */
  @Post(':id/exports/sheets')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  async createSheets(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(CreatePlanSheets)) body: CreatePlanSheets,
    @Res({ passthrough: true }) res: Response,
  ): Promise<PlanExport> {
    const result = await this.exports.create(actor, id, body);
    res.status(result.status);
    return result.body;
  }

  /** SI-006: the one-page Spatial Snapshot PDF made on the server (owner only; read and remove it
   * with the export routes below). 201 for a new export, 200 for the active one. */
  @Post(':id/exports/spatial-snapshot')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  async createSpatialSnapshot(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(CreateSpatialSnapshot)) body: CreateSpatialSnapshot,
    @Res({ passthrough: true }) res: Response,
  ): Promise<PlanExport> {
    const result = await this.exports.createSpatialSnapshot(actor, id, body);
    res.status(result.status);
    return result.body;
  }

  /** Scenario 2 W2.10: the combined A3 drawing set made on the server (owner or editor; a viewer
   * gets 403). Read and remove it with the export routes below. 201 new, 200 the active one. */
  @Post(':id/exports/a3-set')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  async createA3Set(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(CreateA3Set)) body: CreateA3Set,
    @Res({ passthrough: true }) res: Response,
  ): Promise<PlanExport> {
    const result = await this.exports.createA3Set(actor, id, body);
    res.status(result.status);
    return result.body;
  }

  /**
   * AHS-P03.5: one piece's export (`part_glb` or `step_draft`) from its finished 3D preview, made on
   * the server and read and removed with the export routes below. Loads with read; a `step_draft`
   * needs commenter or above (403). 404 while `part_model` is off. 201 new, 200 the active one.
   */
  @Post(':id/exports/part')
  @Access(READ)
  @RateLimit(L_PLAN)
  async createPartExport(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(CreatePartExport)) body: CreatePartExport,
    @Res({ passthrough: true }) res: Response,
  ): Promise<PlanExport> {
    const result = await this.exports.createPartExport(actor, id, body);
    res.status(result.status);
    return result.body;
  }

  /**
   * Scenario 2 W2.09: the plan as a binary glTF (thick walls, floors, real models where their right
   * allows redistribution, boxes otherwise). Built on request and streamed, never stored. Declared
   * before `:id/exports/:exportId` so `glb` is not read as an export id.
   */
  @Get(':id/exports/glb')
  @Access(READ)
  @RateLimit(L_PLAN)
  @Header('Content-Type', 'model/gltf-binary')
  @Header('Cache-Control', 'private, no-store')
  async exportGlb(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Query(new ZodPipe(PlanGlbQuery)) q: PlanGlbQuery,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const out = await this.glbs.glb(actor, id, q.version);
    res.setHeader('Content-Disposition', `attachment; filename="plan-v${out.version}.glb"`);
    return new StreamableFile(Buffer.from(out.glb));
  }

  @Get(':id/exports/:exportId')
  @Access(READ)
  getExport(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('exportId', uuid) exportId: string,
  ): Promise<PlanExport> {
    return this.exports.get(actor, id, exportId);
  }

  @Delete(':id/exports/:exportId')
  @Access(WRITE)
  @HttpCode(204)
  async removeExport(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('exportId', uuid) exportId: string,
  ): Promise<void> {
    await this.exports.remove(actor, id, exportId);
  }

  @Put(':id')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  save(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(SavePlan)) body: SavePlan,
  ): Promise<PlanDetail> {
    return this.plans.save(actor, id, body);
  }

  @Delete(':id')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  @HttpCode(204)
  async remove(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<void> {
    await this.plans.remove(actor, id);
  }
}
