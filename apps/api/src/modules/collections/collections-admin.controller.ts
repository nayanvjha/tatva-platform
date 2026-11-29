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
  Query,
} from '@nestjs/common';
import {
  AdminCollectionListQuery,
  CollectionCreate,
  CollectionItemAdd,
  CollectionItemPatch,
  CollectionPatch,
  ReorderRequest,
  SpecFieldList,
  TaxonomyNodeCreate,
  TaxonomyNodePatch,
  type AdminCollection,
  type AdminCollectionDetail,
  type AdminCollectionList,
  type AdminTaxonomyNode,
  type AdminTaxonomyNodeList,
  type ExpiryList,
  type IngestionOverview,
  type TaggingQueue,
} from '@tatva/contracts';
import { Access } from '../../common/access/access.decorator';
import { CurrentStaff, type StaffActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { ActionReason } from '../../common/http/action-reason';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { CollectionsAdminService } from './collections-admin.service';

/** Support reads; Operations write; a Super admin passes every check (08 section 5). */
const ALL = {
  realm: 'admin',
  auth: 'staff',
  staffRoles: ['ops', 'support', 'super_admin'],
} as const;
const OPS = { realm: 'admin', auth: 'staff', staffRoles: ['ops', 'super_admin'] } as const;
const collectionId = new ParseUUIDPipe({
  exceptionFactory: () => new ApiError('COLLECTION_NOT_FOUND'),
});
const itemId = new ParseUUIDPipe({
  exceptionFactory: () => new ApiError('COLLECTION_ITEM_NOT_FOUND'),
});
const nodeId = new ParseUUIDPipe({
  exceptionFactory: () => new ApiError('TAXONOMY_NODE_NOT_FOUND'),
});

/**
 * G-06: the staff Collections workspace (API_PLAN section 2). Every write takes `X-Action-Reason`
 * and writes one audit row; the whole group answers 404 FEATURE_OFF while
 * `features.design_collections_admin` is off.
 */
@Controller('admin')
export class CollectionsAdminController {
  constructor(private readonly admin: CollectionsAdminService) {}

  // Taxonomy ------------------------------------------------------------------------------------

  @Get('taxonomy/nodes')
  @Access(ALL)
  nodes(): Promise<AdminTaxonomyNodeList> {
    return this.admin.nodes();
  }

  @Post('taxonomy/nodes')
  @HttpCode(201)
  @Access(OPS)
  createNode(
    @CurrentStaff() staff: StaffActor,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(TaxonomyNodeCreate)) body: TaxonomyNodeCreate,
  ): Promise<AdminTaxonomyNode> {
    return this.admin.createNode(staff, body, reason);
  }

  @Patch('taxonomy/nodes/:id')
  @Access(OPS)
  patchNode(
    @CurrentStaff() staff: StaffActor,
    @ActionReason('R') reason: string,
    @Param('id', nodeId) id: string,
    @Body(new ZodPipe(TaxonomyNodePatch)) body: TaxonomyNodePatch,
  ): Promise<AdminTaxonomyNode> {
    return this.admin.patchNode(staff, id, body, reason);
  }

  @Get('taxonomy/nodes/:id/spec-fields')
  @Access(ALL)
  specFields(@Param('id', nodeId) id: string): Promise<SpecFieldList> {
    return this.admin.specFields(id);
  }

  @Put('taxonomy/nodes/:id/spec-fields')
  @Access(OPS)
  putSpecFields(
    @CurrentStaff() staff: StaffActor,
    @ActionReason('R') reason: string,
    @Param('id', nodeId) id: string,
    @Body(new ZodPipe(SpecFieldList)) body: SpecFieldList,
  ): Promise<SpecFieldList> {
    return this.admin.putSpecFields(staff, id, body, reason);
  }

  // Views ---------------------------------------------------------------------------------------

  @Get('collections/tagging')
  @Access(ALL)
  tagging(): Promise<TaggingQueue> {
    return this.admin.tagging();
  }

  @Get('collections/expiry')
  @Access(ALL)
  expiry(): Promise<ExpiryList> {
    return this.admin.expiry();
  }

  @Get('collections/ingestion')
  @Access(ALL)
  ingestion(): Promise<IngestionOverview> {
    return this.admin.ingestion();
  }

  // Collections -----------------------------------------------------------------------------------

  @Get('collections')
  @Access(ALL)
  list(
    @Query(new ZodPipe(AdminCollectionListQuery)) q: AdminCollectionListQuery,
  ): Promise<AdminCollectionList> {
    return this.admin.list(q);
  }

  @Post('collections')
  @HttpCode(201)
  @Access(OPS)
  create(
    @CurrentStaff() staff: StaffActor,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(CollectionCreate)) body: CollectionCreate,
  ): Promise<AdminCollection> {
    return this.admin.create(staff, body, reason);
  }

  @Get('collections/:id')
  @Access(ALL)
  detail(@Param('id', collectionId) id: string): Promise<AdminCollectionDetail> {
    return this.admin.detail(id);
  }

  @Patch('collections/:id')
  @Access(OPS)
  patch(
    @CurrentStaff() staff: StaffActor,
    @ActionReason('R') reason: string,
    @Param('id', collectionId) id: string,
    @Body(new ZodPipe(CollectionPatch)) body: CollectionPatch,
  ): Promise<AdminCollection> {
    return this.admin.patch(staff, id, body, reason);
  }

  @Post('collections/:id/publish')
  @HttpCode(200)
  @Access(OPS)
  publish(
    @CurrentStaff() staff: StaffActor,
    @ActionReason('R') reason: string,
    @Param('id', collectionId) id: string,
  ): Promise<AdminCollection> {
    return this.admin.publish(staff, id, reason);
  }

  @Post('collections/:id/unpublish')
  @HttpCode(200)
  @Access(OPS)
  unpublish(
    @CurrentStaff() staff: StaffActor,
    @ActionReason('R') reason: string,
    @Param('id', collectionId) id: string,
  ): Promise<AdminCollection> {
    return this.admin.unpublish(staff, id, reason);
  }

  @Post('collections/:id/items')
  @HttpCode(201)
  @Access(OPS)
  addItem(
    @CurrentStaff() staff: StaffActor,
    @ActionReason('R') reason: string,
    @Param('id', collectionId) id: string,
    @Body(new ZodPipe(CollectionItemAdd)) body: CollectionItemAdd,
  ): Promise<AdminCollectionDetail> {
    return this.admin.addItem(staff, id, body, reason);
  }

  @Post('collections/:id/items/reorder')
  @HttpCode(200)
  @Access(OPS)
  reorder(
    @CurrentStaff() staff: StaffActor,
    @ActionReason('R') reason: string,
    @Param('id', collectionId) id: string,
    @Body(new ZodPipe(ReorderRequest)) body: ReorderRequest,
  ): Promise<AdminCollectionDetail> {
    return this.admin.reorder(staff, id, body, reason);
  }

  @Patch('collections/:id/items/:itemId')
  @Access(OPS)
  patchItem(
    @CurrentStaff() staff: StaffActor,
    @ActionReason('R') reason: string,
    @Param('id', collectionId) id: string,
    @Param('itemId', itemId) item: string,
    @Body(new ZodPipe(CollectionItemPatch)) body: CollectionItemPatch,
  ): Promise<AdminCollectionDetail> {
    return this.admin.patchItem(staff, id, item, body, reason);
  }

  @Delete('collections/:id/items/:itemId')
  @Access(OPS)
  removeItem(
    @CurrentStaff() staff: StaffActor,
    @ActionReason('R') reason: string,
    @Param('id', collectionId) id: string,
    @Param('itemId', itemId) item: string,
  ): Promise<AdminCollectionDetail> {
    return this.admin.removeItem(staff, id, item, reason);
  }
}
