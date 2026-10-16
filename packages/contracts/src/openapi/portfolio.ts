import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import {
  AddPortfolioImage,
  CannotPublishReason,
  CreatePortfolioProject,
  DeleteImageQuery,
  ImageCrop,
  PortfolioImage,
  PortfolioImageOrder,
  PortfolioProjectDetail,
  PortfolioProjectList,
  PortfolioProjectOwn,
  ProjectPublicReason,
  UpdatePortfolioImage,
  UpdatePortfolioImageResult,
  UpdatePortfolioProject,
} from '../portfolio';
import { z } from '../zod';

interface Helpers {
  error: (description: string) => ResponseConfig;
  requestIdHeader: Record<string, { schema: { type: 'string' }; description: string }>;
}

const BASE = '/professionals/me/portfolio-projects';

/**
 * The nine owner portfolio operations (08 §2.8, D-P6-14). Session bearer token, active role
 * professional. Another owner's project, a deleted project and a malformed id all answer 404
 * with the same body (10 §3).
 */
export function registerPortfolio(registry: OpenAPIRegistry, { error, requestIdHeader }: Helpers) {
  registry.registerComponent('securitySchemes', 'session', {
    type: 'http',
    scheme: 'bearer',
    description: 'Member session token from POST /auth/otp/verify (MVP-D-114)',
  });

  registry.register('ImageCrop', ImageCrop);
  registry.register('CannotPublishReason', CannotPublishReason);
  registry.register('ProjectPublicReason', ProjectPublicReason);
  const image = registry.register('PortfolioImage', PortfolioImage);
  registry.register('PortfolioProjectOwn', PortfolioProjectOwn);
  const list = registry.register('PortfolioProjectList', PortfolioProjectList);
  const detail = registry.register('PortfolioProjectDetail', PortfolioProjectDetail);
  const imageResult = registry.register('UpdatePortfolioImageResult', UpdatePortfolioImageResult);

  const security = [{ session: [] }];
  const tags = ['Portfolio'];
  const projectParams = z.object({ id: z.uuid() });
  const imageParams = z.object({ id: z.uuid(), imageId: z.uuid() });
  const idempotency = z.object({ 'idempotency-key': z.uuid() });
  const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
  const ok = (description: string, schema: z.ZodType, headers = {}) => ({
    description,
    headers: { ...requestIdHeader, ...headers },
    ...json(schema),
  });
  const noContent = { description: 'Done', headers: requestIdHeader };
  const replayed = {
    'Idempotent-Replayed': {
      schema: { type: 'string' as const },
      description: 'true when this answer replays an earlier request with the same key',
    },
  };
  const common = {
    401: error('Not signed in, or the session expired'),
    403: error('ROLE_REQUIRED, ACCOUNT_SUSPENDED or DELETION_PENDING'),
    404: error('Not found: another owner, a deleted project, a malformed id or no profile'),
    429: error('Rate limited (L-29)'),
  };
  const writeErrors = {
    ...common,
    400: error('VALIDATION_FAILED'),
    403: error('ROLE_REQUIRED, ACCOUNT_SUSPENDED, DELETION_PENDING or PUBLISHING_SUSPENDED'),
  };

  registry.registerPath({
    method: 'get',
    path: BASE,
    operationId: 'listPortfolioProjects',
    summary: "The owner's projects, newest first (sort_order DESC, id DESC)",
    tags,
    security,
    responses: { 200: ok('OK', list), ...common },
  });

  registry.registerPath({
    method: 'post',
    path: BASE,
    operationId: 'createPortfolioProject',
    summary: 'Create a draft project (P-05, P-13)',
    tags,
    security,
    request: { headers: idempotency, body: json(CreatePortfolioProject) },
    responses: {
      201: ok('Created', detail, replayed),
      ...writeErrors,
      400: error('VALIDATION_FAILED or IDEMPOTENCY_KEY_REQUIRED'),
      422: error(
        'IDEMPOTENCY_KEY_REUSED, CATEGORY_NOT_HELD, CATEGORY_INACTIVE, SERVICE_NOT_IN_CATEGORY or VALIDATION_FAILED',
      ),
    },
  });

  registry.registerPath({
    method: 'get',
    path: `${BASE}/{id}`,
    operationId: 'getPortfolioProject',
    summary: 'One project with its images and owner links (P-14)',
    tags,
    security,
    request: { params: projectParams },
    responses: { 200: ok('OK', detail), ...common },
  });

  registry.registerPath({
    method: 'patch',
    path: `${BASE}/{id}`,
    operationId: 'updatePortfolioProject',
    summary: 'Change fields, cover, rights or status (publish, hide, show, draft)',
    tags,
    security,
    request: { params: projectParams, body: json(UpdatePortfolioProject) },
    responses: {
      200: ok('OK', detail),
      ...writeErrors,
      409: error('PROJECT_HELD or INVALID_STATE'),
      422: error(
        'CANNOT_PUBLISH (details.reasons lists every unmet rule), CATEGORY_NOT_HELD, CATEGORY_INACTIVE, SERVICE_NOT_IN_CATEGORY or VALIDATION_FAILED',
      ),
    },
  });

  registry.registerPath({
    method: 'delete',
    path: `${BASE}/{id}`,
    operationId: 'deletePortfolioProject',
    summary: 'Soft delete; purged after 30 days (J-16)',
    tags,
    security,
    request: { params: projectParams },
    responses: { 204: noContent, ...writeErrors },
  });

  registry.registerPath({
    method: 'post',
    path: `${BASE}/{id}/images`,
    operationId: 'addPortfolioImage',
    summary: 'Attach an uploaded portfolio file (a file still being checked is accepted)',
    tags,
    security,
    request: { params: projectParams, headers: idempotency, body: json(AddPortfolioImage) },
    responses: {
      201: ok('Created', image, replayed),
      ...writeErrors,
      400: error('VALIDATION_FAILED or IDEMPOTENCY_KEY_REQUIRED'),
      409: error('LIMIT_REACHED or INVALID_STATE (already_attached, attached_elsewhere)'),
      422: error('FILE_NOT_READY, PAIR_INVALID or IDEMPOTENCY_KEY_REUSED'),
    },
  });

  registry.registerPath({
    method: 'delete',
    path: `${BASE}/{id}/images/{imageId}`,
    operationId: 'deletePortfolioImage',
    summary: 'Remove a photo; then_status decides when the last visible photo goes',
    tags,
    security,
    request: { params: imageParams, query: DeleteImageQuery },
    responses: {
      204: noContent,
      ...writeErrors,
      409: error('PROJECT_HELD'),
      422: error(
        'CANNOT_PUBLISH [IMAGES_NOT_READY]: the last visible photo of a published project',
      ),
    },
  });

  registry.registerPath({
    method: 'patch',
    path: `${BASE}/{id}/images/order`,
    operationId: 'orderPortfolioImages',
    summary: 'Set the photo order (every photo exactly once)',
    tags,
    security,
    request: { params: projectParams, body: json(PortfolioImageOrder) },
    responses: { 204: noContent, ...writeErrors, 409: error('ORDER_MISMATCH') },
  });

  registry.registerPath({
    method: 'patch',
    path: `${BASE}/{id}/images/{imageId}`,
    operationId: 'updatePortfolioImage',
    summary: 'Change caption or crop (pairing is off)',
    tags,
    security,
    request: { params: imageParams, body: json(UpdatePortfolioImage) },
    responses: {
      200: ok('OK', imageResult),
      ...writeErrors,
      422: error('PAIR_INVALID (pairing_not_available)'),
    },
  });
}
