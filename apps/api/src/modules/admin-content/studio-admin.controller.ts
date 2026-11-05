import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  AdminStudioCandidatesQuery,
  AdminStudioDesignsQuery,
  CreateStudioCategory,
  CreateStudioDesign,
  UpdateStudioCategory,
  UpdateStudioDesign,
  type AdminStudioCandidateList,
  type AdminStudioCategory,
  type AdminStudioCategoryList,
  type AdminStudioDesign,
  type AdminStudioDesignList,
} from '@tatva/contracts';
import { Access } from '../../common/access/access.decorator';
import { CurrentStaff, type StaffActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { ActionReason } from '../../common/http/action-reason';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { StudioAdminService } from './studio-admin.service';

const designId = new ParseUUIDPipe({
  exceptionFactory: () => new ApiError('STUDIO_DESIGN_NOT_FOUND'),
});
const categoryId = new ParseUUIDPipe({
  exceptionFactory: () => new ApiError('STUDIO_CATEGORY_NOT_FOUND'),
});
const ALL = ['ops', 'support', 'super_admin'] as const;
const OPS = ['ops', 'super_admin'] as const;
const SUPER = ['super_admin'] as const;

/**
 * Studio curation in the admin realm (TC-2, TC2.4; D-TC-14). Eleven routes: every staff role
 * reads; Operations write designs and draft categories; a Super admin publishes and retires
 * categories. Reason levels R, C1, C2 as the styles routes. The routes stay open while
 * `features.studio` is off so staff can prepare before launch (D-TC-23); nothing here reaches a
 * member until a design is published and the switch is on.
 */
@Controller('admin/studio')
export class StudioAdminController {
  constructor(private readonly studio: StudioAdminService) {}

  @Get('designs')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ALL })
  designs(
    @Query(new ZodPipe(AdminStudioDesignsQuery)) query: AdminStudioDesignsQuery,
  ): Promise<AdminStudioDesignList> {
    return this.studio.listDesigns(query);
  }

  @Get('candidates')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ALL })
  candidates(
    @Query(new ZodPipe(AdminStudioCandidatesQuery)) query: AdminStudioCandidatesQuery,
  ): Promise<AdminStudioCandidateList> {
    return this.studio.candidates(query);
  }

  @Post('designs')
  @HttpCode(201)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  createDesign(
    @CurrentStaff() staff: StaffActor,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(CreateStudioDesign)) body: CreateStudioDesign,
  ): Promise<AdminStudioDesign> {
    return this.studio.createDesign(staff, body, reason);
  }

  @Patch('designs/:id')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  updateDesign(
    @CurrentStaff() staff: StaffActor,
    @Param('id', designId) id: string,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(UpdateStudioDesign)) body: UpdateStudioDesign,
  ): Promise<AdminStudioDesign> {
    return this.studio.updateDesign(staff, id, body, reason);
  }

  @Post('designs/:id/publish')
  @HttpCode(200)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  publishDesign(
    @CurrentStaff() staff: StaffActor,
    @Param('id', designId) id: string,
    @ActionReason('C1') reason: string,
  ): Promise<AdminStudioDesign> {
    return this.studio.publishDesign(staff, id, reason);
  }

  @Post('designs/:id/hide')
  @HttpCode(200)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  hideDesign(
    @CurrentStaff() staff: StaffActor,
    @Param('id', designId) id: string,
    @ActionReason('C2') reason: string,
  ): Promise<AdminStudioDesign> {
    return this.studio.hideDesign(staff, id, reason);
  }

  @Get('categories')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ALL })
  async categories(): Promise<AdminStudioCategoryList> {
    return { data: await this.studio.listCategories() };
  }

  @Post('categories')
  @HttpCode(201)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  createCategory(
    @CurrentStaff() staff: StaffActor,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(CreateStudioCategory)) body: CreateStudioCategory,
  ): Promise<AdminStudioCategory> {
    return this.studio.createCategory(staff, body, reason);
  }

  @Patch('categories/:id')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  updateCategory(
    @CurrentStaff() staff: StaffActor,
    @Param('id', categoryId) id: string,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(UpdateStudioCategory)) body: UpdateStudioCategory,
  ): Promise<AdminStudioCategory> {
    return this.studio.updateCategory(staff, id, body, reason);
  }

  @Post('categories/:id/publish')
  @HttpCode(200)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: SUPER })
  publishCategory(
    @CurrentStaff() staff: StaffActor,
    @Param('id', categoryId) id: string,
    @ActionReason('C1') reason: string,
  ): Promise<AdminStudioCategory> {
    return this.studio.publishCategory(staff, id, reason);
  }

  @Post('categories/:id/retire')
  @HttpCode(200)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: SUPER })
  retireCategory(
    @CurrentStaff() staff: StaffActor,
    @Param('id', categoryId) id: string,
    @ActionReason('C2') reason: string,
  ): Promise<AdminStudioCategory> {
    return this.studio.retireCategory(staff, id, reason);
  }
}
