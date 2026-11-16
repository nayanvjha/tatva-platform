import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  AdminCatalogueQuery,
  AttachFinishMap,
  CatalogueImportRequest,
  CreateCatalogueFinish,
  FinishMapKind,
  UpdateCatalogueFinish,
  type AdminCatalogueFinish,
  type AdminCatalogueFinishList,
  type AdminCatalogueProduct,
  type AdminCatalogueProductList,
  type CatalogueImportResult,
  type CatalogueImportRunList,
} from '@tatva/contracts';
import { Access } from '../../common/access/access.decorator';
import { CurrentStaff, type StaffActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { ActionReason } from '../../common/http/action-reason';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { CatalogueFinishesService } from './catalogue-finishes.service';
import { CatalogueImportService } from './catalogue-import.service';
import { CatalogueService } from './catalogue.service';

/** Every staff role reads; Operations and Super admins write (as the content library). */
const ALL = ['ops', 'support', 'super_admin'] as const;
const OPS = ['ops', 'super_admin'] as const;

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });

/**
 * The catalogue in the admin realm (DS-032, DS-033; BF-092). Every write takes
 * `X-Action-Reason` and writes one audit row. Staff read prices here; members never do before
 * SD-12 (D-BF-0920). Import is limited to 10 files per staff member per hour (proposal).
 */
@Controller('admin/studio/catalogue')
export class CatalogueAdminController {
  constructor(
    private readonly catalogue: CatalogueService,
    private readonly imports: CatalogueImportService,
    private readonly finishes: CatalogueFinishesService,
  ) {}

  @Get('products')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ALL })
  list(
    @Query(new ZodPipe(AdminCatalogueQuery)) query: AdminCatalogueQuery,
  ): Promise<AdminCatalogueProductList> {
    return this.catalogue.adminList(query);
  }

  @Post('import')
  @HttpCode(200)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  @RateLimit({
    id: 'catalogue_import',
    limit: 10,
    windowS: 3_600,
    key: 'user',
    limitSetting: 'catalogue_import_per_hour',
  })
  import(
    @CurrentStaff() staff: StaffActor,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(CatalogueImportRequest)) body: CatalogueImportRequest,
  ): Promise<CatalogueImportResult> {
    return this.imports.run(staff, body, reason);
  }

  @Get('imports')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ALL })
  runs(): Promise<CatalogueImportRunList> {
    return this.imports.runs();
  }

  @Post('products/:id/retire')
  @HttpCode(200)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  retire(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('R') reason: string,
  ): Promise<AdminCatalogueProduct> {
    return this.catalogue.setStatus(staff, id, 'retired', reason);
  }

  @Post('products/:id/restore')
  @HttpCode(200)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  restore(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('R') reason: string,
  ): Promise<AdminCatalogueProduct> {
    return this.catalogue.setStatus(staff, id, 'active', reason);
  }

  // Finishes (DS-033) -------------------------------------------------------------------------

  @Get('finishes')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ALL })
  finishList(): Promise<AdminCatalogueFinishList> {
    return this.finishes.adminList();
  }

  @Post('finishes')
  @HttpCode(201)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  createFinish(
    @CurrentStaff() staff: StaffActor,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(CreateCatalogueFinish)) body: CreateCatalogueFinish,
  ): Promise<AdminCatalogueFinish> {
    return this.finishes.create(staff, body, reason);
  }

  @Patch('finishes/:id')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  updateFinish(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(UpdateCatalogueFinish)) body: UpdateCatalogueFinish,
  ): Promise<AdminCatalogueFinish> {
    return this.finishes.update(staff, id, body, reason);
  }

  @Post('finishes/:id/maps/:map')
  @HttpCode(200)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  attachMap(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @Param('map', new ZodPipe(FinishMapKind)) map: FinishMapKind,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(AttachFinishMap)) body: AttachFinishMap,
  ): Promise<AdminCatalogueFinish> {
    return this.finishes.attach(staff, id, map, body, reason);
  }

  @Delete('finishes/:id/maps/:map')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  detachMap(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @Param('map', new ZodPipe(FinishMapKind)) map: FinishMapKind,
    @ActionReason('R') reason: string,
  ): Promise<AdminCatalogueFinish> {
    return this.finishes.detach(staff, id, map, reason);
  }
}
