import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import {
  AddSupplierMember,
  RemoveSupplierMember,
  SendBackSupplierProfile,
  type AdminSupplierMember,
  type AdminSupplierMemberList,
  type AdminSupplierProfile,
} from '@tatva/contracts';
import { Access } from '../../common/access/access.decorator';
import { CurrentStaff, type StaffActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { ActionReason } from '../../common/http/action-reason';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { SupplierAdminService } from './supplier-admin.service';

const ALL = ['ops', 'support', 'super_admin'] as const;
const OPS = ['ops', 'super_admin'] as const;
const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });

/**
 * EC-017 console (EC-A-06 members and profile; D-EC-1702, D-EC-1705). Every staff role reads;
 * Operations and Super admins write, each write with `X-Action-Reason` and one audit row.
 */
@Controller('admin/studio/catalogue')
export class SupplierAdminController {
  constructor(private readonly admin: SupplierAdminService) {}

  @Get('suppliers/:id/members')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ALL })
  members(@Param('id', uuid) id: string): Promise<AdminSupplierMemberList> {
    return this.admin.members(id);
  }

  @Post('suppliers/:id/members')
  @HttpCode(201)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  addMember(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(AddSupplierMember)) body: AddSupplierMember,
  ): Promise<AdminSupplierMember> {
    return this.admin.addMember(staff, id, body, reason);
  }

  @Post('supplier-members/:id/remove')
  @HttpCode(200)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  removeMember(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(RemoveSupplierMember)) body: RemoveSupplierMember,
  ): Promise<AdminSupplierMember> {
    return this.admin.removeMember(staff, id, body.reason, reason);
  }

  @Get('suppliers/:id/profile')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ALL })
  profile(@Param('id', uuid) id: string): Promise<AdminSupplierProfile> {
    return this.admin.profile(id);
  }

  @Post('suppliers/:id/profile/publish')
  @HttpCode(200)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  publish(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('R') reason: string,
  ): Promise<AdminSupplierProfile> {
    return this.admin.publishProfile(staff, id, reason);
  }

  @Post('suppliers/:id/profile/send-back')
  @HttpCode(200)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  sendBack(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(SendBackSupplierProfile)) body: SendBackSupplierProfile,
  ): Promise<AdminSupplierProfile> {
    return this.admin.sendBackProfile(staff, id, body.note, reason);
  }
}
