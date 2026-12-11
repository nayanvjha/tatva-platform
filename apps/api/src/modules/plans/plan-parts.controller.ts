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
  PartsQuery,
  type ApplyPartCommandsResult,
  type PartsView,
} from '@tatva/contracts';
import type { Response } from 'express';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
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

/**
 * AHS-P02.5 part B: the furniture part model of a plan. Read by any reader; edited by its owner or
 * an editor with the four part commands only (403 for a viewer, 404 for a stranger). 404 while
 * `features.part_model` is off.
 */
@Controller('plans')
@WebSession()
export class PlanPartsController {
  constructor(private readonly parts: PlanPartsService) {}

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
}
