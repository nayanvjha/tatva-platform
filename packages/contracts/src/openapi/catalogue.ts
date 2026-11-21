import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import {
  AdminCatalogueFinish,
  AdminCatalogueFinishList,
  AdminCatalogueProduct,
  AdminCatalogueProductList,
  AdminCatalogueQuery,
  AttachFinishMap,
  CatalogueFinishesQuery,
  CatalogueFinishList,
  CatalogueImportRequest,
  CatalogueImportResult,
  CatalogueImportRunList,
  CatalogueProductDetail,
  CatalogueProductList,
  CatalogueProductsQuery,
  CreateCatalogueFinish,
  FinishMapKind,
  UpdateCatalogueFinish,
} from '../catalogue';
import {
  AddCataloguePrice,
  AdminCatalogueMaker,
  AdminCatalogueMakerList,
  AdminCatalogueProductDetail,
  AdminCatalogueSource,
  AdminCatalogueSourceList,
  AdminCatalogueSupplier,
  AdminCatalogueSupplierList,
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
} from '../catalogue-supply';
import {
  AdminCatalogueIngestJob,
  AdminCatalogueIngestJobList,
  AdminCatalogueIngestReport,
  AdminCatalogueRights,
  CatalogueImagesRemoved,
  CatalogueSheetPreview,
  PreviewCatalogueSheet,
  RetryCatalogueIngest,
  StartCatalogueFeedIngest,
  StartCatalogueSheetIngest,
} from '../catalogue-ingest';
import {
  CatalogueBrowseQuery,
  CatalogueBrowseResult,
  CatalogueCategoryList,
  CatalogueItemPage,
} from '../catalogue-browse';
import { z } from '../zod';

interface Helpers {
  error: (description: string) => ResponseConfig;
  requestIdHeader: Record<string, { schema: { type: 'string' }; description: string }>;
}

/**
 * DS-032 and DS-033 run by BF-092 (0.97.0): the product catalogue. Member reads are sign-in
 * optional and answer 404 while `features.plan_catalogue` is off; no member answer carries a
 * price before SD-12 (D-BF-0920). Staff routes take `X-Action-Reason` on every write and write one
 * audit row.
 */
