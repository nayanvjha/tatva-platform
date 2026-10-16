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
  Req,
} from '@nestjs/common';
import {
  AdminCategoriesQuery,
  AdminLocationsQuery,
  AdminServicesQuery,
  CreateCategory,
  CreateLocality,
  CreateService,
  PublishCategory,
  UpdateCategory,
  UpdateLocality,
  UpdateService,
  type AdminCategory,
  type AdminCategoryList,
  type AdminLocality,
  type AdminLocalityList,
  type AdminService,
  type AdminServiceList,
} from '@tatva/contracts';
import type { Request } from 'express';
import { Access } from '../../common/access/access.decorator';
import { CurrentStaff, type StaffActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { ActionReason, readActionReason } from '../../common/http/action-reason';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { AdminTaxonomyService } from './admin-taxonomy.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
const ALL = ['ops', 'support', 'super_admin'] as const;
const OPS = ['ops', 'super_admin'] as const;
const SUPER = ['super_admin'] as const;

/** ADM-14 categories and services, ADM-15 areas (08 §4.8). */
@Controller('admin')
export class AdminTaxonomyController {
  constructor(private readonly taxonomy: AdminTaxonomyService) {}

  @Get('taxonomy/categories')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ALL })
  async categories(
    @CurrentStaff() staff: StaffActor,
    @Query(new ZodPipe(AdminCategoriesQuery)) query: AdminCategoriesQuery,
  ): Promise<AdminCategoryList> {
    return { data: await this.taxonomy.listCategories(staff, query) };
  }

  @Post('taxonomy/categories')
  @HttpCode(201)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  createCategory(
    @CurrentStaff() staff: StaffActor,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(CreateCategory)) body: CreateCategory,
  ): Promise<AdminCategory> {
    return this.taxonomy.createCategory(staff, body, reason);
  }

  /** Reason level by change: C2 to deactivate, C1 to reactivate, R otherwise (08 §4.8.3). */
  @Patch('taxonomy/categories/:id')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  updateCategory(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(UpdateCategory)) body: UpdateCategory,
    @Req() req: Request,
  ): Promise<AdminCategory> {
    const level = body.status === 'inactive' ? 'C2' : body.status === 'active' ? 'C1' : 'R';
    return this.taxonomy.updateCategory(staff, id, body, readActionReason(req, level));
  }

  @Post('taxonomy/categories/:id/publish')
  @HttpCode(200)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: SUPER })
  publish(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('C1') reason: string,
    @Body(new ZodPipe(PublishCategory)) body: PublishCategory,
  ): Promise<AdminCategory> {
    return this.taxonomy.publishCategory(staff, id, reason, body.if_updated_at);
  }

  /** Support reads too: the ADM-14 editor shows Support the services, read only. */
  @Get('taxonomy/services')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ALL })
  async services(
    @Query(new ZodPipe(AdminServicesQuery)) query: AdminServicesQuery,
  ): Promise<AdminServiceList> {
    return { data: await this.taxonomy.listServices(query) };
  }

  @Post('taxonomy/services')
  @HttpCode(201)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  createService(
    @CurrentStaff() staff: StaffActor,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(CreateService)) body: CreateService,
  ): Promise<AdminService> {
    return this.taxonomy.createService(staff, body, reason);
  }

  @Patch('taxonomy/services/:id')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: SUPER })
  updateService(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(UpdateService)) body: UpdateService,
    @Req() req: Request,
  ): Promise<AdminService> {
    return this.taxonomy.updateService(
      staff,
      id,
      body,
      readActionReason(req, body.active === false ? 'C1' : 'R'),
    );
  }

  @Get('locations')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  async locations(
    @Query(new ZodPipe(AdminLocationsQuery)) query: AdminLocationsQuery,
  ): Promise<AdminLocalityList> {
    return { data: await this.taxonomy.listLocalities(query) };
  }

  @Post('locations')
  @HttpCode(201)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: SUPER })
  createLocality(
    @CurrentStaff() staff: StaffActor,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(CreateLocality)) body: CreateLocality,
  ): Promise<AdminLocality> {
    return this.taxonomy.createLocality(staff, body, reason);
  }

  @Patch('locations/:id')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: SUPER })
  updateLocality(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(UpdateLocality)) body: UpdateLocality,
    @Req() req: Request,
  ): Promise<AdminLocality> {
    return this.taxonomy.updateLocality(
      staff,
      id,
      body,
      readActionReason(req, body.active === false ? 'C1' : 'R'),
    );
  }
}
