import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import {
  AdminDesignAsset,
  AdminDesignAssetList,
  AdminDesignAssetsQuery,
  CreateDesignAsset,
  CreateDesignAssetFile,
  CreateSupplierVariantAsset,
  DesignAssetLink,
  DesignAssetList,
  DesignAssetsQuery,
  PlanGlbQuery,
  SupplierProductAssets,
  SupplierVariantAsset,
  SupplierVariantAssetUpload,
  UpdateDesignAsset,
  VariantAssetSlot,
  VariantModelList,
  VariantModelsQuery,
} from '../design-assets';
import { CreateFileResult } from '../files';
import { z } from '../zod';

interface Helpers {
  error: (description: string) => ResponseConfig;
  requestIdHeader: Record<string, { schema: { type: 'string' }; description: string }>;
}

/**
 * Scenario 2 W0.06 (AD-S2-07): design assets and the one rights view. Staff register and review
 * (`/admin/design-assets`, `X-Action-Reason` on every write); members list and open what
 * `asset_rights_v` allows (404 while `features.plan_catalogue` is off); supplier members upload a
 * variant's GLB under one of their permissions.
 */
export function registerDesignAssets(
  registry: OpenAPIRegistry,
  { error, requestIdHeader }: Helpers,
) {
  const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
  const ok = (description: string, schema: z.ZodType) => ({
    description,
    headers: requestIdHeader,
    ...json(schema),
  });
  const asset = registry.register('AdminDesignAsset', AdminDesignAsset);
  const assets = registry.register('AdminDesignAssetList', AdminDesignAssetList);
  const memberList = registry.register('DesignAssetList', DesignAssetList);
  const link = registry.register('DesignAssetLink', DesignAssetLink);
  const productAssets = registry.register('SupplierProductAssets', SupplierProductAssets);
  const slotAsset = registry.register('SupplierVariantAsset', SupplierVariantAsset);
  const slotUpload = registry.register('SupplierVariantAssetUpload', SupplierVariantAssetUpload);
  const id = z.object({ id: z.uuid() });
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
  const base = '/admin/design-assets';

  registry.registerPath({
    method: 'get',
    path: base,
    operationId: 'listAdminDesignAssets',
    summary: 'Design assets with their rights panel (staff)',
    tags,
    security: staff,
    request: { query: AdminDesignAssetsQuery },
    responses: { 200: ok('The assets', assets), ...read },
  });
  registry.registerPath({
    method: 'post',
    path: base,
    operationId: 'createDesignAsset',
    summary: 'Register an uploaded file as a design asset under a licence or permission',
    tags,
    security: staff,
    request: { headers: actionReason, body: json(CreateDesignAsset) },
    responses: {
      201: ok('The asset', asset),
      409: error('UPLOAD_MISSING or FILE_IN_USE'),
      ...write,
    },
  });
  registry.registerPath({
    method: 'post',
    path: `${base}/files`,
    operationId: 'createDesignAssetFile',
    summary: 'A presigned upload for a design asset file (GLB or picture)',
    tags,
    security: staff,
    request: { headers: actionReason, body: json(CreateDesignAssetFile) },
    responses: {
      201: ok('The presigned upload', CreateFileResult),
      413: error('FILE_TOO_LARGE'),
      ...write,
    },
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/{id}`,
    operationId: 'getAdminDesignAsset',
    summary: 'One design asset with its rights panel (staff)',
    tags,
    security: staff,
    request: { params: id },
    responses: { 200: ok('The asset', asset), 404: error('NOT_FOUND'), ...read },
  });
  registry.registerPath({
    method: 'patch',
    path: `${base}/{id}`,
    operationId: 'updateDesignAsset',
    summary: 'Review, publish, reject or retire a design asset, or attach a licence',
    tags,
    security: staff,
    request: { params: id, headers: actionReason, body: json(UpdateDesignAsset) },
    responses: {
      200: ok('The asset', asset),
      409: error('RIGHTS_REQUIRED (the right does not allow display or is not in force)'),
      422: error('ASSET_REJECTED (the model has not passed its check)'),
      ...write,
    },
  });

  const member = {
    400: error('VALIDATION_FAILED (an unknown kind)'),
    404: error('NOT_FOUND (the catalogue is off, or no such visible asset)'),
    429: error('RATE_LIMITED'),
  };
  registry.registerPath({
    method: 'get',
    path: '/design-assets',
    operationId: 'listDesignAssets',
    summary: 'Published design assets of a kind whose rights allow display (sign-in optional)',
    tags: ['Catalogue'],
    request: { query: DesignAssetsQuery },
    responses: { 200: ok('The assets', memberList), ...member },
  });
  registry.registerPath({
    method: 'get',
    path: '/design-assets/{id}/link',
    operationId: 'linkDesignAsset',
    summary: 'A five-minute signed link to a visible design asset; 404 once its right lapses',
    tags: ['Catalogue'],
    request: { params: id },
    responses: { 200: ok('The link', link), ...member },
  });

  // W2.09: real 3D models for the catalogue pieces in a plan, and the plan as a GLB file.
  const variantModels = registry.register('VariantModelList', VariantModelList);
  registry.registerPath({
    method: 'get',
    path: '/catalogue/variants/models',
    operationId: 'listVariantModels',
    summary:
      'Usable 3D models (published, validated, right in force) for up to 50 variants, with five-minute signed links',
    tags: ['Catalogue'],
    security: [{ session: [] }],
    request: { query: VariantModelsQuery },
    responses: {
      200: ok('The models, and the variants refused with the reason', variantModels),
      400: error('VALIDATION_FAILED (no ids, a bad id, or more than 50)'),
      401: error('UNAUTHENTICATED'),
      404: error('NOT_FOUND (the catalogue is off)'),
      429: error('RATE_LIMITED'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/plans/{id}/exports/glb',
    operationId: 'exportPlanGlb',
    summary:
      'The plan as a binary glTF: thick walls, floors, and real models where their right allows redistribution (boxes otherwise)',
    tags: ['Plans'],
    security: [{ session: [] }],
    request: { params: id, query: PlanGlbQuery },
    responses: {
      200: {
        description: 'The GLB file',
        headers: requestIdHeader,
        content: { 'model/gltf-binary': { schema: { type: 'string', format: 'binary' } } },
      },
      401: error('UNAUTHENTICATED'),
      403: error('FORBIDDEN (no access to the plan)'),
      404: error('NOT_FOUND (no such plan or version)'),
      413: error('PAYLOAD_TOO_LARGE (the embedded models exceed the export budget)'),
      429: error('RATE_LIMITED'),
    },
  });

  const supplierTags = ['Supplier'];
  const session = [{ session: [] }];
  const supplierCommon = {
    401: error('UNAUTHENTICATED'),
    403: error('SUPPLIER_NOT_MEMBER, or FORBIDDEN for a product of another supplier'),
    404: error('NOT_FOUND'),
    429: error('RATE_LIMITED'),
  };
  const productParams = z.object({ id: z.uuid() });
  const variantParams = z.object({ id: z.uuid(), v: z.uuid() });
  const slotParams = z.object({ id: z.uuid(), v: z.uuid(), slot: VariantAssetSlot });
  registry.registerPath({
    method: 'get',
    path: '/supplier/products/{id}/assets',
    operationId: 'supplierProductAssets',
    summary: "A product's variants with their 3D slot and the permissions to upload under",
    tags: supplierTags,
    security: session,
    request: { params: productParams },
    responses: { 200: ok('The variants', productAssets), ...supplierCommon },
  });
  registry.registerPath({
    method: 'post',
    path: '/supplier/products/{id}/variants/{v}/assets',
    operationId: 'createSupplierVariantAsset',
    summary:
      "Open a GLB upload for a variant's 3D slot under one of the organisation's permissions",
    tags: supplierTags,
    security: session,
    request: { params: variantParams, body: json(CreateSupplierVariantAsset) },
    responses: {
      201: ok('The upload', slotUpload),
      400: error('VALIDATION_FAILED'),
      409: error(
        'SLOT_TAKEN, or RIGHTS_REQUIRED for a permission not of this supplier or not in force',
      ),
      413: error('FILE_TOO_LARGE'),
      ...supplierCommon,
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/supplier/products/{id}/variants/{v}/assets/{slot}/complete',
    operationId: 'completeSupplierVariantAsset',
    summary: 'The file is sent: the worker checks the model',
    tags: supplierTags,
    security: session,
    request: { params: slotParams },
    responses: {
      200: ok('The upload', slotAsset),
      409: error('UPLOAD_MISSING'),
      ...supplierCommon,
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/supplier/products/{id}/variants/{v}/assets/{slot}',
    operationId: 'supplierVariantAsset',
    summary: 'Where the upload is; 422 once the worker refused the model',
    tags: supplierTags,
    security: session,
    request: { params: slotParams },
    responses: {
      200: ok('The upload', slotAsset),
      422: error('ASSET_REJECTED (details.reasons: each with the measured value and the cap)'),
      ...supplierCommon,
    },
  });
}
