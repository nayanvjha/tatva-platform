import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Req,
} from '@nestjs/common';
import {
  AdminHide,
  AdminReportDecision,
  AdminReportPatch,
  AdminReportsQuery,
  AdminRestore,
  AdminRevealRequest,
  AdminUserSearch,
  AdminUsersQuery,
  MaintenanceSetting,
  type AdminFeatureStatus,
  PublishingAction,
  ReinstateUser,
  SpatialCalibrationSetting,
  SuspendUser,
  type AdminDashboard,
  type AdminHideResult,
  type AdminReportCase,
  type AdminReportDecisionResult,
  type AdminReportList,
  type AdminReportSummary,
  type AdminRestoreResult,
  type AdminPersonRecord,
  type AdminRevealResult,
  type AdminUserList,
  type AdminUserSearchResult,
  type PublishingResult,
  type ReinstateResult,
  type RevokeSessionsResult,
  type SuspendResult,
} from '@tatva/contracts';
import { DECISION_REASON_LEVEL, rolesFor } from '@tatva/core';
import type { Request } from 'express';
import { Access } from '../../common/access/access.decorator';
import { CurrentStaff, type StaffActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { AccessReason, ActionReason, readActionReason } from '../../common/http/action-reason';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { AccountActionsService } from './account-actions.service';
import { DashboardService } from './dashboard.service';
import { SpatialCalibrationAdminService } from './spatial-calibration-admin.service';
import { MaintenanceAdminService } from './maintenance-admin.service';
import { ModerationService } from './moderation.service';
import { PeopleService } from './people.service';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { ReportsAdminService } from './reports-admin.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });

/** `@Access` for a route, with the staff roles read from the matrix in `@tatva/core` (P14-PLAN §5). */
const staff = (method: 'GET' | 'POST' | 'PATCH' | 'PUT', path: string) =>
  Access({ realm: 'admin', auth: 'staff', staffRoles: rolesFor(method, path) });

/**
 * A16 Admin operations, Today and People (08 §4.3.1, §4.5.1 to §4.5.4; ADM-02, ADM-04, ADM-25).
 * Built in phase 7.2; account actions joined in 7.3, reports and moderation in 7.4, maintenance in 7.5.
 */
@Controller('admin')
export class AdminOpsController {
  constructor(
    private readonly dashboard: DashboardService,
    private readonly people: PeopleService,
    private readonly actions: AccountActionsService,
    private readonly reports: ReportsAdminService,
    private readonly moderation: ModerationService,
    private readonly maintenance: MaintenanceAdminService,
    private readonly features: FeatureFlagsService,
    private readonly calibration: SpatialCalibrationAdminService,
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

  /** ADM-21 queue (08 §4.6.1): every staff role; counts and ids only, so not audited. */
  @Get('reports')
  @staff('GET', '/admin/reports')
  @Header('Cache-Control', 'no-store')
  reportList(@CurrentStaff() actor: StaffActor, @Req() req: Request): Promise<AdminReportList> {
    return this.reports.list(actor, new ZodPipe(AdminReportsQuery).transform(req.query));
  }

  /** ADM-26 case: `X-Access-Reason`, audited `report.read_private` before the answer. */
  @Get('reports/:id')
  @staff('GET', '/admin/reports/{id}')
  @Header('Cache-Control', 'no-store')
  reportCase(
    @CurrentStaff() actor: StaffActor,
    @Param('id', uuid) id: string,
    @AccessReason() reason: string,
  ): Promise<AdminReportCase> {
    return this.reports.case(actor, id, reason);
  }

  /** Take, assign or re-rate (08 §4.6.3); Support may not change severity. */
  @Patch('reports/:id')
  @staff('PATCH', '/admin/reports/{id}')
  reportPatch(
    @CurrentStaff() actor: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(AdminReportPatch)) body: AdminReportPatch,
  ): Promise<AdminReportSummary> {
    return this.reports.patch(actor, id, body, reason);
  }

  /** 08 §4.6.4: R to dismiss, C1 to hide or warn, C2 to suspend (read after the body). */
  @Post('reports/:id/decision')
  @HttpCode(200)
  @staff('POST', '/admin/reports/{id}/decision')
  reportDecision(
    @CurrentStaff() actor: StaffActor,
    @Param('id', uuid) id: string,
    @Req() req: Request,
    @Body(new ZodPipe(AdminReportDecision)) body: AdminReportDecision,
  ): Promise<AdminReportDecisionResult> {
    const reason = readActionReason(req, DECISION_REASON_LEVEL[body.action]);
    return this.reports.decide(actor, id, body, reason);
  }

  /** Hide a project or photo outside a report (08 §4.6.6); Ops and Super admin. */
  @Post('moderation/hide')
  @HttpCode(200)
  @staff('POST', '/admin/moderation/hide')
  hide(
    @CurrentStaff() actor: StaffActor,
    @ActionReason('C1') reason: string,
    @Body(new ZodPipe(AdminHide)) body: AdminHide,
  ): Promise<AdminHideResult> {
    return this.moderation.hide(actor, body, reason);
  }

  /** Restore hidden or held content (08 §4.6.7); Ops and Super admin only (MVP-D-079). */
  @Post('moderation/restore')
  @HttpCode(200)
  @staff('POST', '/admin/moderation/restore')
  restore(
    @CurrentStaff() actor: StaffActor,
    @ActionReason('C1') reason: string,
    @Body(new ZodPipe(AdminRestore)) body: AdminRestore,
  ): Promise<AdminRestoreResult> {
    return this.moderation.restore(actor, body, reason);
  }

  /**
   * EC-A-01 Feature status and EC-A-10 AI providers (EC-003): every staff role may read it; it holds
   * no member data and shows keys as yes or no only. Changes stay with `settings:set
   * features.flags` (reason and audit row, spec 4.8 row 1). Not audited (a read).
   */
  @Get('features')
  @staff('GET', '/admin/features')
  @Header('Cache-Control', 'no-store')
  featureStatus(): Promise<AdminFeatureStatus> {
    return this.features.forConsole();
  }

  /** The maintenance switch (C-5, D-P14-07): Super admin only (08 row 42), not audited (a read). */
  @Get('settings/maintenance')
  @staff('GET', '/admin/settings/maintenance')
  @Header('Cache-Control', 'no-store')
  getMaintenance(): Promise<MaintenanceSetting> {
    return this.maintenance.get();
  }

  /** Turn maintenance on or off (MVP-D-106): C2 reason, audited `settings.update`; app sees A-23. */
  @Put('settings/maintenance')
  @staff('PUT', '/admin/settings/maintenance')
  setMaintenance(
    @CurrentStaff() actor: StaffActor,
    @ActionReason('C2') reason: string,
    @Body(new ZodPipe(MaintenanceSetting)) body: MaintenanceSetting,
  ): Promise<MaintenanceSetting> {
    return this.maintenance.put(actor, body, reason);
  }

  /** SI-008 (D-SI-16): the Spatial Intelligence calibration record. Super admin only; a read. */
  @Get('spatial/calibration')
  @staff('GET', '/admin/spatial/calibration')
  @Header('Cache-Control', 'no-store')
  getSpatialCalibration(): Promise<SpatialCalibrationSetting> {
    return this.calibration.get();
  }

  /**
   * Record calibration and the founder's sign-off: C1 reason, audited `settings.update`. Only when
   * both `calibrated` and `founderApproved` are true may the index be called a professional
   * assessment (`calibrationAllowsAssessment`).
   */
  @Put('spatial/calibration')
  @staff('PUT', '/admin/spatial/calibration')
  setSpatialCalibration(
    @CurrentStaff() actor: StaffActor,
    @ActionReason('C1') reason: string,
    @Body(new ZodPipe(SpatialCalibrationSetting)) body: SpatialCalibrationSetting,
  ): Promise<SpatialCalibrationSetting> {
    return this.calibration.put(actor, body, reason);
  }
}
