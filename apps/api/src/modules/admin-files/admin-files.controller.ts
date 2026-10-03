import { Controller, Get, Param, ParseUUIDPipe } from '@nestjs/common';
import type { AdminFileLink } from '@tatva/contracts';
import { Access } from '../../common/access/access.decorator';
import { CurrentStaff, type StaffActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { AccessReason } from '../../common/http/action-reason';
import { AdminFilesService } from './admin-files.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });

/** 08 §4.4.3: a 5-minute signed link to a private file for an entitled staff member. */
@Controller('admin/files')
export class AdminFilesController {
  constructor(private readonly files: AdminFilesService) {}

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
