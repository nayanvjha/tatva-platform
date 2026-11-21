import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Put } from '@nestjs/common';
import {
  PreviewCatalogueSheet,
  ProposeSupplierProfile,
  ReplySupplierEnquiry,
  StartSupplierImport,
  type AdminCatalogueIngestJob,
  type AdminCatalogueIngestJobList,
  type AdminCatalogueIngestReport,
  type CatalogueSheetPreview,
  type SupplierEnquiryList,
  type SupplierEnquiryThread,
  type SupplierHome,
  type SupplierMe,
  type SupplierProductList,
  type SupplierProfile,
  type SupplierSourceList,
  type SupplierTeam,
} from '@tatva/contracts';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit, type RateLimitPolicy } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { CatalogueIngestService } from '../catalogue/catalogue-ingest.service';
import { SupplierAccessService } from './supplier-access.service';
import { SupplierEnquiriesService } from './supplier-enquiries.service';
import { SupplierPortalService } from './supplier-portal.service';

/** Supplier members are signed-in, consented accounts of either role (D-EC-1702). */
const MEMBER = { realm: 'app', auth: 'session', states: ['active'], role: 'any' } as const;
const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });

/** EC-017 (an estimate to tune): supplier area reads and writes per member per minute. */
const L_SUPPLIER_READ: RateLimitPolicy = {
  id: 'supplier_read',
  limit: 120,
  windowS: 60,
  key: 'user',
};
const L_SUPPLIER_WRITE: RateLimitPolicy = {
  id: 'supplier_write',
  limit: 30,
  windowS: 60,
  key: 'user',
};
/** Sheet uploads and previews: 20 per member per hour (an estimate to tune). */
const L_SUPPLIER_UPLOAD: RateLimitPolicy = {
  id: 'supplier_upload',
  limit: 20,
  windowS: 3_600,
  key: 'user',
};

/**
 * EC-017 supplier area (`/supplier/*`, D-EC-14: web only, D-EC-1703). Phone-code web sign-in
 * (DS-008), then every route resolves the member's organisation from the session; another
 * organisation's import or enquiry answers 404. 404 everywhere while `supplier_onboarding` is off;
 * 403 `SUPPLIER_NOT_MEMBER` for a signed-in account that is not a live member.
 */
@Controller('supplier')
@WebSession()
export class SupplierPortalController {
  constructor(
    private readonly access: SupplierAccessService,
    private readonly portal: SupplierPortalService,
    private readonly ingest: CatalogueIngestService,
    private readonly enquiries: SupplierEnquiriesService,
  ) {}

  @Get('me')
  @Access(MEMBER)
  @RateLimit(L_SUPPLIER_READ)
  async me(@CurrentUser() actor: UserActor): Promise<SupplierMe> {
    return this.portal.me(await this.access.resolve(actor));
  }

  @Get('home')
  @Access(MEMBER)
  @RateLimit(L_SUPPLIER_READ)
  async home(@CurrentUser() actor: UserActor): Promise<SupplierHome> {
    return this.portal.home(await this.access.resolve(actor));
  }

  @Get('profile')
  @Access(MEMBER)
  @RateLimit(L_SUPPLIER_READ)
  async profile(@CurrentUser() actor: UserActor): Promise<SupplierProfile> {
    return this.portal.profile(await this.access.resolve(actor));
  }

  @Put('profile')
  @Access(MEMBER)
  @RateLimit(L_SUPPLIER_WRITE)
  async propose(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(ProposeSupplierProfile)) body: ProposeSupplierProfile,
  ): Promise<SupplierProfile> {
    return this.portal.propose(await this.access.resolve(actor), body);
  }

  @Get('products')
  @Access(MEMBER)
  @RateLimit(L_SUPPLIER_READ)
  async products(@CurrentUser() actor: UserActor): Promise<SupplierProductList> {
    return this.portal.products(await this.access.resolve(actor));
  }

  @Get('sources')
  @Access(MEMBER)
  @RateLimit(L_SUPPLIER_READ)
  async sources(@CurrentUser() actor: UserActor): Promise<SupplierSourceList> {
    return this.portal.sources(await this.access.resolve(actor));
  }

  @Get('team')
  @Access(MEMBER)
  @RateLimit(L_SUPPLIER_READ)
  async team(@CurrentUser() actor: UserActor): Promise<SupplierTeam> {
    return this.portal.team(await this.access.resolve(actor));
  }

  // Imports (EC-SU-03, EC-SU-04) -------------------------------------------------------------------

  @Post('imports/preview')
  @HttpCode(200)
  @Access(MEMBER)
  @RateLimit(L_SUPPLIER_UPLOAD)
  async preview(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(PreviewCatalogueSheet)) body: PreviewCatalogueSheet,
  ): Promise<CatalogueSheetPreview> {
    return this.ingest.previewForSupplier(await this.access.resolve(actor), body);
  }

  @Post('imports')
  @HttpCode(201)
  @Access(MEMBER)
  @RateLimit(L_SUPPLIER_UPLOAD)
  async startImport(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(StartSupplierImport)) body: StartSupplierImport,
  ): Promise<AdminCatalogueIngestJob> {
    return this.ingest.startSupplierSheet(await this.access.resolve(actor), body);
  }

  @Get('imports')
  @Access(MEMBER)
  @RateLimit(L_SUPPLIER_READ)
  async imports(@CurrentUser() actor: UserActor): Promise<AdminCatalogueIngestJobList> {
    return this.ingest.supplierJobs((await this.access.resolve(actor)).supplierId);
  }

  @Get('imports/:id')
  @Access(MEMBER)
  @RateLimit(L_SUPPLIER_READ)
  async importReport(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
  ): Promise<AdminCatalogueIngestReport> {
    return this.ingest.supplierReport((await this.access.resolve(actor)).supplierId, id);
  }

  @Post('imports/:id/run')
  @HttpCode(200)
  @Access(MEMBER)
  @RateLimit(L_SUPPLIER_UPLOAD)
  async runImport(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
  ): Promise<AdminCatalogueIngestJob> {
    return this.ingest.runSupplierCheck(await this.access.resolve(actor), id);
  }

  // Enquiries (EC-SU-06) ---------------------------------------------------------------------------

  @Get('enquiries')
  @Access(MEMBER)
  @RateLimit(L_SUPPLIER_READ)
  async enquiryList(@CurrentUser() actor: UserActor): Promise<SupplierEnquiryList> {
    return this.enquiries.supplierList(await this.access.resolve(actor));
  }

  @Get('enquiries/:id')
  @Access(MEMBER)
  @RateLimit(L_SUPPLIER_READ)
  async enquiry(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
  ): Promise<SupplierEnquiryThread> {
    return this.enquiries.supplierThread(await this.access.resolve(actor), id);
  }

  @Post('enquiries/:id/replies')
  @HttpCode(201)
  @Access(MEMBER)
  @RateLimit(L_SUPPLIER_WRITE)
  async reply(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(ReplySupplierEnquiry)) body: ReplySupplierEnquiry,
  ): Promise<SupplierEnquiryThread> {
    return this.enquiries.supplierReply(await this.access.resolve(actor), id, body);
  }

  @Post('enquiries/:id/close')
  @HttpCode(200)
  @Access(MEMBER)
  @RateLimit(L_SUPPLIER_WRITE)
  async close(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
  ): Promise<SupplierEnquiryThread> {
    return this.enquiries.supplierClose(await this.access.resolve(actor), id);
  }
}
