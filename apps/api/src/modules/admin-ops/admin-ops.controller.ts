import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
} from '@nestjs/common';
import {
  AdminRevealRequest,
  AdminUserSearch,
  AdminUsersQuery,
  PublishingAction,
  ReinstateUser,
  SuspendUser,
  type AdminDashboard,
  type AdminPersonRecord,
  type AdminRevealResult,
  type AdminUserList,
  type AdminUserSearchResult,
  type PublishingResult,
  type ReinstateResult,
  type RevokeSessionsResult,
  type SuspendResult,
} from '@tatva/contracts';
import { rolesFor } from '@tatva/core';
import type { Request } from 'express';
import { Access } from '../../common/access/access.decorator';
import { CurrentStaff, type StaffActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { AccessReason, ActionReason, readActionReason } from '../../common/http/action-reason';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { AccountActionsService } from './account-actions.service';
import { DashboardService } from './dashboard.service';
import { PeopleService } from './people.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });

/** `@Access` for a route, with the staff roles read from the matrix in `@tatva/core` (P14-PLAN §5). */
const staff = (method: 'GET' | 'POST', path: string) =>
  Access({ realm: 'admin', auth: 'staff', staffRoles: rolesFor(method, path) });

/**
 * A16 Admin operations, Today and People (08 §4.3.1, §4.5.1 to §4.5.4; ADM-02, ADM-04, ADM-25).
 * Built in phase 7.2; account actions joined in 7.3; reports (7.4) and maintenance (7.5) follow.
 */
@Controller('admin')
export class AdminOpsController {
  constructor(
    private readonly dashboard: DashboardService,
    private readonly people: PeopleService,
    private readonly actions: AccountActionsService,
  ) {}

  /** ADM-02 counts; not audited (counts only, 12 §3.2). */
  @Get('dashboard')
  @staff('GET', '/admin/dashboard')
  @Header('Cache-Control', 'no-store')
  today(@CurrentStaff() actor: StaffActor): Promise<AdminDashboard> {
    return this.dashboard.today(actor);
  }

  /** ADM-04 browse by filters. Any `q` is 422 USE_BODY_SEARCH (10 C-5): names go in a POST body. */
  @Get('users')
  @staff('GET', '/admin/users')
  list(@Req() req: Request): Promise<AdminUserList> {
    if (Object.hasOwn(req.query, 'q')) throw new ApiError('USE_BODY_SEARCH');
    return this.people.list(new ZodPipe(AdminUsersQuery).transform(req.query));
  }

  /** ADM-04 search; a phone search needs `X-Access-Reason` and is audited. */
  @Post('users/search')
  @HttpCode(200)
  @staff('POST', '/admin/users/search')
  @Header('Cache-Control', 'no-store')
  search(
    @CurrentStaff() actor: StaffActor,
    @Req() req: Request,
    @Body(new ZodPipe(AdminUserSearch)) body: AdminUserSearch,
  ): Promise<AdminUserSearchResult> {
    const reason =
      req.get('X-Access-Reason') === undefined
        ? null
        : readActionReason(req, 'R', 'X-Access-Reason');
    return this.people.search(actor, body, reason);
  }

  /** ADM-25, audited `user.read_private` with the access reason before data is returned. */
  @Get('users/:id')
  @staff('GET', '/admin/users/{id}')
  @Header('Cache-Control', 'no-store')
  record(
    @CurrentStaff() actor: StaffActor,
    @Param('id', uuid) id: string,
    @AccessReason() reason: string,
  ): Promise<AdminPersonRecord> {
    return this.people.record(actor, id, reason);
  }

  /** Show the phone or email once: 30 per hour per staff member (L-31), never stored or logged. */
  @Post('users/:id/reveal')
  @HttpCode(200)
  @staff('POST', '/admin/users/{id}/reveal')
  @RateLimit({ id: 'L-31', limit: 30, windowS: 3_600, key: 'user' })
  @Header('Cache-Control', 'no-store')
  reveal(
    @CurrentStaff() actor: StaffActor,
    @Param('id', uuid) id: string,
    @AccessReason() reason: string,
    @Body(new ZodPipe(AdminRevealRequest)) body: AdminRevealRequest,
  ): Promise<AdminRevealResult> {
    return this.people.reveal(actor, id, body, reason);
  }

  /** ADMIN-011: Ops and Super admin; C2 reason; one transaction per the effects list (D-P14-21). */
  @Post('users/:id/suspend')
  @HttpCode(200)
  @staff('POST', '/admin/users/{id}/suspend')
  suspend(
    @CurrentStaff() actor: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('C2') reason: string,
    @Body(new ZodPipe(SuspendUser)) body: SuspendUser,
  ): Promise<SuspendResult> {
    return this.actions.suspend(actor, id, body, reason);
  }

  /** 08 §4.5.6: never by the staff member whose suspension stands (D-P14-19). */
  @Post('users/:id/reinstate')
  @HttpCode(200)
  @staff('POST', '/admin/users/{id}/reinstate')
  reinstate(
    @CurrentStaff() actor: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('C1') reason: string,
    @Body(new ZodPipe(ReinstateUser)) body: ReinstateUser,
  ): Promise<ReinstateResult> {
    return this.actions.reinstate(actor, id, body, reason);
  }

  /** ADMIN-012 force sign-out; every staff role (12 §3.3); no body. */
  @Post('users/:id/sessions/revoke')
  @HttpCode(200)
  @staff('POST', '/admin/users/{id}/sessions/revoke')
  revokeSessions(
    @CurrentStaff() actor: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('C1') reason: string,
  ): Promise<RevokeSessionsResult> {
    return this.actions.revokeSessions(actor, id, reason);
  }

  /** SAFETY-011 publishing: C2 to suspend, C1 to reinstate (08 §4.6.8). */
  @Post('professionals/:id/publishing')
  @HttpCode(200)
  @staff('POST', '/admin/professionals/{id}/publishing')
  publishing(
    @CurrentStaff() actor: StaffActor,
    @Param('id', uuid) id: string,
    @Req() req: Request,
    @Body(new ZodPipe(PublishingAction)) body: PublishingAction,
  ): Promise<PublishingResult> {
    const reason = readActionReason(req, body.action === 'suspend' ? 'C2' : 'C1');
    return this.actions.publishing(actor, id, body, reason);
  }
}
