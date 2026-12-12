import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import {
  AcceptEstimateBody,
  CancelProjectBody,
  CreateProjectBody,
  DeclineEstimateBody,
  EstimateDraftBody,
  FillFromDesignBody,
  FillFromPlan,
  type FillFromPlanResult,
  type EstimateStaleness,
  FillFromQuotationBody,
  LinkProjectDesignBody,
  PatchProjectBody,
  ProjectListQuery,
  SendEstimateBody,
  AddEvidenceBody,
  FixIssueBody,
  IssueListQuery,
  ProjectActivityQuery,
  type ProjectActivityPage,
  PatchIssueBody,
  RaiseIssueBody,
  ReopenIssueBody,
  type IssueDetail,
  type IssueList,
  ConfirmMilestoneBody,
  MoveMilestoneBody,
  NudgeProjectBody,
  StartMilestoneBody,
  SubmitMilestoneBody,
  type MilestoneDetail,
  type MilestoneList,
  type ProjectEvidence,
  CheckHandoverLineBody,
  CreateProjectExportBody,
  RequestHandoverBody,
  WithdrawHandoverBody,
  CloseProjectBody,
  type ProjectClosure,
  type HandoverLine,
  type HandoverSummary,
  type ProjectExport,
  type Estimate,
  type EstimateDiff,
  type EstimateList,
  type Project,
  type ProjectList,
} from '@tatva/contracts';
import { z } from 'zod';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { ProjectActivityService } from './project-activity.service';
import { ProjectCloseService } from './project-close.service';
import { ProjectHandoverService } from './project-handover.service';
import { ProjectIssuesService } from './project-issues.service';
import { ProjectMilestonesService } from './project-milestones.service';
import { ProjectRecordService } from './project-record.service';

/** A malformed id or version answers 404, as another member's project (no 403 leak). */
const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
const version = new ParseIntPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
const DiffQuery = z
  .object({ against: z.coerce.number().int().min(1).max(999).optional() })
  .strict();

/** Reads: active and suspended members, either side (suspended members read only, MVP-D-080). */
const READ = {
  realm: 'app',
  auth: 'session',
  states: ['active', 'suspended'],
  role: 'any',
} as const;
/** Writes either side may make (cancel). */
const WRITE = { realm: 'app', auth: 'session', states: ['active'], role: 'any' } as const;
const PROFESSIONAL = {
  realm: 'app',
  auth: 'session',
  states: ['active'],
  role: 'professional',
} as const;
const HOMEOWNER = { realm: 'app', auth: 'session', states: ['active'], role: 'homeowner' } as const;

/**
 * Projects a professional may start per day, from `limits.rate.project_create_per_day` (D-PR1-20). The
 * service also counts the table, so the limit holds across Valkey restarts; per-project limits (sends per
 * hour, nudges per day) are counted from the tables only (D-PR1-35).
 */
const CREATE = {
  id: 'L-PR-1',
  limit: 10,
  windowS: 86_400,
  key: 'user',
  limitSetting: 'project_create_per_day',
} as const;

/**
 * Project record, Part 1 (PR1.2; D-PR1-11, D-PR1-17). Every route answers NOT_FOUND while
 * `features.project_record` is off, and to anyone who is not the homeowner or the professional of the
 * project. Routes for one side answer NOT_FOUND to the other side as well.
 *
 * MVP-T16: the homeowner's decisions also work from the web member session (`@WebSession()`, per
 * route): reading the record, accepting or declining an estimate, confirming a milestone and
 * accepting or reopening a fixed issue. A cookie write must pass the CSRF check. Drafting, sending
 * and every professional action stay bearer-only (the phone).
 */
@Controller()
export class ProjectRecordController {
  constructor(
    private readonly projects: ProjectRecordService,
    private readonly milestones: ProjectMilestonesService,
    private readonly issues: ProjectIssuesService,
    private readonly handover: ProjectHandoverService,
    private readonly closing: ProjectCloseService,
    private readonly activity: ProjectActivityService,
  ) {}

