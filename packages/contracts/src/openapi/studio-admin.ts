import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import {
  AdminStudioCandidateList,
  AdminStudioCandidatesQuery,
  AdminStudioCategory,
  AdminStudioCategoryList,
  AdminStudioDesign,
  AdminStudioDesignList,
  AdminStudioDesignsQuery,
  CreateStudioCategory,
  CreateStudioDesign,
  UpdateStudioCategory,
  UpdateStudioDesign,
} from '../studio';
import { z } from '../zod';

interface Helpers {
  error: (description: string) => ResponseConfig;
  requestIdHeader: Record<string, { schema: { type: 'string' }; description: string }>;
}

/**
 * Studio curation in the admin realm (TC-2, TC2.4; D-TC-14). Staff session only. Every staff role
 * reads; Operations write designs and draft categories; a Super admin publishes and retires
 * categories and renames a live one. Writes need `X-Action-Reason` (R, C1 or C2) and write one
 * audit row. Open while `features.studio` is off (D-TC-23).
 */
export function registerStudioAdmin(
  registry: OpenAPIRegistry,
  { error, requestIdHeader }: Helpers,
) {
  const designs = registry.register('AdminStudioDesignList', AdminStudioDesignList);
  const design = registry.register('AdminStudioDesign', AdminStudioDesign);
  const candidates = registry.register('AdminStudioCandidateList', AdminStudioCandidateList);
  const categories = registry.register('AdminStudioCategoryList', AdminStudioCategoryList);
  const category = registry.register('AdminStudioCategory', AdminStudioCategory);

  const tags = ['Admin Studio'];
  const staff = [{ staffSession: [] }];
  const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
  const ok = (description: string, schema: z.ZodType) => ({
    description,
    headers: requestIdHeader,
    ...json(schema),
  });
  const actionReason = z.object({ 'x-action-reason': z.string().min(1) });
  const params = z.object({ id: z.uuid() });
  const read = {
    400: error('VALIDATION_FAILED'),
    401: error('No staff session, or it ended'),
    429: error('Rate limited'),
  };
  const write = {
    ...read,
    400: error('VALIDATION_FAILED (also a missing or short X-Action-Reason)'),
    403: error('STAFF_ROLE_REQUIRED or CSRF_REJECTED'),
  };

  registry.registerPath({
    method: 'get',
    path: '/admin/studio/designs',
    operationId: 'listAdminStudioDesigns',
    summary: 'Designs by status and category, newest change first, with counts per status',
    tags,
    security: staff,
    request: { query: AdminStudioDesignsQuery },
    responses: { 200: ok('A page of 50', designs), ...read },
  });

  registry.registerPath({
    method: 'get',
    path: '/admin/studio/candidates',
    operationId: 'listAdminStudioCandidates',
    summary: 'Photos in Ideas with no design yet',
    tags,
    security: staff,
    request: { query: AdminStudioCandidatesQuery },
    responses: { 200: ok('A page of 50', candidates), ...read },
  });

  registry.registerPath({
    method: 'post',
    path: '/admin/studio/designs',
    operationId: 'createAdminStudioDesign',
    summary: 'A draft design over one photo in Ideas (Operations, reason R)',
    tags,
    security: staff,
    request: { headers: actionReason, body: json(CreateStudioDesign) },
    responses: {
      201: ok('The draft', design),
      ...write,
      404: error('STUDIO_CATEGORY_NOT_FOUND'),
      409: error('STUDIO_DESIGN_EXISTS or STUDIO_CATEGORY_NOT_ACTIVE (retired)'),
      422: error('STUDIO_IDEA_NOT_ELIGIBLE'),
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/admin/studio/designs/{id}',
    operationId: 'updateAdminStudioDesign',
    summary: 'Edit the title, summary or category (Operations, reason R)',
    tags,
    security: staff,
    request: { params, headers: actionReason, body: json(UpdateStudioDesign) },
    responses: {
      200: ok('The design', design),
      ...write,
      404: error('STUDIO_DESIGN_NOT_FOUND or STUDIO_CATEGORY_NOT_FOUND'),
      409: error('STUDIO_CATEGORY_NOT_ACTIVE'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/admin/studio/designs/{id}/publish',
    operationId: 'publishAdminStudioDesign',
    summary: 'Publish a draft or hidden design (Operations, reason C1); the first date is kept',
    tags,
    security: staff,
    request: { params, headers: actionReason },
    responses: {
      200: ok('The design', design),
      ...write,
      404: error('STUDIO_DESIGN_NOT_FOUND'),
      409: error('INVALID_STATE (already published) or STUDIO_CATEGORY_NOT_ACTIVE'),
      422: error('STUDIO_IDEA_NOT_ELIGIBLE'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/admin/studio/designs/{id}/hide',
    operationId: 'hideAdminStudioDesign',
    summary: 'Hide a published design from every member route (Operations, reason C2)',
    tags,
    security: staff,
    request: { params, headers: actionReason },
    responses: {
      200: ok('The design', design),
      ...write,
      404: error('STUDIO_DESIGN_NOT_FOUND'),
      409: error('INVALID_STATE (not published)'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/admin/studio/categories',
    operationId: 'listAdminStudioCategories',
    summary: 'Every Studio category with its design counts',
    tags,
    security: staff,
    responses: { 200: ok('OK', categories), ...read },
  });

  registry.registerPath({
    method: 'post',
    path: '/admin/studio/categories',
    operationId: 'createAdminStudioCategory',
    summary: 'A draft category (Operations, reason R)',
    tags,
    security: staff,
    request: { headers: actionReason, body: json(CreateStudioCategory) },
    responses: {
      201: ok('The draft', category),
      ...write,
      409: error('STUDIO_CATEGORY_EXISTS'),
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/admin/studio/categories/{id}',
    operationId: 'updateAdminStudioCategory',
    summary: 'Edit a category (Operations, reason R); renaming a live one needs a Super admin',
    tags,
    security: staff,
    request: { params, headers: actionReason, body: json(UpdateStudioCategory) },
    responses: {
      200: ok('The category', category),
      ...write,
      404: error('STUDIO_CATEGORY_NOT_FOUND'),
      409: error('INVALID_STATE (retired)'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/admin/studio/categories/{id}/publish',
    operationId: 'publishAdminStudioCategory',
    summary: 'Publish a draft category (Super admin, reason C1)',
    tags,
    security: staff,
    request: { params, headers: actionReason },
    responses: {
      200: ok('The category', category),
      ...write,
      404: error('STUDIO_CATEGORY_NOT_FOUND'),
      409: error('INVALID_STATE (not a draft)'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/admin/studio/categories/{id}/retire',
    operationId: 'retireAdminStudioCategory',
    summary: 'Retire an active category (Super admin, reason C2)',
    tags,
    security: staff,
    request: { params, headers: actionReason },
    responses: {
      200: ok('The category', category),
      ...write,
      404: error('STUDIO_CATEGORY_NOT_FOUND'),
      409: error('INVALID_STATE (not active) or STUDIO_CATEGORY_IN_USE (published designs)'),
    },
  });
}
