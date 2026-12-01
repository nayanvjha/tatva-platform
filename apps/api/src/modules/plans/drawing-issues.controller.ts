import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { CreateDrawingIssue, type DrawingIssue, type DrawingIssueList } from '@tatva/contracts';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { DrawingIssuesService } from './drawing-issues.service';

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

/** Scenario 2 W1.09: drawing issues with revision letters (`/plans/{id}/issues`). */
@Controller('plans')
@WebSession()
export class DrawingIssuesController {
  constructor(private readonly issues: DrawingIssuesService) {}

  @Post(':id/issues')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  @HttpCode(201)
  create(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(CreateDrawingIssue)) body: CreateDrawingIssue,
  ): Promise<DrawingIssue> {
    return this.issues.create(actor, id, body);
  }

  @Get(':id/issues')
  @Access(READ)
  list(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<DrawingIssueList> {
    return this.issues.list(actor, id);
  }

  @Get(':id/issues/:issueId')
  @Access(READ)
  get(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('issueId', uuid) issueId: string,
  ): Promise<DrawingIssue> {
    return this.issues.get(actor, id, issueId);
  }

  @Post(':id/issues/:issueId/retry')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  @HttpCode(200)
  retry(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('issueId', uuid) issueId: string,
  ): Promise<DrawingIssue> {
    return this.issues.retry(actor, id, issueId);
  }
}
