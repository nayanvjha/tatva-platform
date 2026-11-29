import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApprovalCreate, type Approval, type ApprovalList } from '@tatva/contracts';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { MEMBER_READ, MEMBER_WRITE } from '../../common/access/policies';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { ApprovalsService } from './approvals.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('PROJECT_NOT_FOUND') });
const L_LIST = { id: 'approvals.list', limit: 120, windowS: 60, key: 'user' } as const;
const L_WRITE = { id: 'approvals.write', limit: 30, windowS: 60, key: 'user' } as const;

/**
 * Scenario 2 W0.04: a home project's Approvals history for its members, and the generic design
 * approval (a plan or studio design version). Behind `features.project_spine`; a stranger gets 404.
 */
@Controller('home-projects/:id/approvals')
@WebSession()
export class ApprovalsController {
  constructor(private readonly approvals: ApprovalsService) {}

  @Get()
  @Access(MEMBER_READ)
  @RateLimit(L_LIST)
  list(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<ApprovalList> {
    return this.approvals.list(actor, id);
  }

  @Post()
  @Access(MEMBER_WRITE)
  @RateLimit(L_WRITE)
  @HttpCode(201)
  create(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(ApprovalCreate)) body: ApprovalCreate,
  ): Promise<Approval> {
    return this.approvals.create(actor, id, body);
  }
}
