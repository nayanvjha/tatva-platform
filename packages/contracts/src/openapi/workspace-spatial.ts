import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import {
  ApproximateSceneCheck,
  FromThisDesign,
  FromThisDesignQuery,
  WorkspaceSceneSizes,
} from '../workspace-spatial';
import { WorkspaceDesignStatuses } from '../design-status';
import { z } from '../zod';

interface Helpers {
  error: (description: string) => ResponseConfig;
  requestIdHeader: Record<string, { schema: { type: 'string' }; description: string }>;
}

/** T2-7: "Plan this room in 3D" from an AI concept (new read routes; no existing payload changes). */
export function registerWorkspaceSpatial(
  registry: OpenAPIRegistry,
  { error, requestIdHeader }: Helpers,
) {
  const ok = (description: string, schema: z.ZodType) => ({
    description,
    headers: requestIdHeader,
    content: { 'application/json': { schema } },
  });
  const member: Record<string, string[]>[] = [{ session: [] }];
  const common = {
    401: error('Signed out'),
    403: error('FORBIDDEN (not a homeowner)'),
    404: error('NOT_FOUND (not yours, or the workspace or its approximate room is off)'),
    429: error('RATE_LIMITED'),
  };
  const sizes = registry.register('WorkspaceSceneSizes', WorkspaceSceneSizes);
  const check = registry.register('ApproximateSceneCheck', ApproximateSceneCheck);
  const fromDesign = registry.register('FromThisDesign', FromThisDesign);
  const statuses = registry.register('WorkspaceDesignStatuses', WorkspaceDesignStatuses);

  registry.registerPath({
    method: 'get',
    path: '/workspace/projects/{id}/design-status',
    operationId: 'getWorkspaceDesignStatuses',
    summary:
      'The honest status of every made concept and every room made from this project (AI3-02)',
    tags: ['Workspace'],
    security: member,
    request: { params: z.object({ id: z.uuid() }) },
    responses: {
      200: ok('One status per concept and per room', statuses),
      ...common,
      404: error('NOT_FOUND (not yours, or the workspace is off)'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/workspace/projects/{id}/scene-sizes',
    operationId: 'getWorkspaceSceneSizes',
    summary: 'The sizes typed for the newest approximate room of this project, to prefill (T2-7a)',
    tags: ['Workspace'],
    security: member,
    request: { params: z.object({ id: z.uuid() }) },
    responses: { 200: ok('The typed sizes, or null before any room', sizes), ...common },
  });
  registry.registerPath({
    method: 'get',
    path: '/workspace/projects/{id}/scenes/{designId}/check',
    operationId: 'getApproximateSceneCheck',
    summary:
      "The concept's pieces in an approximate room and up to three clearance lines, estimates while sizes are approximate (T2-7b, T2-7c)",
    tags: ['Workspace'],
    security: member,
    request: { params: z.object({ id: z.uuid(), designId: z.uuid() }) },
    responses: { 200: ok('Pieces and clearance lines', check), ...common },
  });
  registry.registerPath({
    method: 'get',
    path: '/workspace/from-design',
    operationId: 'getFromThisDesign',
    summary:
      'The 3D rooms and moodboards made from the same Tatva AI concept as a board or a room (T2-7d)',
    tags: ['Workspace'],
    security: member,
    request: { query: FromThisDesignQuery },
    responses: {
      200: ok('From this design', fromDesign),
      400: error('VALIDATION_FAILED: give board_id or design_project_id'),
      ...common,
    },
  });
}
