import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  CreatePlanReply,
  CreatePlanThread,
  EditPlanComment,
  MarkPlanCommentsRead,
  PlanThreadsQuery,
  type PlanThread,
  type PlanThreadList,
} from '@tatva/contracts';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { PlanCommentsService } from './plan-comments.service';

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
 * BF-140 running DS-060: comment threads on a plan. Every route checks `planAccess(need: 'comment')`
 * (owner, editor, commenter); viewers and link holders get 404. `threads/read` is declared before
 * `threads/:threadId/...`.
 */
@Controller('plans')
@WebSession()
export class PlanCommentsController {
  constructor(private readonly comments: PlanCommentsService) {}

  @Get(':id/threads')
  @Access(READ)
  list(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Query(new ZodPipe(PlanThreadsQuery)) query: PlanThreadsQuery,
  ): Promise<PlanThreadList> {
    return this.comments.list(actor, id, query);
  }

  @Post(':id/threads/read')
  @Access(READ)
  @HttpCode(204)
  async read(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(MarkPlanCommentsRead)) body: MarkPlanCommentsRead,
  ): Promise<void> {
    await this.comments.markRead(actor, id, body.at);
  }

  @Post(':id/threads')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  createThread(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(CreatePlanThread)) body: CreatePlanThread,
  ): Promise<PlanThread> {
    return this.comments.createThread(actor, id, body);
  }

  @Post(':id/threads/:threadId/comments')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  reply(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('threadId', uuid) threadId: string,
    @Body(new ZodPipe(CreatePlanReply)) body: CreatePlanReply,
  ): Promise<PlanThread> {
    return this.comments.reply(actor, id, threadId, body);
  }

  @Post(':id/threads/:threadId/resolve')
  @Access(WRITE)
  @HttpCode(200)
  resolve(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('threadId', uuid) threadId: string,
  ): Promise<PlanThread> {
    return this.comments.resolve(actor, id, threadId, true);
  }

  @Post(':id/threads/:threadId/reopen')
  @Access(WRITE)
  @HttpCode(200)
  reopen(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('threadId', uuid) threadId: string,
  ): Promise<PlanThread> {
    return this.comments.resolve(actor, id, threadId, false);
  }

  @Patch(':id/comments/:commentId')
  @Access(WRITE)
  edit(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('commentId', uuid) commentId: string,
    @Body(new ZodPipe(EditPlanComment)) body: EditPlanComment,
  ): Promise<PlanThread> {
    return this.comments.edit(actor, id, commentId, body);
  }

  @Delete(':id/comments/:commentId')
  @Access(WRITE)
  @HttpCode(204)
  async remove(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('commentId', uuid) commentId: string,
  ): Promise<void> {
    await this.comments.remove(actor, id, commentId);
  }
}
