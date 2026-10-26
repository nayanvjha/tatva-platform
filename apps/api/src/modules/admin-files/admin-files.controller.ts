import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import {
  AdminReviewQuery,
  ModerationDecision,
  type AdminFileLink,
  type AdminReviewList,
  type ModerationDecisionResult,
} from '@tatva/contracts';
import { Access } from '../../common/access/access.decorator';
import { CurrentStaff, type StaffActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { AccessReason, ActionReason } from '../../common/http/action-reason';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { AdminFilesService } from './admin-files.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });

/** 08 §4.4.3: a 5-minute signed link to a private file for an entitled staff member. */
@Controller('admin/files')
export class AdminFilesController {
  constructor(private readonly files: AdminFilesService) {}

  /** Image review queue (D-RW-04). Declared before `:id` so the path is not read as an id. */
  @Get('review')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ['ops', 'support', 'super_admin'] })
  review(@Query(new ZodPipe(AdminReviewQuery)) query: AdminReviewQuery): Promise<AdminReviewList> {
    return this.files.reviewQueue(query);
  }

  /** Approve or remove a waiting cover or portfolio image (D-RW-04); ops and super admin only. */
  @Post(':id/moderation')
  @HttpCode(200)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ['ops', 'super_admin'] })
  decide(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(ModerationDecision)) body: ModerationDecision,
  ): Promise<ModerationDecisionResult> {
    return this.files.decide(staff, id, body, reason);
  }

  @Get(':id')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ['ops', 'support', 'super_admin'] })
  link(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @AccessReason() reason: string,
  ): Promise<AdminFileLink> {
    return this.files.link(staff, id, reason);
  }
}
