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
  type Estimate,
  type EstimateDiff,
  type EstimateList,
  type Project,
  type ProjectList,
} from '@tatva/contracts';
import { z } from 'zod';
import { Access } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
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
 */
@Controller()
export class ProjectRecordController {
  constructor(private readonly projects: ProjectRecordService) {}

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
  @Access(READ)
  list(
    @CurrentUser() actor: UserActor,
    @Query(new ZodPipe(ProjectListQuery)) query: ProjectListQuery,
  ): Promise<ProjectList> {
    return this.projects.list(actor, query);
  }

  @Get('projects/:id')
  @Access(READ)
  get(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<Project> {
    return this.projects.get(actor, id);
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
  async nudge(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<void> {
    await this.projects.nudge(actor, id);
  }

  @Get('projects/:id/estimates')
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
  @Access(READ)
  getEstimate(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('v', version) v: number,
  ): Promise<Estimate> {
    return this.projects.getEstimate(actor, id, v);
  }

  /** Scenario 2 W3.07: has the plan changed since this version was filled from it? */
  @Get('projects/:id/estimates/:v/staleness')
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
