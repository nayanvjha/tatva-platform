import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import {
  PreviewCatalogueSheet,
  RetryCatalogueIngest,
  StartCatalogueFeedIngest,
  StartCatalogueSheetIngest,
  type AdminCatalogueIngestJob,
  type AdminCatalogueIngestJobList,
  type AdminCatalogueIngestReport,
  type AdminCatalogueRights,
  type CatalogueImagesRemoved,
  type CatalogueSheetPreview,
} from '@tatva/contracts';
import { Access } from '../../common/access/access.decorator';
import { CurrentStaff, type StaffActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { ActionReason } from '../../common/http/action-reason';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { CatalogueIngestService } from './catalogue-ingest.service';

/** Every staff role reads; Operations and Super admins write (as the other catalogue routes). */
const ALL = ['ops', 'support', 'super_admin'] as const;
const OPS = ['ops', 'super_admin'] as const;

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });

/** Starts share the BF-092 import bucket: 10 files per staff member per hour (proposal). */
const IMPORT_LIMIT = {
  id: 'catalogue_import',
  limit: 10,
  windowS: 3_600,
  key: 'user',
  limitSetting: 'catalogue_import_per_hour',
} as const;

/**
 * EC-005 (TATVA-DOCS/36 Prompt 005; D-EC-05): catalogue ingestion. A sheet or a permitted feed is
 * imported as a J-40 job; every imported product lands in the review queue. Staff realm only;
 * every write takes `X-Action-Reason` and writes one audit row.
 */
@Controller('admin/studio/catalogue')
export class CatalogueIngestController {
  constructor(private readonly ingest: CatalogueIngestService) {}

  @Post('ingest/preview')
  @HttpCode(200)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  @RateLimit({ id: 'catalogue_ingest_preview', limit: 60, windowS: 3_600, key: 'user' })
  preview(
    @CurrentStaff() staff: StaffActor,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(PreviewCatalogueSheet)) body: PreviewCatalogueSheet,
  ): Promise<CatalogueSheetPreview> {
    return this.ingest.preview(staff, body, reason);
  }

  @Post('ingest/sheet')
  @HttpCode(201)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  @RateLimit(IMPORT_LIMIT)
  startSheet(
    @CurrentStaff() staff: StaffActor,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(StartCatalogueSheetIngest)) body: StartCatalogueSheetIngest,
  ): Promise<AdminCatalogueIngestJob> {
    return this.ingest.startSheet(staff, body, reason);
  }

  @Post('ingest/feed')
  @HttpCode(201)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  @RateLimit(IMPORT_LIMIT)
  startFeed(
    @CurrentStaff() staff: StaffActor,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(StartCatalogueFeedIngest)) body: StartCatalogueFeedIngest,
  ): Promise<AdminCatalogueIngestJob> {
    return this.ingest.startFeed(staff, body, reason);
  }

  @Get('ingest')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ALL })
  jobs(): Promise<AdminCatalogueIngestJobList> {
    return this.ingest.jobs();
  }

  @Get('ingest/:id')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ALL })
  report(@Param('id', uuid) id: string): Promise<AdminCatalogueIngestReport> {
    return this.ingest.report(id);
  }

  @Post('ingest/:id/retry')
  @HttpCode(200)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  @RateLimit(IMPORT_LIMIT)
  retry(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(RetryCatalogueIngest)) body: RetryCatalogueIngest,
  ): Promise<AdminCatalogueIngestJob> {
    return this.ingest.retry(staff, id, body, reason);
  }

  @Post('ingest/:id/cancel')
  @HttpCode(200)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  cancel(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('R') reason: string,
  ): Promise<AdminCatalogueIngestJob> {
    return this.ingest.cancel(staff, id, reason);
  }

  @Get('rights')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ALL })
  rights(): Promise<AdminCatalogueRights> {
    return this.ingest.rights();
  }

  @Post('permissions/:id/remove-images')
  @HttpCode(200)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  removeImages(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('R') reason: string,
  ): Promise<CatalogueImagesRemoved> {
    return this.ingest.removeImages(staff, id, reason);
  }
}
