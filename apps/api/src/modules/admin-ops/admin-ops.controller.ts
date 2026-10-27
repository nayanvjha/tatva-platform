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
  type AdminDashboard,
  type AdminPersonRecord,
  type AdminRevealResult,
  type AdminUserList,
  type AdminUserSearchResult,
} from '@tatva/contracts';
import { rolesFor } from '@tatva/core';
import type { Request } from 'express';
import { Access } from '../../common/access/access.decorator';
import { CurrentStaff, type StaffActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { AccessReason, readActionReason } from '../../common/http/action-reason';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { DashboardService } from './dashboard.service';
import { PeopleService } from './people.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });

/** `@Access` for a route, with the staff roles read from the matrix in `@tatva/core` (P14-PLAN §5). */
const staff = (method: 'GET' | 'POST', path: string) =>
  Access({ realm: 'admin', auth: 'staff', staffRoles: rolesFor(method, path) });

/**
 * A16 Admin operations, Today and People (08 §4.3.1, §4.5.1 to §4.5.4; ADM-02, ADM-04, ADM-25).
 * Built in phase 7.2; account actions (7.3), reports (7.4) and maintenance (7.5) join this module.
 */
@Controller('admin')
export class AdminOpsController {
  constructor(
    private readonly dashboard: DashboardService,
    private readonly people: PeopleService,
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
}
