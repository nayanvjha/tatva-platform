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
  Put,
} from '@nestjs/common';
import {
  AddCataloguePrice,
  AttachCatalogueImage,
  CorrectCatalogueProduct,
  CreateCatalogueMaker,
  CreateCatalogueProduct,
  CreateCatalogueSource,
  CreateCatalogueSupplier,
  MergeCatalogueProduct,
  RecordCataloguePermission,
  RejectCatalogueProduct,
  SetCatalogueAvailability,
  UpdateCatalogueMaker,
  UpdateCatalogueSource,
  UpdateCatalogueSupplier,
  type AdminCatalogueMaker,
  type AdminCatalogueMakerList,
  type AdminCatalogueProduct,
  type AdminCatalogueProductDetail,
  type AdminCatalogueSource,
  type AdminCatalogueSourceList,
  type AdminCatalogueSupplier,
  type AdminCatalogueSupplierList,
} from '@tatva/contracts';
import { z } from 'zod';
import { Access } from '../../common/access/access.decorator';
import { CurrentStaff, type StaffActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { ActionReason } from '../../common/http/action-reason';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { CatalogueReviewService } from './catalogue-review.service';
import { CatalogueSupplyService } from './catalogue-supply.service';

/** Every staff role reads; Operations and Super admins write (as the BF-092 catalogue routes). */
const ALL = ['ops', 'support', 'super_admin'] as const;
const OPS = ['ops', 'super_admin'] as const;

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
const City = z.string().regex(/^[a-z0-9][a-z0-9-]{1,59}$/);

/**
 * EC-004 (TATVA-DOCS/36 Prompt 004; D-EC-05, D-EC-06): brands, supplier organisations, sources with
 * written-permission records, and product review, correction, merge, prices, availability and
 * images. Staff realm only; every write takes `X-Action-Reason` and writes one audit row.
 */
@Controller('admin/studio/catalogue')
export class CatalogueSupplyController {
  constructor(
    private readonly supply: CatalogueSupplyService,
    private readonly review: CatalogueReviewService,
  ) {}

  // Brands ---------------------------------------------------------------------------------------

  @Get('makers')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ALL })
  makers(): Promise<AdminCatalogueMakerList> {
    return this.supply.makers();
  }

  @Post('makers')
  @HttpCode(201)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  createMaker(
    @CurrentStaff() staff: StaffActor,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(CreateCatalogueMaker)) body: CreateCatalogueMaker,
  ): Promise<AdminCatalogueMaker> {
    return this.supply.createMaker(staff, body, reason);
  }

  @Patch('makers/:id')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  updateMaker(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(UpdateCatalogueMaker)) body: UpdateCatalogueMaker,
  ): Promise<AdminCatalogueMaker> {
    return this.supply.updateMaker(staff, id, body, reason);
  }

  // Suppliers ------------------------------------------------------------------------------------

  @Get('suppliers')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ALL })
  suppliers(): Promise<AdminCatalogueSupplierList> {
    return this.supply.suppliers();
  }

  @Post('suppliers')
  @HttpCode(201)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  createSupplier(
    @CurrentStaff() staff: StaffActor,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(CreateCatalogueSupplier)) body: CreateCatalogueSupplier,
  ): Promise<AdminCatalogueSupplier> {
    return this.supply.createSupplier(staff, body, reason);
  }

  @Patch('suppliers/:id')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  updateSupplier(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(UpdateCatalogueSupplier)) body: UpdateCatalogueSupplier,
  ): Promise<AdminCatalogueSupplier> {
    return this.supply.updateSupplier(staff, id, body, reason);
  }

  // Sources and permissions ----------------------------------------------------------------------

  @Get('sources')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ALL })
  sources(): Promise<AdminCatalogueSourceList> {
    return this.supply.sources();
  }

  @Post('sources')
  @HttpCode(201)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  createSource(
    @CurrentStaff() staff: StaffActor,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(CreateCatalogueSource)) body: CreateCatalogueSource,
  ): Promise<AdminCatalogueSource> {
    return this.supply.createSource(staff, body, reason);
  }

  @Patch('sources/:id')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  updateSource(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(UpdateCatalogueSource)) body: UpdateCatalogueSource,
  ): Promise<AdminCatalogueSource> {
    return this.supply.updateSource(staff, id, body, reason);
  }

  @Post('sources/:id/permissions')
  @HttpCode(201)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  recordPermission(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(RecordCataloguePermission)) body: RecordCataloguePermission,
  ): Promise<AdminCatalogueSource> {
    return this.supply.recordPermission(staff, id, body, reason);
  }

  @Post('permissions/:id/revoke')
  @HttpCode(200)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  revokePermission(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('R') reason: string,
  ): Promise<AdminCatalogueSource> {
    return this.supply.revokePermission(staff, id, reason);
  }

  // Products -------------------------------------------------------------------------------------

  @Post('products')
  @HttpCode(201)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  createProduct(
    @CurrentStaff() staff: StaffActor,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(CreateCatalogueProduct)) body: CreateCatalogueProduct,
  ): Promise<AdminCatalogueProductDetail> {
    return this.review.create(staff, body, reason);
  }

  @Get('products/:id')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ALL })
  product(@Param('id', uuid) id: string): Promise<AdminCatalogueProductDetail> {
    return this.review.detail(id);
  }

  @Patch('products/:id')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  correct(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(CorrectCatalogueProduct)) body: CorrectCatalogueProduct,
  ): Promise<AdminCatalogueProductDetail> {
    return this.review.correct(staff, id, body, reason);
  }

  @Post('products/:id/approve')
  @HttpCode(200)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  approve(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('R') reason: string,
  ): Promise<AdminCatalogueProductDetail> {
    return this.review.approve(staff, id, reason);
  }

  @Post('products/:id/reject')
  @HttpCode(200)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  reject(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(RejectCatalogueProduct)) body: RejectCatalogueProduct,
  ): Promise<AdminCatalogueProductDetail> {
    return this.review.reject(staff, id, body, reason);
  }

  @Post('products/:id/merge')
  @HttpCode(200)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  merge(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(MergeCatalogueProduct)) body: MergeCatalogueProduct,
  ): Promise<AdminCatalogueProductDetail> {
    return this.review.merge(staff, id, body, reason);
  }

  @Post('products/:id/images')
  @HttpCode(200)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  attachImage(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(AttachCatalogueImage)) body: AttachCatalogueImage,
  ): Promise<AdminCatalogueProductDetail> {
    return this.review.attachImage(staff, id, body, reason);
  }

  @Delete('products/:id/images/:imageId')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  detachImage(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @Param('imageId', uuid) imageId: string,
    @ActionReason('R') reason: string,
  ): Promise<AdminCatalogueProductDetail> {
    return this.review.detachImage(staff, id, imageId, reason);
  }

  // Variants: prices and availability ------------------------------------------------------------

  @Post('variants/:id/prices')
  @HttpCode(201)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  addPrice(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(AddCataloguePrice)) body: AddCataloguePrice,
  ): Promise<AdminCatalogueProduct> {
    return this.review.addPrice(staff, id, body, reason);
  }

  @Put('variants/:id/availability/:city')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  setAvailability(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @Param('city', new ZodPipe(City)) city: string,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(SetCatalogueAvailability)) body: SetCatalogueAvailability,
  ): Promise<AdminCatalogueProduct> {
    return this.review.setAvailability(staff, id, city, body, reason);
  }
}
