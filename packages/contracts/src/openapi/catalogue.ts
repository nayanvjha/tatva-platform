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
}
