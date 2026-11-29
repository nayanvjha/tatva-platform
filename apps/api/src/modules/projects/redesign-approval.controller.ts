import { Body, Controller, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApproveRedesignVersion, type RedesignSharing } from '@tatva/contracts';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { RedesignApprovalService } from './redesign-approval.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
/** The owner's actions: homeowners, as every redesign route (EC-009). */
const HOMEOWNER = { realm: 'app', auth: 'session', states: ['active'], role: 'homeowner' } as const;
const AI_WRITE = {
  id: 'L-41',
  limit: 20,
  windowS: 60,
  key: 'user',
  limitSetting: 'ai_write_per_min',
} as const;

/**
 * EC-018 redesign approval by name (D-EC-1806), the same two routes as before, moved here from
 * `modules/ai` by Scenario 2 W0.04 so each decision writes the approvals record without any Tatva AI
 * module importing it. 404 while `ai_redesign` or `sharing` is off.
 */
@Controller('rooms')
@WebSession()
export class RedesignApprovalController {
  constructor(private readonly approval: RedesignApprovalService) {}

  @Post('versions/:versionId/approve')
  @Access(HOMEOWNER)
  @RateLimit(AI_WRITE)
  @HttpCode(200)
  approve(
    @CurrentUser() actor: UserActor,
    @Param('versionId', uuid) versionId: string,
    @Body(new ZodPipe(ApproveRedesignVersion)) _body: ApproveRedesignVersion,
  ): Promise<RedesignSharing> {
    return this.approval.approve(actor, versionId);
  }

  @Post('projects/:projectId/approval/withdraw')
  @Access(HOMEOWNER)
  @RateLimit(AI_WRITE)
  @HttpCode(200)
  withdraw(
    @CurrentUser() actor: UserActor,
    @Param('projectId', uuid) projectId: string,
  ): Promise<RedesignSharing> {
    return this.approval.withdraw(actor, projectId);
  }
}
