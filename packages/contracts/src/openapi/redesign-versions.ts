import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import {
  DuplicateRedesignVersion,
  RedesignVersion,
  RedesignVersionList,
  RestoreRedesignVersion,
  UpdateRedesignVersion,
} from '../redesign-versions';
import { CreateRedesignExport, RedesignExport } from '../redesign-export';
import { z } from '../zod';

interface Helpers {
  error: (description: string) => ResponseConfig;
  requestIdHeader: Record<string, { schema: { type: 'string' }; description: string }>;
}

/**
 * EC-011 versions of a room redesign (home design ecosystem Prompt 011, spec EC-R-10). Homeowners
 * only, behind `ai_redesign` (404 while off). Versions are never overwritten (D-EC-1101).
 */
export function registerRedesignVersions(
  registry: OpenAPIRegistry,
  { error, requestIdHeader }: Helpers,
) {
  const version = registry.register('RedesignVersion', RedesignVersion);
  const list = registry.register('RedesignVersionList', RedesignVersionList);
  const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
  const ok = (description: string, schema: z.ZodType) => ({
    description,
    headers: requestIdHeader,
    ...json(schema),
  });
  const member: Record<string, string[]>[] = [{ session: [] }];
  const versionId = z.object({ versionId: z.uuid() });
  const common = {
    401: error('Signed out'),
    403: error('FORBIDDEN (not a homeowner)'),
    404: error('NOT_FOUND (not yours, or redesign is off)'),
    429: error('RATE_LIMITED'),
  };

  registry.registerPath({
    method: 'get',
    path: '/rooms/projects/{projectId}/versions',
    operationId: 'listRedesignVersions',
    summary: "A design project's redesign versions, oldest first (EC-011)",
    tags: ['Rooms'],
    security: member,
    request: { params: z.object({ projectId: z.uuid() }) },
    responses: { 200: ok('The timeline and the current version', list), ...common },
  });
  registry.registerPath({
    method: 'post',
    path: '/rooms/versions/{versionId}/restore',
    operationId: 'restoreRedesignVersion',
    summary: 'Make a version the current one; every version is kept (EC-011)',
    tags: ['Rooms'],
    security: member,
    request: { params: versionId, body: json(RestoreRedesignVersion) },
    responses: {
      200: ok('The timeline with the new current version', list),
      409: error('DESIGN_VERSION_CONFLICT (the current version changed on another device)'),
      400: error('VALIDATION_FAILED'),
      ...common,
    },
  });
  registry.registerPath({
    method: 'patch',
    path: '/rooms/versions/{versionId}',
    operationId: 'updateRedesignVersion',
    summary: "Set or clear a version's note (EC-011)",
    tags: ['Rooms'],
    security: member,
    request: { params: versionId, body: json(UpdateRedesignVersion) },
    responses: {
      200: ok('The version', version),
      400: error('VALIDATION_FAILED'),
      ...common,
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/rooms/versions/{versionId}/duplicate',
    operationId: 'duplicateRedesignVersion',
    summary: 'Start a new design project from a version (EC-011)',
    tags: ['Rooms'],
    security: member,
    request: { params: versionId, body: json(DuplicateRedesignVersion) },
    responses: {
      201: ok("The new project's timeline", list),
      400: error('VALIDATION_FAILED'),
      ...common,
    },
  });
  // EC-011a (spec EC-R-11, D-EC-11A01): a version as a PNG with the "Made with AI" mark (J-41).
  const exp = registry.register('RedesignExport', RedesignExport);
  registry.registerPath({
    method: 'post',
    path: '/rooms/versions/{versionId}/exports',
    operationId: 'createRedesignExport',
    summary: 'Ask for a PNG of a version with the "Made with Tatva AI" mark (EC-011a)',
    tags: ['Rooms'],
    security: member,
    request: { params: versionId, body: json(CreateRedesignExport) },
    responses: {
      201: ok('The new export, queued', exp),
      200: ok('The export of this kind already being made', exp),
      409: error('REDESIGN_EXPORT_NOT_AI (the version is not made with Tatva AI)'),
      400: error('VALIDATION_FAILED'),
      ...common,
    },
  });
  const exportId = z.object({ exportId: z.uuid() });
  registry.registerPath({
    method: 'get',
    path: '/rooms/exports/{exportId}',
    operationId: 'getRedesignExport',
    summary: 'An export, with a short-lived link once ready (EC-011a)',
    tags: ['Rooms'],
    security: member,
    request: { params: exportId },
    responses: { 200: ok('The export', exp), ...common },
  });
  registry.registerPath({
    method: 'delete',
    path: '/rooms/exports/{exportId}',
    operationId: 'deleteRedesignExport',
    summary: 'Stop an export, or delete its file now (EC-011a)',
    tags: ['Rooms'],
    security: member,
    request: { params: exportId },
    responses: { 204: { description: 'Stopped or deleted', headers: requestIdHeader }, ...common },
  });
}
