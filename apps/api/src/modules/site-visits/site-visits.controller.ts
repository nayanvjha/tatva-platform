import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import {
  ApproveExecution,
  ConfirmBody,
  CreateSiteVisit,
  ExecutionApprovalQuery,
  PutSiteMeasurements,
  SiteVisitListQuery,
  WithdrawExecutionApproval,
  type ExecutionApprovalState,
  type SiteVisitDetail,
  type SiteVisitList,
  type SiteVisitSubmitted,
  type SiteVisitSummary,
} from '@tatva/contracts';
import type { Response } from 'express';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { SiteVisitsService } from './site-visits.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
const READ = {
  realm: 'app',
  auth: 'session',
  states: ['active', 'suspended'],
  role: 'any',
} as const;
const OWNER_WRITE = { realm: 'app', auth: 'session', states: ['active'], role: 'any' } as const;
const PRO_READ = {
  realm: 'app',
  auth: 'session',
  states: ['active', 'suspended'],
  role: 'professional',
} as const;
const PRO_WRITE = {
  realm: 'app',
  auth: 'session',
  states: ['active'],
  role: 'professional',
} as const;
const L_PLAN = {
  id: 'L-PLAN',
  limit: 60,
  windowS: 60,
  key: 'user',
  limitSetting: 'design_write_per_min',
} as const;

/**
 * BF-141 running DS-055: the owner's site visit and approval routes (in `PLAN_ROUTE_NEEDS`, owner
 * only). Approval is a member's own session only (`auth: 'session'`): no service token, no worker.
 */
@Controller('plans')
@WebSession()
export class SiteVisitsOwnerController {
  constructor(private readonly visits: SiteVisitsService) {}

  @Post(':id/site-visits')
  @Access(OWNER_WRITE)
  @RateLimit(L_PLAN)
  async create(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(CreateSiteVisit)) body: CreateSiteVisit,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<SiteVisitSummary> {
    const result = await this.visits.create(actor, id, body, key);
    res.status(result.status);
    if (result.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return result.body;
  }

  @Get(':id/site-visits')
  @Access(READ)
  list(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<SiteVisitList> {
    return this.visits.list(actor, id);
  }

  @Post(':id/site-visits/:visitId/withdraw')
  @Access(OWNER_WRITE)
  @RateLimit(L_PLAN)
  @HttpCode(200)
  withdraw(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('visitId', uuid) visitId: string,
  ): Promise<SiteVisitSummary> {
    return this.visits.withdraw(actor, id, visitId);
  }

  @Get(':id/execution-approval')
  @Access(READ)
  approval(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Query(new ZodPipe(ExecutionApprovalQuery)) query: ExecutionApprovalQuery,
  ): Promise<ExecutionApprovalState> {
    return this.visits.approvalForOwner(actor, id, query.version);
  }

  @Post(':id/execution-approval/approve')
  @Access(OWNER_WRITE)
  @RateLimit(L_PLAN)
  @HttpCode(200)
  approve(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(ApproveExecution)) body: ApproveExecution,
  ): Promise<ExecutionApprovalState> {
    return this.visits.approve(actor, { kind: 'owner', planId: id }, body);
  }

  @Post(':id/execution-approval/withdraw')
  @Access(OWNER_WRITE)
  @RateLimit(L_PLAN)
  @HttpCode(200)
  withdrawApproval(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(WithdrawExecutionApproval)) body: WithdrawExecutionApproval,
  ): Promise<ExecutionApprovalState> {
    return this.visits.withdrawApproval(actor, { kind: 'owner', planId: id }, body);
  }
}

/** BF-141 running DS-055: the visitor's routes (their own visits only; anyone else gets 404). */
@Controller('site-visits')
@WebSession()
export class SiteVisitsController {
  constructor(private readonly visits: SiteVisitsService) {}

  @Get()
  @Access(PRO_READ)
  list(
    @CurrentUser() actor: UserActor,
    @Query(new ZodPipe(SiteVisitListQuery)) query: SiteVisitListQuery,
  ): Promise<SiteVisitList> {
    return this.visits.visitorList(actor, query);
  }

  @Get(':visitId')
  @Access(PRO_READ)
  detail(
    @CurrentUser() actor: UserActor,
    @Param('visitId', uuid) visitId: string,
  ): Promise<SiteVisitDetail> {
    return this.visits.visitorDetail(actor, visitId);
  }

  @Put(':visitId/measurements')
  @Access(PRO_WRITE)
  @RateLimit(L_PLAN)
  measurements(
    @CurrentUser() actor: UserActor,
    @Param('visitId', uuid) visitId: string,
    @Body(new ZodPipe(PutSiteMeasurements)) body: PutSiteMeasurements,
  ): Promise<SiteVisitDetail> {
    return this.visits.putMeasurements(actor, visitId, body);
  }

  @Post(':visitId/submit')
  @Access(PRO_WRITE)
  @RateLimit(L_PLAN)
  @HttpCode(200)
  submit(
    @CurrentUser() actor: UserActor,
    @Param('visitId', uuid) visitId: string,
    @Body(new ZodPipe(ConfirmBody)) _body: ConfirmBody,
  ): Promise<SiteVisitSubmitted> {
    return this.visits.submit(actor, visitId);
  }
}

/** BF-141 running DS-055: the reviewing professional's half of execution approval. */
@Controller('plan-reviews')
@WebSession()
export class ReviewerApprovalController {
  constructor(private readonly visits: SiteVisitsService) {}

  @Get(':reviewId/execution-approval')
  @Access(PRO_READ)
  approval(
    @CurrentUser() actor: UserActor,
    @Param('reviewId', uuid) reviewId: string,
    @Query(new ZodPipe(ExecutionApprovalQuery)) query: ExecutionApprovalQuery,
  ): Promise<ExecutionApprovalState> {
    return this.visits.approvalForReviewer(actor, reviewId, query.version);
  }

  @Post(':reviewId/execution-approval/approve')
  @Access(PRO_WRITE)
  @RateLimit(L_PLAN)
  @HttpCode(200)
  approve(
    @CurrentUser() actor: UserActor,
    @Param('reviewId', uuid) reviewId: string,
    @Body(new ZodPipe(ApproveExecution)) body: ApproveExecution,
  ): Promise<ExecutionApprovalState> {
    return this.visits.approve(actor, { kind: 'reviewer', reviewId }, body);
  }

  @Post(':reviewId/execution-approval/withdraw')
  @Access(PRO_WRITE)
  @RateLimit(L_PLAN)
  @HttpCode(200)
  withdraw(
    @CurrentUser() actor: UserActor,
    @Param('reviewId', uuid) reviewId: string,
    @Body(new ZodPipe(WithdrawExecutionApproval)) body: WithdrawExecutionApproval,
  ): Promise<ExecutionApprovalState> {
    return this.visits.withdrawApproval(actor, { kind: 'reviewer', reviewId }, body);
  }
}
