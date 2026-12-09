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
  AdminJobHomeLinkBody,
  AdminOverdueIssueQuery,
  AdminProjectBrowseQuery,
  type AdminProjectBrowse,
  AdminProjectListQuery,
  type AdminOverdueIssueList,
  type AdminJobHomeLinkList,
  type SpineIntegrity,
  type AdminProjectList,
  type AdminProjectRecord,
} from '@tatva/contracts';
import { rolesFor } from '@tatva/core';
import type { Request } from 'express';
import { Access } from '../../common/access/access.decorator';
import { CurrentStaff, type StaffActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { AccessReason, ActionReason } from '../../common/http/action-reason';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { ProjectHomeLinksAdminService } from './project-home-links-admin.service';
import { ProjectRecordAdminService } from './project-record-admin.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });

/** `@Access` with the staff roles read from the matrix in `@tatva/core`, as the admin-ops routes do. */
const staff = (path: string, method: 'GET' | 'POST' = 'GET') =>
  Access({ realm: 'admin', auth: 'staff', staffRoles: rolesFor(method, path) });

/**
 * ADM-PR-01, staff read-only project view (PR1.4, D-PR1-24, D-PR1-52). Two reads and no writes: there is
 * no admin route that changes a project. Each read needs `X-Access-Reason` and is audited with it.
 * W0.03 adds one narrow write: staff link a waiting job to one of its homeowner's home projects (it
 * only fills an empty link, with `X-Action-Reason`, audited), the waiting list, and the integrity
 * counts.
 */
@Controller('admin/projects')
export class ProjectRecordAdminController {
  constructor(
    private readonly service: ProjectRecordAdminService,
    private readonly homeLinks: ProjectHomeLinksAdminService,
  ) {}

  /** W0.03: jobs with no home project the backfill could not link (ambiguous or none). */
  @Get('home-links')
  @staff('/admin/projects/home-links')
  @Header('Cache-Control', 'no-store')
  waiting(
    @CurrentStaff() actor: StaffActor,
    @AccessReason() reason: string,
  ): Promise<AdminJobHomeLinkList> {
    return this.homeLinks.waiting(actor, reason);
  }

  /** W4.01 ADM-PR-02: overdue snags and issues on every job, read only and audited. */
  @Get('overdue-issues')
  @staff('/admin/projects/overdue-issues')
  @Header('Cache-Control', 'no-store')
  overdueIssues(
    @CurrentStaff() actor: StaffActor,
    @Req() req: Request,
    @AccessReason() reason: string,
  ): Promise<AdminOverdueIssueList> {
    const query = new ZodPipe(AdminOverdueIssueQuery).transform(req.query);
    return this.service.overdueIssues(actor, query.cursor, reason);
  }

  /** MVP-T17: every job, filtered and paged, for the console's project list. */
  @Get('browse')
  @staff('/admin/projects/browse')
  @Header('Cache-Control', 'no-store')
  browse(
    @CurrentStaff() actor: StaffActor,
    @Req() req: Request,
    @AccessReason() reason: string,
  ): Promise<AdminProjectBrowse> {
    return this.service.browse(
      actor,
      new ZodPipe(AdminProjectBrowseQuery).transform(req.query),
      reason,
    );
  }

  /** W0.03: the spine integrity counts (`?since=` an instant: canvases without a project since then). */
  @Get('integrity')
  @staff('/admin/projects/integrity')
  @Header('Cache-Control', 'no-store')
  integrity(@Req() req: Request): Promise<SpineIntegrity> {
    const raw = typeof req.query.since === 'string' ? new Date(req.query.since) : undefined;
    if (raw && Number.isNaN(raw.getTime()))
      throw new ApiError('VALIDATION_FAILED', { fields: [{ field: 'since', rule: 'instant' }] });
    return this.homeLinks.integrity(raw);
  }

  /** W0.03: staff link one waiting job to one of its homeowner's live home projects. */
  @Post(':id/home-project')
  @staff('/admin/projects/{id}/home-project', 'POST')
  @HttpCode(200)
  link(
    @CurrentStaff() actor: StaffActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(AdminJobHomeLinkBody)) body: AdminJobHomeLinkBody,
    @ActionReason('C1') reason: string,
  ): Promise<{ job_id: string; home_project_id: string }> {
    return this.homeLinks.link(actor, id, body.home_project_id, reason);
  }

  /** The projects of one conversation (reached from a message report case in the console). */
  @Get()
  @staff('/admin/projects')
  @Header('Cache-Control', 'no-store')
  list(
    @CurrentStaff() actor: StaffActor,
    @Req() req: Request,
    @AccessReason() reason: string,
  ): Promise<AdminProjectList> {
    const query = new ZodPipe(AdminProjectListQuery).transform(req.query);
    return this.service.list(actor, query.conversation_id, reason);
  }

  /** The header, every version that left the professional, and the history. */
  @Get(':id')
  @staff('/admin/projects/{id}')
  @Header('Cache-Control', 'no-store')
  record(
    @CurrentStaff() actor: StaffActor,
    @Param('id', uuid) id: string,
    @AccessReason() reason: string,
  ): Promise<AdminProjectRecord> {
    return this.service.record(actor, id, reason);
  }
}
