import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import {
  CreatePlanReview,
  CreateReviewComment,
  DeclinePlanReview,
  ReviewerListQuery,
  SubmitPlanReview,
  UpdateReviewComment,
  type PlanReviewDetail,
  type PlanReviewList,
  type PlanReviewOwnerDetail,
  type PlanReviewSummary,
  type ReviewCandidateList,
  type ReviewComment,
  type ReviewerRequestList,
} from '@tatva/contracts';
import type { Response } from 'express';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { PlanReviewsService } from './plan-reviews.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
const READ = {
  realm: 'app',
  auth: 'session',
  states: ['active', 'suspended'],
  role: 'any',
} as const;
/** The owner asks and withdraws from an active account (any role: the plan owner's own plan). */
const OWNER_WRITE = { realm: 'app', auth: 'session', states: ['active'], role: 'any' } as const;
/** Reviewer routes: an active professional account, signed in as a professional. */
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
/** Owner writes share the plan write rate (L-PLAN); reviewer writes share it per reviewer. */
const L_PLAN = {
  id: 'L-PLAN',
  limit: 60,
  windowS: 60,
  key: 'user',
  limitSetting: 'design_write_per_min',
} as const;

/**
 * BF-141 running DS-054: the owner's review routes under `/plans/:id/reviews` (in
 * `PLAN_ROUTE_NEEDS`, owner only). Registered before `PlansController`, so `review-candidates` is
 * not read as a plan route. Every route is 404 while `features.plan_review` is off, except the
 * candidates read, which says `enabled: false` so the dialog can explain.
 */
@Controller('plans')
@WebSession()
export class PlanReviewsOwnerController {
  constructor(private readonly reviews: PlanReviewsService) {}

  @Get(':id/review-candidates')
  @Access(READ)
  candidates(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
  ): Promise<ReviewCandidateList> {
    return this.reviews.candidates(actor, id);
  }

  @Post(':id/reviews')
  @Access(OWNER_WRITE)
  @RateLimit(L_PLAN)
  async create(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(CreatePlanReview)) body: CreatePlanReview,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<PlanReviewSummary> {
    const result = await this.reviews.create(actor, id, body, key);
    res.status(result.status);
    if (result.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return result.body;
  }

  @Get(':id/reviews')
  @Access(READ)
  list(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<PlanReviewList> {
    return this.reviews.list(actor, id);
  }

  @Get(':id/reviews/:reviewId')
  @Access(READ)
  detail(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('reviewId', uuid) reviewId: string,
  ): Promise<PlanReviewOwnerDetail> {
    return this.reviews.ownerDetail(actor, id, reviewId);
  }

  @Post(':id/reviews/:reviewId/withdraw')
  @Access(OWNER_WRITE)
  @RateLimit(L_PLAN)
  @HttpCode(200)
  withdraw(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('reviewId', uuid) reviewId: string,
  ): Promise<PlanReviewSummary> {
    return this.reviews.withdraw(actor, id, reviewId);
  }

  @Post(':id/reviews/:reviewId/remove')
  @Access(OWNER_WRITE)
  @RateLimit(L_PLAN)
  @HttpCode(200)
  remove(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('reviewId', uuid) reviewId: string,
  ): Promise<PlanReviewSummary> {
    return this.reviews.remove(actor, id, reviewId);
  }
}

/**
 * BF-141 running DS-054: the reviewer's routes. A request is its own grant to one version (not a
 * plan membership), so these are not plan routes; a non-party gets 404.
 */
@Controller('plan-reviews')
@WebSession()
export class PlanReviewsController {
  constructor(private readonly reviews: PlanReviewsService) {}

  @Get()
  @Access(PRO_READ)
  list(
    @CurrentUser() actor: UserActor,
    @Query(new ZodPipe(ReviewerListQuery)) query: ReviewerListQuery,
  ): Promise<ReviewerRequestList> {
    return this.reviews.reviewerList(actor, query);
  }

  @Get(':reviewId')
  @Access(PRO_READ)
  detail(
    @CurrentUser() actor: UserActor,
    @Param('reviewId', uuid) reviewId: string,
  ): Promise<PlanReviewDetail> {
    return this.reviews.reviewerDetail(actor, reviewId);
  }

  @Post(':reviewId/accept')
  @Access(PRO_WRITE)
  @RateLimit(L_PLAN)
  @HttpCode(200)
  accept(
    @CurrentUser() actor: UserActor,
    @Param('reviewId', uuid) reviewId: string,
  ): Promise<PlanReviewSummary> {
    return this.reviews.accept(actor, reviewId);
  }

  @Post(':reviewId/decline')
  @Access(PRO_WRITE)
  @RateLimit(L_PLAN)
  @HttpCode(200)
  decline(
    @CurrentUser() actor: UserActor,
    @Param('reviewId', uuid) reviewId: string,
    @Body(new ZodPipe(DeclinePlanReview)) body: DeclinePlanReview,
  ): Promise<PlanReviewSummary> {
    return this.reviews.decline(actor, reviewId, body);
  }

  @Post(':reviewId/comments')
  @Access(PRO_WRITE)
  @RateLimit(L_PLAN)
  addComment(
    @CurrentUser() actor: UserActor,
    @Param('reviewId', uuid) reviewId: string,
    @Body(new ZodPipe(CreateReviewComment)) body: CreateReviewComment,
  ): Promise<ReviewComment> {
    return this.reviews.addComment(actor, reviewId, body);
  }

  @Patch(':reviewId/comments/:commentId')
  @Access(PRO_WRITE)
  @RateLimit(L_PLAN)
  editComment(
    @CurrentUser() actor: UserActor,
    @Param('reviewId', uuid) reviewId: string,
    @Param('commentId', uuid) commentId: string,
    @Body(new ZodPipe(UpdateReviewComment)) body: UpdateReviewComment,
  ): Promise<ReviewComment> {
    return this.reviews.editComment(actor, reviewId, commentId, body);
  }

  @Delete(':reviewId/comments/:commentId')
  @Access(PRO_WRITE)
  @RateLimit(L_PLAN)
  @HttpCode(204)
  async deleteComment(
    @CurrentUser() actor: UserActor,
    @Param('reviewId', uuid) reviewId: string,
    @Param('commentId', uuid) commentId: string,
  ): Promise<void> {
    await this.reviews.deleteComment(actor, reviewId, commentId);
  }

  @Post(':reviewId/submit')
  @Access(PRO_WRITE)
  @RateLimit(L_PLAN)
  @HttpCode(200)
  submit(
    @CurrentUser() actor: UserActor,
    @Param('reviewId', uuid) reviewId: string,
    @Body(new ZodPipe(SubmitPlanReview)) body: SubmitPlanReview,
  ): Promise<PlanReviewSummary> {
    return this.reviews.submit(actor, reviewId, body);
  }
}