  @Post('conversations/:id/projects')
  @Access(PROFESSIONAL)
  @RateLimit(CREATE)
  @HttpCode(201)
  create(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(CreateProjectBody)) body: CreateProjectBody,
  ): Promise<Project> {
    return this.projects.create(actor, id, body);
  }

  @Get('projects')
  @WebSession()
  @Access(READ)
  list(
    @CurrentUser() actor: UserActor,
    @Query(new ZodPipe(ProjectListQuery)) query: ProjectListQuery,
  ): Promise<ProjectList> {
    return this.projects.list(actor, query);
  }

  @Get('projects/:id')
  @WebSession()
  @Access(READ)
  get(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<Project> {
    return this.projects.get(actor, id);
  }

  // P0.2: the job's history, newest first, from `project_events`. Authorised as GET /projects/:id
  // (either side, NOT_FOUND to anyone else); each row shows only what the reader's side may see.
  @Get('projects/:id/activity')
  @WebSession()
  @Access(READ)
  listActivity(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Query(new ZodPipe(ProjectActivityQuery)) query: ProjectActivityQuery,
  ): Promise<ProjectActivityPage> {
    return this.activity.list(actor, id, query);
  }

  @Patch('projects/:id')
  @Access(PROFESSIONAL)
  patch(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(PatchProjectBody)) body: PatchProjectBody,
  ): Promise<Project> {
    return this.projects.patch(actor, id, body);
  }

  @Put('projects/:id/design')
  @Access(HOMEOWNER)
  linkDesign(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(LinkProjectDesignBody)) body: LinkProjectDesignBody,
  ): Promise<Project> {
    return this.projects.linkDesign(actor, id, body.design_project_id);
  }

  @Post('projects/:id/cancel')
  @Access(WRITE)
  @HttpCode(200)
  cancel(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(CancelProjectBody)) body: CancelProjectBody,
  ): Promise<Project> {
    return this.projects.cancel(actor, id, body);
  }

  @Post('projects/:id/nudge')
  @Access(PROFESSIONAL)
  @HttpCode(204)
  async nudge(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(NudgeProjectBody.optional())) body: NudgeProjectBody | undefined,
  ): Promise<void> {
    // W4.04: with a milestone, a reminder of that submitted milestone; W4.01: with an issue, a reminder
    // of that fixed snag; else the estimate nudge.
    if (body?.milestone_id) await this.milestones.nudge(actor, id, body.milestone_id);
    else if (body?.issue_id) await this.issues.nudge(actor, id, body.issue_id);
    else await this.projects.nudge(actor, id);
  }

  // Scenario 2 W4.04 agreed milestones (PR-2).

  @Get('projects/:id/milestones')
  @WebSession()
  @Access(READ)
  listMilestones(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
  ): Promise<MilestoneList> {
    return this.milestones.list(actor, id);
  }

  @Get('projects/:id/milestones/:mid')
  @WebSession()
  @Access(READ)
  getMilestone(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('mid', uuid) mid: string,
  ): Promise<MilestoneDetail> {
    return this.milestones.get(actor, id, mid);
  }

  @Post('projects/:id/milestones/:mid/start')
  @Access(PROFESSIONAL)
  @HttpCode(200)
  startMilestone(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('mid', uuid) mid: string,
    @Body(new ZodPipe(StartMilestoneBody.optional())) _body: StartMilestoneBody | undefined,
  ): Promise<MilestoneDetail> {
    return this.milestones.start(actor, id, mid);
  }

  @Post('projects/:id/milestones/:mid/submit')
  @Access(PROFESSIONAL)
  @HttpCode(200)
  submitMilestone(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('mid', uuid) mid: string,
    @Body(new ZodPipe(SubmitMilestoneBody)) body: SubmitMilestoneBody,
  ): Promise<MilestoneDetail> {
    return this.milestones.submit(actor, id, mid, body);
  }

  @Post('projects/:id/milestones/:mid/move')
  @Access(PROFESSIONAL)
  @HttpCode(200)
  moveMilestone(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('mid', uuid) mid: string,
    @Body(new ZodPipe(MoveMilestoneBody)) body: MoveMilestoneBody,
  ): Promise<MilestoneDetail> {
    return this.milestones.move(actor, id, mid, body);
  }

  @Post('projects/:id/milestones/:mid/confirm')
  @WebSession()
  @Access(HOMEOWNER)
  @HttpCode(200)
  confirmMilestone(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('mid', uuid) mid: string,
    @Body(new ZodPipe(ConfirmMilestoneBody)) body: ConfirmMilestoneBody,
  ): Promise<MilestoneDetail> {
    return this.milestones.confirm(actor, id, mid, body);
  }

  @Post('projects/:id/evidence')
  @Access(WRITE)
  addEvidence(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(AddEvidenceBody)) body: AddEvidenceBody,
  ): Promise<ProjectEvidence> {
    return this.milestones.addEvidence(actor, id, body);
  }

  // Scenario 2 W4.01 snag list (PR-3). Either seat; the service checks owner and other-side rules.

  @Get('projects/:id/issues')
  @WebSession()
  @Access(READ)
  listIssues(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Query(new ZodPipe(IssueListQuery)) query: IssueListQuery,
  ): Promise<IssueList> {
    return this.issues.list(actor, id, query);
  }

  @Post('projects/:id/issues')
  @Access(WRITE)
  raiseIssue(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(RaiseIssueBody)) body: RaiseIssueBody,
  ): Promise<IssueDetail> {
    return this.issues.raise(actor, id, body);
  }

  @Get('projects/:id/issues/:iid')
  @WebSession()
  @Access(READ)
  getIssue(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('iid', uuid) iid: string,
  ): Promise<IssueDetail> {
    return this.issues.get(actor, id, iid);
  }

  @Patch('projects/:id/issues/:iid')
  @Access(WRITE)
  patchIssue(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('iid', uuid) iid: string,
    @Body(new ZodPipe(PatchIssueBody)) body: PatchIssueBody,
  ): Promise<IssueDetail> {
    return this.issues.patch(actor, id, iid, body);
  }

  @Post('projects/:id/issues/:iid/start')
  @Access(WRITE)
  @HttpCode(200)
  startIssue(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('iid', uuid) iid: string,
  ): Promise<IssueDetail> {
    return this.issues.start(actor, id, iid);
  }

  @Post('projects/:id/issues/:iid/fix')
  @Access(WRITE)
  @HttpCode(200)
  fixIssue(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('iid', uuid) iid: string,
    @Body(new ZodPipe(FixIssueBody)) body: FixIssueBody,
  ): Promise<IssueDetail> {
    return this.issues.fix(actor, id, iid, body);
  }

  @Post('projects/:id/issues/:iid/accept')
  @WebSession()
  @Access(WRITE)
  @HttpCode(200)
  acceptIssue(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('iid', uuid) iid: string,
  ): Promise<IssueDetail> {
    return this.issues.accept(actor, id, iid);
  }

  @Post('projects/:id/issues/:iid/reopen')
  @WebSession()
  @Access(WRITE)
  @HttpCode(200)
  reopenIssue(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('iid', uuid) iid: string,
    @Body(new ZodPipe(ReopenIssueBody)) body: ReopenIssueBody,
  ): Promise<IssueDetail> {
    return this.issues.reopen(actor, id, iid, body);
  }

  // Scenario 2 W4.02 structured handover (PR-3). The professional requests, withdraws and checks lines
  // (the homeowner reads NOT_FOUND on those, as on every one-seat route); either side reads the summary
  // and asks for the pack. Acceptance and close are W4.03.

  @Post('projects/:id/handover/request')
  @Access(PROFESSIONAL)
  @HttpCode(200)
  requestHandover(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(RequestHandoverBody)) body: RequestHandoverBody,
  ): Promise<HandoverSummary> {
    return this.handover.request(actor, id, body);
  }

  @Post('projects/:id/handover/withdraw')
  @Access(PROFESSIONAL)
  @HttpCode(200)
  withdrawHandover(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(WithdrawHandoverBody)) _body: WithdrawHandoverBody,
  ): Promise<HandoverSummary> {
    return this.handover.withdraw(actor, id);
  }

  @Put('projects/:id/handover/lines/:lineKey')
  @Access(PROFESSIONAL)
  checkHandoverLine(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('lineKey', uuid) lineKey: string,
    @Body(new ZodPipe(CheckHandoverLineBody)) body: CheckHandoverLineBody,
  ): Promise<HandoverLine> {
    return this.handover.checkLine(actor, id, lineKey, body);
  }

  // Scenario 2 W4.03 controlled job closure (PR-3): the homeowner accepts handover and the job closes;
  // either side reads the closure list. Staff have no route (D-PR-18); Tatva AI never reaches these.
  @Post('projects/:id/close')
  @Access(HOMEOWNER)
  @HttpCode(200)
  closeProject(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(CloseProjectBody)) body: CloseProjectBody,
  ): Promise<ProjectClosure> {
    return this.closing.close(actor, id, body);
  }

  @Get('projects/:id/closure')
  @Access(READ)
  getProjectClosure(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
  ): Promise<ProjectClosure> {
    return this.closing.closure(actor, id);
  }

  @Get('projects/:id/handover')
  @Access(READ)
  getHandover(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
  ): Promise<HandoverSummary> {
    return this.handover.summary(actor, id);
  }

  @Post('projects/:id/exports')
  @Access(WRITE)
  @HttpCode(202)
  createProjectExport(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(CreateProjectExportBody)) _body: CreateProjectExportBody,
  ): Promise<ProjectExport> {
    return this.handover.createExport(actor, id);
  }

  @Get('projects/:id/exports/:exportId')
  @Access(READ)
  getProjectExport(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('exportId', uuid) exportId: string,
  ): Promise<ProjectExport> {
    return this.handover.getExport(actor, id, exportId);
  }

  @Get('projects/:id/estimates')
  @WebSession()
  @Access(READ)
  listEstimates(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
  ): Promise<EstimateList> {
    return this.projects.listEstimates(actor, id);
  }

  @Put('projects/:id/estimates/draft')
  @Access(PROFESSIONAL)
  putDraft(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(EstimateDraftBody)) body: EstimateDraftBody,
  ): Promise<Estimate> {
    return this.projects.putDraft(actor, id, body);
  }

  @Post('projects/:id/estimates/draft/fill-from-design')
  @Access(PROFESSIONAL)
  @HttpCode(200)
  fillFromDesign(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(FillFromDesignBody)) _body: FillFromDesignBody,
  ): Promise<Estimate> {
    return this.projects.fillFromDesign(actor, id);
  }

  /** Scenario 2 W3.06: lines from the linked plan's BOQ (the job's professional only). */
  @Post('projects/:id/estimates/draft/fill-from-plan')
  @Access(PROFESSIONAL)
  @HttpCode(200)
  fillFromPlan(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(FillFromPlan)) body: FillFromPlan,
  ): Promise<FillFromPlanResult> {
    return this.projects.fillFromPlan(actor, id, body);
  }

  @Post('projects/:id/estimates/draft/fill-from-quotation')
  @Access(PROFESSIONAL)
  @HttpCode(200)
  fillFromQuotation(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(FillFromQuotationBody)) body: FillFromQuotationBody,
  ): Promise<Estimate> {
    return this.projects.fillFromQuotation(actor, id, body.document_id);
  }

  @Post('projects/:id/estimates/draft/send')
  @Access(PROFESSIONAL)
  @HttpCode(200)
  send(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(SendEstimateBody)) body: SendEstimateBody,
  ): Promise<Estimate> {
    return this.projects.send(actor, id, body);
  }

  @Get('projects/:id/estimates/:v')
  @WebSession()
  @Access(READ)
  getEstimate(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('v', version) v: number,
  ): Promise<Estimate> {
    return this.projects.getEstimate(actor, id, v);
  }

  /**
   * Scenario 2 W3.07: has the plan changed since this version was filled from it? MVP-T28: the web
   * member session reads it too, so the web estimate page disables Accept as the phone does.
   */
  @Get('projects/:id/estimates/:v/staleness')
  @WebSession()
  @Access(READ)
  staleness(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('v', version) v: number,
  ): Promise<EstimateStaleness> {
    return this.projects.staleness(actor, id, v);
  }

  /** Scenario 2 W3.07: the draft's plan lines take the plan's current quantities (professional). */
  @Post('projects/:id/estimates/draft/recalculate-from-plan')
  @Access(PROFESSIONAL)
  @HttpCode(200)
  recalculateFromPlan(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
  ): Promise<Estimate> {
    return this.projects.recalculateFromPlan(actor, id);
  }

  @Get('projects/:id/estimates/:v/diff')
  @Access(READ)
  diff(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('v', version) v: number,
    @Query(new ZodPipe(DiffQuery)) query: z.infer<typeof DiffQuery>,
  ): Promise<EstimateDiff> {
    return this.projects.diff(actor, id, v, query.against);
  }

  @Post('projects/:id/estimates/:v/accept')
  @WebSession()
  @Access(HOMEOWNER)
  @HttpCode(200)
  accept(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('v', version) v: number,
    @Body(new ZodPipe(AcceptEstimateBody)) body: AcceptEstimateBody,
  ): Promise<Project> {
    return this.projects.accept(actor, id, v, body);
  }

  @Post('projects/:id/estimates/:v/decline')
  @WebSession()
  @Access(HOMEOWNER)
  @HttpCode(200)
  decline(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('v', version) v: number,
    @Body(new ZodPipe(DeclineEstimateBody)) body: DeclineEstimateBody,
  ): Promise<Project> {
    return this.projects.decline(actor, id, v, body);
  }
}
