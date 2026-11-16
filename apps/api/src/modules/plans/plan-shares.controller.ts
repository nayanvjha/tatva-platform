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
} from '@nestjs/common';
import {
  CreatePlanShare,
  InvitePlanMember,
  UpdatePlanMember,
  type PlanMember,
  type PlanShareCreated,
  type PlanShareList,
  type SharedPlan,
  type SharedPlanList,
} from '@tatva/contracts';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { PlanSharesService } from './plan-shares.service';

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
/** DS-059 item 8 (PROPOSED, seed 045): the shared read per IP, to slow token guessing. */
const L_PLAN_SHARE = {
  id: 'L-PLAN-SHARE',
  limit: 30,
  windowS: 60,
  key: 'ip',
  limitSetting: 'plan_share_read_per_ip_min',
} as const;

/**
 * BF-140 running DS-059: sharing routes. Registered before `PlansController`, so the static
 * `GET /plans/shared-with-me` and `GET /plans/shared/:token` are matched before `GET /plans/:id`.
 * Every owner route answers 404 to anyone else (editors included), as `planAccess` does.
 */
@Controller('plans')
@WebSession()
export class PlanSharesController {
  constructor(private readonly shares: PlanSharesService) {}

  @Get('shared-with-me')
  @Access(READ)
  sharedWithMe(@CurrentUser() actor: UserActor): Promise<SharedPlanList> {
    return this.shares.sharedWithMe(actor);
  }

  /** No sign-in. The token is checked in the service so a malformed one gets the same 404. */
  @Get('shared/:token')
  @Access({ realm: 'app', auth: 'optional' })
  @RateLimit(L_PLAN_SHARE)
  shared(@Param('token') token: string): Promise<SharedPlan> {
    return this.shares.sharedRead(token);
  }

  @Get(':id/shares')
  @Access(READ)
  list(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<PlanShareList> {
    return this.shares.list(actor, id);
  }

  @Post(':id/shares')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  createLink(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(CreatePlanShare)) body: CreatePlanShare,
  ): Promise<PlanShareCreated> {
    return this.shares.createLink(actor, id, body);
  }

  @Delete(':id/shares/:shareId')
  @Access(WRITE)
  @HttpCode(204)
  async revoke(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('shareId', uuid) shareId: string,
  ): Promise<void> {
    await this.shares.revoke(actor, id, shareId);
  }

  @Post(':id/members')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  invite(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(InvitePlanMember)) body: InvitePlanMember,
  ): Promise<PlanMember> {
    return this.shares.invite(actor, id, body);
  }

  @Patch(':id/members/:memberId')
  @Access(WRITE)
  updateMember(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('memberId', uuid) memberId: string,
    @Body(new ZodPipe(UpdatePlanMember)) body: UpdatePlanMember,
  ): Promise<PlanMember> {
    return this.shares.updateMember(actor, id, memberId, body);
  }

  @Delete(':id/members/:memberId')
  @Access(WRITE)
  @HttpCode(204)
  async removeMember(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('memberId', uuid) memberId: string,
  ): Promise<void> {
    await this.shares.removeMember(actor, id, memberId);
  }
}

/** BF-140 running DS-059 item 4: the invitee answers their own invitation. */
@Controller('plan-invites')
@WebSession()
export class PlanInvitesController {
  constructor(private readonly shares: PlanSharesService) {}

  @Post(':memberId/accept')
  @Access(WRITE)
  @HttpCode(200)
  accept(
    @CurrentUser() actor: UserActor,
    @Param('memberId', uuid) memberId: string,
  ): Promise<SharedPlanList> {
    return this.shares.respond(actor, memberId, true);
  }

  @Post(':memberId/decline')
  @Access(WRITE)
  @HttpCode(200)
  decline(
    @CurrentUser() actor: UserActor,
    @Param('memberId', uuid) memberId: string,
  ): Promise<SharedPlanList> {
    return this.shares.respond(actor, memberId, false);
  }
}
