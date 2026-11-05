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
  CreateLibraryAsset,
  CreateLibraryLicence,
  CreateLibrarySource,
  LibraryAssetsQuery,
  LibraryBulkRequest,
  LibraryDuplicatesQuery,
  LibraryImportRequest,
  LibraryLicencesQuery,
  LibraryRelinkRequest,
  LibraryTransitionRequest,
  LibraryUploadRequest,
  UpdateLibraryAsset,
  UpdateLibraryLicence,
  UpdateLibrarySource,
  type CreateFileResult,
  type LibraryAsset,
  type LibraryAssetDetail,
  type LibraryAssetList,
  type LibraryBulkResult,
  type LibraryDuplicateList,
  type LibraryImportStarted,
  type LibraryLicence,
  type LibraryLicenceList,
  type LibrarySource,
  type LibrarySourceList,
  type LibraryStatus,
} from '@tatva/contracts';
import { Access } from '../../common/access/access.decorator';
import { CurrentStaff, type StaffActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { ActionReason } from '../../common/http/action-reason';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { LibraryAssetsService } from './library-assets.service';
import { LibraryImportService } from './library-import.service';
import { LibraryOpsService } from './library-ops.service';
import { LibraryRecordsService } from './library-records.service';
import { LibraryService } from './library.service';

/** Every staff role reads, as the Studio curation reads (TC2.4); Operations and Super admins write. */
const ALL = ['ops', 'support', 'super_admin'] as const;
const OPS = ['ops', 'super_admin'] as const;
/** The import job J-36 (D-TC-51): Super admins only. */
const SUPER = ['super_admin'] as const;

const assetId = new ParseUUIDPipe({
  exceptionFactory: () => new ApiError('LIBRARY_ASSET_NOT_FOUND'),
});
const sourceId = new ParseUUIDPipe({
  exceptionFactory: () => new ApiError('LIBRARY_SOURCE_NOT_FOUND'),
});
const licenceId = new ParseUUIDPipe({
  exceptionFactory: () => new ApiError('LIBRARY_LICENCE_NOT_FOUND'),
});

/**
 * The content library in the admin realm: the status route (community Phase 1, D-TC-31) and the
 * sources, licences, assets, upload and transition routes (TC3.2, D-TC-55). Every write takes
 * `X-Action-Reason` and writes one audit row; every move also writes a library event and the
 * `library_asset_transitioned` server event.
 */
@Controller('admin/studio/library')
export class LibraryAdminController {
  constructor(
    private readonly library: LibraryService,
    private readonly records: LibraryRecordsService,
    private readonly assets: LibraryAssetsService,
    private readonly imports: LibraryImportService,
    private readonly ops: LibraryOpsService,
  ) {}

  @Get('status')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ALL })
  status(): Promise<LibraryStatus> {
    return this.library.status();
  }

  // Sources -----------------------------------------------------------------------------------

  @Get('sources')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ALL })
  sources(): Promise<LibrarySourceList> {
    return this.records.listSources();
  }

  @Post('sources')
  @HttpCode(201)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  createSource(
    @CurrentStaff() staff: StaffActor,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(CreateLibrarySource)) body: CreateLibrarySource,
  ): Promise<LibrarySource> {
    return this.records.createSource(staff, body, reason);
  }

  @Patch('sources/:id')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  updateSource(
    @CurrentStaff() staff: StaffActor,
    @Param('id', sourceId) id: string,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(UpdateLibrarySource)) body: UpdateLibrarySource,
  ): Promise<LibrarySource> {
    return this.records.updateSource(staff, id, body, reason);
  }

  // Licences ----------------------------------------------------------------------------------

  @Get('licences')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ALL })
  licences(
    @Query(new ZodPipe(LibraryLicencesQuery)) query: LibraryLicencesQuery,
  ): Promise<LibraryLicenceList> {
    return this.records.listLicences(query);
  }

  @Post('licences')
  @HttpCode(201)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  createLicence(
    @CurrentStaff() staff: StaffActor,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(CreateLibraryLicence)) body: CreateLibraryLicence,
  ): Promise<LibraryLicence> {
    return this.records.createLicence(staff, body, reason);
  }

  @Patch('licences/:id')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  updateLicence(
    @CurrentStaff() staff: StaffActor,
    @Param('id', licenceId) id: string,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(UpdateLibraryLicence)) body: UpdateLibraryLicence,
  ): Promise<LibraryLicence> {
    return this.records.updateLicence(staff, id, body, reason);
  }

  // Assets ------------------------------------------------------------------------------------

  @Get('assets')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ALL })
  list(
    @Query(new ZodPipe(LibraryAssetsQuery)) query: LibraryAssetsQuery,
  ): Promise<LibraryAssetList> {
    return this.assets.list(query);
  }

  @Post('assets')
  @HttpCode(201)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  create(
    @CurrentStaff() staff: StaffActor,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(CreateLibraryAsset)) body: CreateLibraryAsset,
  ): Promise<LibraryAsset> {
    return this.assets.create(staff, body, reason);
  }

  /**
   * Bulk category and status moves (TC3.5, D-TC-55): at most 200 ids, one transaction each, the
   * same graph as one move. A move needing a new licence is refused per id. Declared before
   * `assets/:id` so the path is never read as an id.
   */
  @Post('assets/bulk')
  @HttpCode(200)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  bulk(
    @CurrentStaff() staff: StaffActor,
    @ActionReason('C1') reason: string,
    @Body(new ZodPipe(LibraryBulkRequest)) body: LibraryBulkRequest,
  ): Promise<LibraryBulkResult> {
    return this.ops.bulk(staff, body, reason);
  }

  @Get('assets/:id')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ALL })
  detail(@Param('id', assetId) id: string): Promise<LibraryAssetDetail> {
    return this.assets.detail(id);
  }

  @Patch('assets/:id')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  update(
    @CurrentStaff() staff: StaffActor,
    @Param('id', assetId) id: string,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(UpdateLibraryAsset)) body: UpdateLibraryAsset,
  ): Promise<LibraryAsset> {
    return this.assets.update(staff, id, body, reason);
  }

  @Post('assets/:id/relink')
  @HttpCode(200)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  relink(
    @CurrentStaff() staff: StaffActor,
    @Param('id', assetId) id: string,
    @ActionReason('C1') reason: string,
    @Body(new ZodPipe(LibraryRelinkRequest)) body: LibraryRelinkRequest,
  ): Promise<LibraryAsset> {
    return this.assets.relink(staff, id, body.licence_id, reason);
  }

  @Post('assets/:id/upload')
  @HttpCode(201)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  upload(
    @CurrentStaff() staff: StaffActor,
    @Param('id', assetId) id: string,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(LibraryUploadRequest)) body: LibraryUploadRequest,
  ): Promise<CreateFileResult> {
    return this.assets.upload(staff, id, body, reason);
  }

  @Post('assets/:id/upload/complete')
  @HttpCode(200)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  complete(
    @CurrentStaff() staff: StaffActor,
    @Param('id', assetId) id: string,
    @ActionReason('R') reason: string,
  ): Promise<LibraryAsset> {
    return this.assets.completeUpload(staff, id, reason);
  }

  @Post('assets/:id/transition')
  @HttpCode(200)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  transition(
    @CurrentStaff() staff: StaffActor,
    @Param('id', assetId) id: string,
    @ActionReason('C1') reason: string,
    @Body(new ZodPipe(LibraryTransitionRequest)) body: LibraryTransitionRequest,
  ): Promise<LibraryAsset> {
    return this.assets.transition(staff, id, body.to_status, body.checklist, reason);
  }

  /** Staff decide a suspected duplicate is not one: the mark that holds approval is cleared. */
  @Post('assets/:id/clear-duplicate')
  @HttpCode(200)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: OPS })
  clearDuplicate(
    @CurrentStaff() staff: StaffActor,
    @Param('id', assetId) id: string,
    @ActionReason('C1') reason: string,
  ): Promise<LibraryAsset> {
    return this.ops.clearDuplicate(staff, id, reason);
  }

  // Duplicates (TC3.5) -----------------------------------------------------------------------

  /** sha256 and pHash pairs across library files, portfolio files and removed fingerprints. */
  @Get('duplicates')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ALL })
  duplicates(
    @Query(new ZodPipe(LibraryDuplicatesQuery)) query: LibraryDuplicatesQuery,
  ): Promise<LibraryDuplicateList> {
    return this.ops.duplicates(query);
  }

  // Import (TC3.4) ---------------------------------------------------------------------------

  /** Queues one J-36 run; refused in production and while `features.licensed_content` is off. */
  @Post('import')
  @HttpCode(202)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: SUPER })
  startImport(
    @CurrentStaff() staff: StaffActor,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(LibraryImportRequest)) body: LibraryImportRequest,
  ): Promise<LibraryImportStarted> {
    return this.imports.start(staff, body, reason);
  }
}
