import { Controller, Get, Header, Param, ParseUUIDPipe, Req } from '@nestjs/common';
import {
  AdminProjectListQuery,
  type AdminProjectList,
  type AdminProjectRecord,
} from '@tatva/contracts';
import { rolesFor } from '@tatva/core';
import type { Request } from 'express';
import { Access } from '../../common/access/access.decorator';
import { CurrentStaff, type StaffActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { AccessReason } from '../../common/http/action-reason';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { ProjectRecordAdminService } from './project-record-admin.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });

/** `@Access` with the staff roles read from the matrix in `@tatva/core`, as the admin-ops routes do. */
const staff = (path: string) =>
  Access({ realm: 'admin', auth: 'staff', staffRoles: rolesFor('GET', path) });

/**
 * ADM-PR-01, staff read-only project view (PR1.4, D-PR1-24, D-PR1-52). Two reads and no writes: there is
 * no admin route that changes a project. Each read needs `X-Access-Reason` and is audited with it.
 */
@Controller('admin/projects')
export class ProjectRecordAdminController {
  constructor(private readonly service: ProjectRecordAdminService) {}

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