export function registerCatalogue(registry: OpenAPIRegistry, { error, requestIdHeader }: Helpers) {
  const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
  const ok = (description: string, schema: z.ZodType) => ({
    description,
    headers: requestIdHeader,
    ...json(schema),
  });
  const list = registry.register('CatalogueProductList', CatalogueProductList);
  const detail = registry.register('CatalogueProductDetail', CatalogueProductDetail);
  const finishes = registry.register('CatalogueFinishList', CatalogueFinishList);
  const adminList = registry.register('AdminCatalogueProductList', AdminCatalogueProductList);
  const adminProduct = registry.register('AdminCatalogueProduct', AdminCatalogueProduct);
  const importResult = registry.register('CatalogueImportResult', CatalogueImportResult);
  const runs = registry.register('CatalogueImportRunList', CatalogueImportRunList);
  const adminFinish = registry.register('AdminCatalogueFinish', AdminCatalogueFinish);
  const adminFinishes = registry.register('AdminCatalogueFinishList', AdminCatalogueFinishList);
  const id = z.object({ id: z.uuid() });
  const mapParams = z.object({ id: z.uuid(), map: FinishMapKind });
  const memberCommon = {
    400: error('VALIDATION_FAILED'),
    404: error('NOT_FOUND (the catalogue is off, or no such listed product)'),
    429: error('RATE_LIMITED'),
  };
  const staff = [{ staffSession: [] }];
  const tags = ['Admin Studio'];
  const read = { 401: error('No staff session, or it ended'), 429: error('Rate limited') };
  const write = {
    ...read,
    400: error('VALIDATION_FAILED (also a missing X-Action-Reason)'),
    403: error('STAFF_ROLE_REQUIRED or CSRF_REJECTED'),
    404: error('NOT_FOUND'),
  };
  const actionReason = z.object({ 'x-action-reason': z.string().min(1) });
  const base = '/admin/studio/catalogue';

  registry.registerPath({
    method: 'get',
    path: '/catalogue/products',
    operationId: 'listCatalogueProducts',
    summary: 'Listed catalogue products with sizes and their provenance; never a price (DS-032)',
    tags: ['Catalogue'],
    security: [],
    request: { query: CatalogueProductsQuery },
    responses: { 200: ok('A page of products', list), ...memberCommon },
  });
  registry.registerPath({
    method: 'get',
    path: '/catalogue/products/{id}',
    operationId: 'getCatalogueProduct',
    summary: 'One listed product with availability by city; never a price (DS-032)',
    tags: ['Catalogue'],
    security: [],
    request: { params: id },
    responses: { 200: ok('The product', detail), ...memberCommon },
  });
  // EC-006 (0.108.0): homeowner browse and search. Approved, permitted products only; no price.
  const categoryList = registry.register('CatalogueCategoryList', CatalogueCategoryList);
  const browseResult = registry.register('CatalogueBrowseResult', CatalogueBrowseResult);
  const itemPage = registry.register('CatalogueItemPage', CatalogueItemPage);
  registry.registerPath({
    method: 'get',
    path: '/catalogue/categories',
    operationId: 'listCatalogueCategories',
    summary:
      'Categories with counts; whether text and photo search are set up; never a price (EC-006)',
    tags: ['Catalogue'],
    security: [],
    responses: { 200: ok('The categories', categoryList), ...memberCommon },
  });
  registry.registerPath({
    method: 'get',
    path: '/catalogue/browse',
    operationId: 'browseCatalogue',
    summary:
      'Browse and search listed products with filters, sort and facets; `q` needs product_search; never a price (EC-006)',
    tags: ['Catalogue'],
    security: [],
    request: { query: CatalogueBrowseQuery },
    responses: { 200: ok('A page of product cards', browseResult), ...memberCommon },
  });
  registry.registerPath({
    method: 'get',
    path: '/catalogue/items/{id}',
    operationId: 'getCatalogueItem',
    summary:
      'One listed product: gallery with credits, sizes, availability, public supplier fields, similar and related rails; never a price (EC-006)',
    tags: ['Catalogue'],
    security: [],
    request: { params: id },
    responses: { 200: ok('The product page', itemPage), ...memberCommon },
  });
  registry.registerPath({
    method: 'get',
    path: '/catalogue/finishes',
    operationId: 'listCatalogueFinishes',
    summary: 'Finishes by surface, with "textured" and attribution; never the licence (DS-033)',
    tags: ['Catalogue'],
    security: [],
    request: { query: CatalogueFinishesQuery },
    responses: { 200: ok('The finishes', finishes), ...memberCommon },
  });

  registry.registerPath({
    method: 'get',
    path: `${base}/products`,
    operationId: 'adminListCatalogueProducts',
    summary: 'Every catalogue product with variants and prices (staff only)',
    tags,
    security: staff,
    request: { query: AdminCatalogueQuery },
    responses: { 200: ok('A page of products', adminList), ...read },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/import`,
    operationId: 'importCatalogueFile',
    summary: 'Check (dry run) or import a products or prices CSV; all or nothing (DS-032)',
    tags,
    security: staff,
    request: { headers: actionReason, body: json(CatalogueImportRequest) },
    responses: {
      200: ok('The check or import result', importResult),
      413: error('FILE_TOO_LARGE (over limits.catalogue_import.max_bytes)'),
      422: error('CATALOGUE_IMPORT_INVALID (a real run with any bad row; details.rows)'),
      ...write,
    },
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/imports`,
    operationId: 'listCatalogueImports',
    summary: 'The last 100 import runs (staff only)',
    tags,
    security: staff,
    responses: { 200: ok('The runs', runs), ...read },
  });
  for (const action of ['retire', 'restore'] as const)
    registry.registerPath({
      method: 'post',
      path: `${base}/products/{id}/${action}`,
      operationId: action === 'retire' ? 'retireCatalogueProduct' : 'restoreCatalogueProduct',
      summary: `${action === 'retire' ? 'Retire' : 'Restore'} a product (staff, with a reason)`,
      tags,
      security: staff,
      request: { params: id, headers: actionReason },
      responses: {
        200: ok('The product', adminProduct),
        409: error('INVALID_STATE (already in that state)'),
        ...write,
      },
    });
  registry.registerPath({
    method: 'get',
    path: `${base}/finishes`,
    operationId: 'adminListCatalogueFinishes',
    summary: 'Every finish with its maps and licence state (staff only)',
    tags,
    security: staff,
    responses: { 200: ok('The finishes', adminFinishes), ...read },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/finishes`,
    operationId: 'createCatalogueFinish',
    summary: 'Add a finish (DS-033)',
    tags,
    security: staff,
    request: { headers: actionReason, body: json(CreateCatalogueFinish) },
    responses: {
      201: ok('The finish', adminFinish),
      409: error('FINISH_SLUG_TAKEN'),
      ...write,
    },
  });
  registry.registerPath({
    method: 'patch',
    path: `${base}/finishes/{id}`,
    operationId: 'updateCatalogueFinish',
    summary: "Change a finish's properties (DS-033)",
    tags,
    security: staff,
    request: { params: id, headers: actionReason, body: json(UpdateCatalogueFinish) },
    responses: { 200: ok('The finish', adminFinish), ...write },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/finishes/{id}/maps/{map}`,
    operationId: 'attachCatalogueFinishMap',
    summary: 'Attach a scanned library file as a texture map under a licence (DS-033)',
    tags,
    security: staff,
    request: { params: mapParams, headers: actionReason, body: json(AttachFinishMap) },
    responses: {
      200: ok('The finish', adminFinish),
      409: error('FINISH_MAP_LICENCE_REFUSED (details.reason)'),
      413: error('FILE_TOO_LARGE'),
      422: error('FILE_NOT_READY (the scan has not passed)'),
      ...write,
    },
  });
  registry.registerPath({
    method: 'delete',
    path: `${base}/finishes/{id}/maps/{map}`,
    operationId: 'detachCatalogueFinishMap',
    summary: 'Detach a map; the file is kept for audit (DS-033)',
    tags,
    security: staff,
    request: { params: mapParams, headers: actionReason },
    responses: { 200: ok('The finish', adminFinish), ...write },
  });

  // EC-004 (0.106.0; D-EC-05, D-EC-06): brands, suppliers, sources with written permission, and
  // product review, correction, merge, prices, availability and images. Staff only.
  const maker = registry.register('AdminCatalogueMaker', AdminCatalogueMaker);
  const makers = registry.register('AdminCatalogueMakerList', AdminCatalogueMakerList);
  const supplier = registry.register('AdminCatalogueSupplier', AdminCatalogueSupplier);
  const suppliers = registry.register('AdminCatalogueSupplierList', AdminCatalogueSupplierList);
  const source = registry.register('AdminCatalogueSource', AdminCatalogueSource);
  const sources = registry.register('AdminCatalogueSourceList', AdminCatalogueSourceList);
  const productDetail = registry.register(
    'AdminCatalogueProductDetail',
    AdminCatalogueProductDetail,
  );
  const imageParams = z.object({ id: z.uuid(), imageId: z.uuid() });
  const cityParams = z.object({ id: z.uuid(), city: z.string() });
  const conflicts = (codes: string) => ({ 409: error(codes) });
  type Row = {
    method: 'get' | 'post' | 'patch' | 'put' | 'delete';
    path: string;
    operationId: string;
    summary: string;
    params?: z.ZodObject;
    body?: z.ZodType;
    status: 200 | 201;
    out: z.ZodType;
    errors?: Record<number, ResponseConfig>;
  };
  const rows: Row[] = [
    {
      method: 'get',
      path: '/makers',
      operationId: 'adminListCatalogueMakers',
      summary: 'Every brand (maker) with its product count',
      status: 200,
      out: makers,
    },
    {
      method: 'post',
      path: '/makers',
      operationId: 'createCatalogueMaker',
      summary: 'Add a brand (EC-004)',
      body: CreateCatalogueMaker,
      status: 201,
      out: maker,
      errors: conflicts('CATALOGUE_SLUG_TAKEN'),
    },
    {
      method: 'patch',
      path: '/makers/{id}',
      operationId: 'updateCatalogueMaker',
      summary: 'Rename or pause a brand; the demo brand is fixed',
      params: id,
      body: UpdateCatalogueMaker,
      status: 200,
      out: maker,
      errors: conflicts('INVALID_STATE (the demo brand)'),
    },
    {
      method: 'get',
      path: '/suppliers',
      operationId: 'adminListCatalogueSuppliers',
      summary: 'Every supplier organisation with contact details (staff only, D-EC-06)',
      status: 200,
      out: suppliers,
    },
    {
      method: 'post',
      path: '/suppliers',
      operationId: 'createCatalogueSupplier',
      summary: 'Onboard a supplier organisation (starts in onboarding)',
      body: CreateCatalogueSupplier,
      status: 201,
      out: supplier,
      errors: conflicts('CATALOGUE_SLUG_TAKEN'),
    },
    {
      method: 'patch',
      path: '/suppliers/{id}',
      operationId: 'updateCatalogueSupplier',
      summary: 'Change a supplier; status active is the staff verification',
      params: id,
      body: UpdateCatalogueSupplier,
      status: 200,
      out: supplier,
    },
    {
      method: 'get',
      path: '/sources',
      operationId: 'adminListCatalogueSources',
      summary: 'Every catalogue source with its written-permission records (D-EC-05)',
      status: 200,
      out: sources,
    },
    {
      method: 'post',
      path: '/sources',
      operationId: 'createCatalogueSource',
      summary: 'Add a source (never a social or pin site)',
      body: CreateCatalogueSource,
      status: 201,
      out: source,
    },
    {
      method: 'patch',
      path: '/sources/{id}',
      operationId: 'updateCatalogueSource',
      summary: 'Rename, pause or end a source',
      params: id,
      body: UpdateCatalogueSource,
      status: 200,
      out: source,
    },
    {
      method: 'post',
      path: '/sources/{id}/permissions',
      operationId: 'recordCataloguePermission',
      summary: 'Record a written permission with each permitted use kept separately',
      params: id,
      body: RecordCataloguePermission,
      status: 201,
      out: source,
      errors: conflicts("INVALID_STATE (Tatva's own source needs none)"),
    },
    {
      method: 'post',
      path: '/permissions/{id}/revoke',
      operationId: 'revokeCataloguePermission',
      summary: "Revoke a permission; the source's products leave members at once",
      params: id,
      status: 200,
      out: source,
      errors: conflicts('INVALID_STATE (already revoked)'),
    },
    {
      method: 'post',
      path: '/products',
      operationId: 'createCatalogueProduct',
      summary: 'Enter a product from a source; it lands in review',
      body: CreateCatalogueProduct,
      status: 201,
      out: productDetail,
      errors: conflicts('CATALOGUE_SLUG_TAKEN, CATALOGUE_DUPLICATE (details.field), INVALID_STATE'),
    },
    {
      method: 'get',
      path: '/products/{id}',
      operationId: 'adminGetCatalogueProduct',
      summary: 'One product with field sources, history, duplicates, images and 3D slots',
      params: id,
      status: 200,
      out: productDetail,
    },
    {
      method: 'patch',
      path: '/products/{id}',
      operationId: 'correctCatalogueProduct',
      summary: 'Correct a product against the version the editor saw',
      params: id,
      body: CorrectCatalogueProduct,
      status: 200,
      out: productDetail,
      errors: conflicts('CATALOGUE_VERSION_STALE, INVALID_STATE'),
    },
    {
      method: 'post',
      path: '/products/{id}/approve',
      operationId: 'approveCatalogueProduct',
      summary: 'Approve a product; needs a source permission on file (D-EC-05)',
      params: id,
      status: 200,
      out: productDetail,
      errors: conflicts('CATALOGUE_PERMISSION_MISSING, INVALID_STATE'),
    },
    {
      method: 'post',
      path: '/products/{id}/reject',
      operationId: 'rejectCatalogueProduct',
      summary: 'Reject a product with a note',
      params: id,
      body: RejectCatalogueProduct,
      status: 200,
      out: productDetail,
      errors: conflicts('INVALID_STATE'),
    },
    {
      method: 'post',
      path: '/products/{id}/merge',
      operationId: 'mergeCatalogueProduct',
      summary: 'Merge a duplicate into the product it repeats; variants keep their ids',
      params: id,
      body: MergeCatalogueProduct,
      status: 200,
      out: productDetail,
      errors: conflicts('CATALOGUE_MERGE_REFUSED (details.reason)'),
    },
    {
      method: 'post',
      path: '/products/{id}/images',
      operationId: 'attachCatalogueImage',
      summary: "Attach a scanned library image under the source's permission",
      params: id,
      body: AttachCatalogueImage,
      status: 200,
      out: productDetail,
      errors: conflicts('CATALOGUE_PERMISSION_MISSING, INVALID_STATE'),
    },
    {
      method: 'delete',
      path: '/products/{id}/images/{imageId}',
      operationId: 'detachCatalogueImage',
      summary: 'Detach an image; the file is kept for audit',
      params: imageParams,
      status: 200,
      out: productDetail,
    },
    {
      method: 'post',
      path: '/variants/{id}/prices',
      operationId: 'addCataloguePrice',
      summary: 'Record a price as seen, with city, date and source (staff only)',
      params: id,
      body: AddCataloguePrice,
      status: 201,
      out: adminProduct,
    },
    {
      method: 'put',
      path: '/variants/{id}/availability/{city}',
      operationId: 'setCatalogueAvailability',
      summary: 'Set availability in a city with its date and source',
      params: cityParams,
      body: SetCatalogueAvailability,
      status: 200,
      out: adminProduct,
    },
    // EC-005 (0.107.0; D-EC-05): supplier sheet and permitted feed imports as worker jobs, the
    // import history and report, the rights page and the removal of photos under an ended permission.
    {
      method: 'post',
      path: '/ingest/preview',
      operationId: 'previewCatalogueSheet',
      summary: 'Read the columns and first rows of a sheet and suggest a field mapping',
      body: PreviewCatalogueSheet,
      status: 200,
      out: registry.register('CatalogueSheetPreview', CatalogueSheetPreview),
      errors: {
        413: error('FILE_TOO_LARGE'),
        422: error('CATALOGUE_INGEST_FILE (details.reason)'),
      },
    },
    {
      method: 'post',
      path: '/ingest/sheet',
      operationId: 'startCatalogueSheetIngest',
      summary: "Import a supplier's sheet (CSV or Excel) as a job; products land in review",
      body: StartCatalogueSheetIngest,
      status: 201,
      out: registry.register('AdminCatalogueIngestJob', AdminCatalogueIngestJob),
      errors: {
        ...conflicts('CATALOGUE_INGEST_NOT_PERMITTED (details.reason)'),
        413: error('FILE_TOO_LARGE'),
        422: error('CATALOGUE_INGEST_FILE (details.reason)'),
      },
    },
    {
      method: 'post',
      path: '/ingest/feed',
      operationId: 'startCatalogueFeedIngest',
      summary: "Import a feed under the source's fetch address, with its permission to fetch",
      body: StartCatalogueFeedIngest,
      status: 201,
      out: AdminCatalogueIngestJob,
      errors: conflicts('CATALOGUE_INGEST_NOT_PERMITTED (details.reason)'),
    },
    {
      method: 'get',
      path: '/ingest',
      operationId: 'adminListCatalogueIngestJobs',
      summary: 'The last 100 imports with their state and counts (EC-A-04)',
      status: 200,
      out: registry.register('AdminCatalogueIngestJobList', AdminCatalogueIngestJobList),
    },
    {
      method: 'get',
      path: '/ingest/{id}',
      operationId: 'adminGetCatalogueIngestReport',
      summary: 'One import with every row and photo and what happened to it',
      params: id,
      status: 200,
      out: registry.register('AdminCatalogueIngestReport', AdminCatalogueIngestReport),
    },
    {
      method: 'post',
      path: '/ingest/{id}/retry',
      operationId: 'retryCatalogueIngest',
      summary: 'Run a failed, cancelled or checked import again (optionally with a new mapping)',
      params: id,
      body: RetryCatalogueIngest,
      status: 200,
      out: AdminCatalogueIngestJob,
      errors: conflicts('CATALOGUE_INGEST_STATE, CATALOGUE_INGEST_NOT_PERMITTED'),
    },
    {
      method: 'post',
      path: '/ingest/{id}/cancel',
      operationId: 'cancelCatalogueIngest',
      summary: 'Stop an import that is waiting or running; rows already written stay in review',
      params: id,
      status: 200,
      out: AdminCatalogueIngestJob,
      errors: conflicts('CATALOGUE_INGEST_STATE'),
    },
    {
      method: 'get',
      path: '/rights',
      operationId: 'adminCatalogueRights',
      summary: 'Written permissions with their end dates and what depends on them (EC-A-05)',
      status: 200,
      out: registry.register('AdminCatalogueRights', AdminCatalogueRights),
    },
    {
      method: 'post',
      path: '/permissions/{id}/remove-images',
      operationId: 'removeCatalogueImagesForPermission',
      summary: 'Remove the product photos held under a revoked or ended permission',
      params: id,
      status: 200,
      out: registry.register('CatalogueImagesRemoved', CatalogueImagesRemoved),
      errors: conflicts('INVALID_STATE (the permission is still in force)'),
    },
  ];
  for (const r of rows) {
    const isRead = r.method === 'get';
    registry.registerPath({
      method: r.method,
      path: `${base}${r.path}`,
      operationId: r.operationId,
      summary: r.summary,
      tags,
      security: staff,
      request: {
        ...(r.params ? { params: r.params } : {}),
        ...(isRead ? {} : { headers: actionReason }),
        ...(r.body ? { body: json(r.body) } : {}),
      },
      responses: {
        [r.status]: ok(r.summary, r.out),
        ...(r.errors ?? {}),
        ...(isRead ? read : write),
      },
    });
  }
}
