import { Body, Controller, Get, Headers, Param, ParseUUIDPipe, Post, Res } from '@nestjs/common';
import { SendPlanToConversation, type ConversationPlan, type Message } from '@tatva/contracts';
import type { Response } from 'express';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { PlanSendService } from './plan-send.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
const READ = {
  realm: 'app',
  auth: 'session',
  states: ['active', 'suspended'],
  role: 'any',
} as const;
/** Sending is a homeowner's message (as a brief share): role homeowner, an active account. */
const HOMEOWNER_WRITE = {
  realm: 'app',
  auth: 'session',
  states: ['active'],
  role: 'homeowner',
} as const;
const L_PLAN = {
  id: 'L-PLAN',
  limit: 60,
  windowS: 60,
  key: 'user',
  limitSetting: 'design_write_per_min',
} as const;

/**
 * BF-140 running DS-061: send a plan into a conversation (owner only, Idempotency-Key), and the
 * conversation participant's read. Registered before `PlansController` so `by-conversation` is not
 * read as a plan id.
 */
@Controller('plans')
@WebSession()
export class PlanSendController {
  constructor(private readonly sender: PlanSendService) {}

  @Get('by-conversation/:conversationId/:planId')
  @Access(READ)
  byConversation(
    @CurrentUser() actor: UserActor,
    @Param('conversationId', uuid) conversationId: string,
    @Param('planId', uuid) planId: string,
  ): Promise<ConversationPlan> {
    return this.sender.byConversation(actor, conversationId, planId);
  }

  @Post(':id/send')
  @Access(HOMEOWNER_WRITE)
  @RateLimit(L_PLAN)
  async send(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(SendPlanToConversation)) body: SendPlanToConversation,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Message> {
    const result = await this.sender.send(actor, id, body, key);
    res.status(result.status);
    if (result.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return result.body;
  }
}
