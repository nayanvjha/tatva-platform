import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import {
  ApplyPartCommands,
  PartChecksRequest,
  PartProposalRequest,
  ApprovePartProposal,
  PartsQuery,
  RejectPartProposal,
  type ApplyPartCommandsResult,
  type PartCheckReport,
  type PartProposalResult,
  type PartsView,
} from '@tatva/contracts';
import type { Response } from 'express';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { PlanPartAiService } from './plan-part-ai.service';
import { PlanPartsService } from './plan-parts.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
const READ = {
  realm: 'app',
  auth: 'session',
  states: ['active', 'suspended'],
  role: 'any',
} as const;
const WRITE = { realm: 'app', auth: 'session', states: ['active'], role: 'any' } as const;
const L_PLAN = {
  id: 'L-PLAN',
  limit: 60,
  windowS: 60,
  key: 'user',
  limitSetting: 'design_write_per_min',
} as const;
/** AHS-P02.7: a proposal is a model call, so it shares the AI write rate (L-41), as plan AI does. */
const AI_WRITE = {
  id: 'L-41',
  limit: 20,
  windowS: 60,
  key: 'user',
  limitSetting: 'ai_write_per_min',
} as const;

/**
 * AHS-P02.5 part B: the furniture part model of a plan. Read by any reader; edited by its owner or
 * an editor with the four part commands only (403 for a viewer, 404 for a stranger). 404 while
 * `features.part_model` is off.
 */
@Controller('plans')
@WebSession()
export class PlanPartsController {
  constructor(
    private readonly parts: PlanPartsService,
    private readonly partAi: PlanPartAiService,
  ) {}

  @Get(':id/parts')
  @Access(READ)
  get(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Query(new ZodPipe(PartsQuery)) q: PartsQuery,
  ): Promise<PartsView> {
    return this.parts.get(actor, id, q.version);
  }

  /** One new plan version per call (one undo step); `Idempotency-Key` required. */
  @Post(':id/parts/apply')
  @HttpCode(200)
  @Access(WRITE)
  @RateLimit(L_PLAN)
  async apply(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(ApplyPartCommands)) body: ApplyPartCommands,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ApplyPartCommandsResult> {
    const result = await this.parts.apply(actor, id, body, key);
    if (result.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return result.body;
  }

  /**
   * AHS-P02.8: the part checks (doc 20 layers 1 to 3) of named pieces of one version, synchronous
   * and engine only: no Tatva AI call and nothing written. Any reader of that version.
   */
  @Post(':id/parts/checks')
  @HttpCode(200)
  @Access(READ)
  @RateLimit(L_PLAN)
  checks(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(PartChecksRequest)) body: PartChecksRequest,
  ): Promise<PartCheckReport> {
    return this.parts.checks(actor, id, body);
  }

  /**
   * AHS-P02.7: Tatva AI proposes a part model or a params edit for one piece from the person's
   * words (`Idempotency-Key` required). 201 with a proposal (never applied), a question or a
   * placement route; 403 for a viewer, 404 for a stranger or while `features.part_model` is off,
   * 409 on an old base version, 503 `AI_DISABLED` while `ai.capabilities.part_model` is off.
   */
  @Post(':id/parts/proposals')
  @HttpCode(201)
  @Access(WRITE)
  @RateLimit(AI_WRITE)
  async propose(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(PartProposalRequest)) body: PartProposalRequest,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<PartProposalResult> {
    const result = await this.partAi.propose(actor, id, body, key);
    if (result.replayed) res.setHeader('Idempotent-Replayed', 'true');
    res.status(result.status);
    return result.body;
  }

  /** AHS-P02.7: the caller's own stored proposal answer for this plan (404 for anyone else's). */
  @Get(':id/parts/proposals/:pid')
  @Access(READ)
  getProposal(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('pid', uuid) pid: string,
  ): Promise<PartProposalResult> {
    return this.partAi.get(actor, id, pid);
  }

  /**
   * AHS-P02.6: accept the caller's own stored Tatva AI part proposal as one new version
   * (`Idempotency-Key` required). Recorded on the run and its events, never in `approvals`.
   */
  @Post(':id/parts/proposals/:pid/approve')
  @HttpCode(200)
  @Access(WRITE)
  @RateLimit(L_PLAN)
  async approve(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('pid', uuid) pid: string,
    @Body(new ZodPipe(ApprovePartProposal)) body: ApprovePartProposal,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<ApplyPartCommandsResult> {
    const result = await this.parts.approve(actor, id, pid, body, key);
    if (result.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return result.body;
  }

  /** AHS-P02.6: turn down the caller's own stored proposal (204), the reason kept for AHS-P10.3. */
  @Post(':id/parts/proposals/:pid/reject')
  @HttpCode(204)
  @Access(WRITE)
  @RateLimit(L_PLAN)
  async reject(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('pid', uuid) pid: string,
    @Body(new ZodPipe(RejectPartProposal)) body: RejectPartProposal,
  ): Promise<void> {
    await this.parts.reject(actor, id, pid, body);
  }
}
