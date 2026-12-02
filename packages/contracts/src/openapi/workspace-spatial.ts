import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import {
  ApproximateSceneCheck,
  FromThisDesign,
  FromThisDesignQuery,
  WorkspaceSceneSizes,
} from '../workspace-spatial';
import { WorkspaceDesignStatuses } from '../design-status';
import { CreateDesignSpecExport, DesignSpec, DesignSpecExport } from '../design-spec';
import {
  CreateFurnitureSpec,
  FurnitureSpecList,
  FurnitureSpecView,
  UpdateFurnitureSpec,
} from '../furniture-spec';
import {
  EngineeringCheckLatest,
  EngineeringCheckRun,
  ValidateProjectRequest,
} from '../engineering-checks';
import { SpatialPlanRequest, SpatialPlanResult } from '../spatial-plan';
import { CreateRevisionReason, DesignRevisionView } from '../dataset-signals';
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
  const designSpec = registry.register('DesignSpec', DesignSpec);
  const specExport = registry.register('DesignSpecExport', DesignSpecExport);
  const specOff = error('NOT_FOUND (not yours, or the workspace or the design spec is off)');

  registry.registerPath({
    method: 'get',
    path: '/workspace/projects/{id}/spec',
    operationId: 'getWorkspaceDesignSpec',
    summary:
      'The dimensioned design specification: pieces with size and size source, materials by surface, switch boards, open items and the design status (AI3-08)',
    tags: ['Workspace'],
    security: member,
    request: { params: z.object({ id: z.uuid() }) },
    responses: {
      200: ok('The design specification', designSpec),
      400: error('VALIDATION_FAILED (the route takes no query)'),
      ...common,
      404: specOff,
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/workspace/projects/{id}/spec/exports',
    operationId: 'createWorkspaceDesignSpecExport',
    summary: 'Make the design specification as a PDF through the J-41 export job (AI3-08)',
    tags: ['Workspace'],
    security: member,
    request: {
      params: z.object({ id: z.uuid() }),
      body: { content: { 'application/json': { schema: CreateDesignSpecExport } } },
    },
    responses: {
      201: ok('A new spec PDF export, queued', specExport),
      200: ok('The spec PDF export already being made', specExport),
      400: error('VALIDATION_FAILED (the body takes no keys)'),
      ...common,
      404: specOff,
      409: error('INVALID_STATE (the project has no version yet)'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/workspace/projects/{id}/spec/exports/{exportId}',
    operationId: 'getWorkspaceDesignSpecExport',
    summary: 'One spec PDF export, with a short-lived signed link once ready (AI3-08)',
    tags: ['Workspace'],
    security: member,
    request: { params: z.object({ id: z.uuid(), exportId: z.uuid() }) },
    responses: { 200: ok('The export', specExport), ...common, 404: specOff },
  });

  // AI3-09: furniture specs (new routes; no existing payload changes).
  const furnitureSpec = registry.register('FurnitureSpecView', FurnitureSpecView);
  const furnitureList = registry.register('FurnitureSpecList', FurnitureSpecList);
  const furnitureOff = error(
    'NOT_FOUND (not yours, or the workspace or furniture specs are off, or the spec was removed)',
  );
  const specParams = z.object({ id: z.uuid(), specId: z.uuid() });
  registry.registerPath({
    method: 'get',
    path: '/workspace/projects/{id}/furniture-specs',
    operationId: 'listWorkspaceFurnitureSpecs',
    summary: 'The furniture specs of a workspace project, newest first (AI3-09)',
    tags: ['Workspace'],
    security: member,
    request: { params: z.object({ id: z.uuid() }) },
    responses: {
      200: ok('The specs', furnitureList),
      400: error('VALIDATION_FAILED (the route takes no query)'),
      ...common,
      404: furnitureOff,
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/workspace/projects/{id}/furniture-specs',
    operationId: 'createWorkspaceFurnitureSpec',
    summary:
      'Design a piece of furniture: one Tatva AI call proposes values; code keeps the member values, keeps proposals only inside a Tatva range rule and lists what is missing (AI3-09)',
    tags: ['Workspace'],
    security: member,
    request: {
      params: z.object({ id: z.uuid() }),
      body: { content: { 'application/json': { schema: CreateFurnitureSpec } } },
    },
    responses: {
      201: ok('The spec', furnitureSpec),
      400: error('VALIDATION_FAILED'),
      ...common,
      404: furnitureOff,
      409: error('LIMIT_REACHED (too many specs in this project)'),
      422: error('AI_POLICY_BLOCKED'),
      503: error('AI_DISABLED (switch off, not set up, or the provider is unavailable)'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/workspace/projects/{id}/furniture-specs/{specId}',
    operationId: 'getWorkspaceFurnitureSpec',
    summary: 'One furniture spec with its missing list and status (AI3-09)',
    tags: ['Workspace'],
    security: member,
    request: { params: specParams },
    responses: { 200: ok('The spec', furnitureSpec), ...common, 404: furnitureOff },
  });
  registry.registerPath({
    method: 'patch',
    path: '/workspace/projects/{id}/furniture-specs/{specId}',
    operationId: 'updateWorkspaceFurnitureSpec',
    summary: 'Set or clear the member values of a furniture spec (no Tatva AI call; AI3-09)',
    tags: ['Workspace'],
    security: member,
    request: {
      params: specParams,
      body: { content: { 'application/json': { schema: UpdateFurnitureSpec } } },
    },
    responses: {
      200: ok('The spec', furnitureSpec),
      400: error('VALIDATION_FAILED'),
      ...common,
      404: furnitureOff,
      409: error('INVALID_STATE (a newer version exists)'),
    },
  });
  registry.registerPath({
    method: 'delete',
    path: '/workspace/projects/{id}/furniture-specs/{specId}',
    operationId: 'deleteWorkspaceFurnitureSpec',
    summary: 'Remove a furniture spec (AI3-09)',
    tags: ['Workspace'],
    security: member,
    request: { params: specParams },
    responses: { 204: { description: 'Removed' }, ...common, 404: furnitureOff },
  });

  // AI3-10: engineering checks (new routes; no existing payload changes).
  const checkRun = registry.register('EngineeringCheckRun', EngineeringCheckRun);
  const checkLatest = registry.register('EngineeringCheckLatest', EngineeringCheckLatest);
  const checksOff = error(
    'NOT_FOUND (not yours, or the design spec or engineering checks are off)',
  );
  registry.registerPath({
    method: 'get',
    path: '/workspace/projects/{id}/validation',
    operationId: 'getWorkspaceValidation',
    summary: 'The newest engineering check run of a workspace project, or null (AI3-10)',
    tags: ['Workspace'],
    security: member,
    request: { params: z.object({ id: z.uuid() }) },
    responses: {
      200: ok('The newest run', checkLatest),
      400: error('VALIDATION_FAILED (the route takes no query)'),
      ...common,
      404: checksOff,
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/workspace/projects/{id}/validate',
    operationId: 'validateWorkspaceProject',
    summary:
      'Run the Tatva rule checks and indicators in code and write one validation record per check. Indicators, never a test or a certificate (AI3-10)',
    tags: ['Workspace'],
    security: member,
    request: {
      params: z.object({ id: z.uuid() }),
      body: { content: { 'application/json': { schema: ValidateProjectRequest } } },
    },
    responses: {
      201: ok('The run with its records', checkRun),
      400: error('VALIDATION_FAILED'),
      ...common,
      404: checksOff,
    },
  });

  const spatialPlan = registry.register('SpatialPlanResult', SpatialPlanResult);
  registry.registerPath({
    method: 'post',
    path: '/workspace/spatial-plans',
    operationId: 'createSpatialPlan',
    summary:
      'Plan a room from typed sizes: the room designer room, the brief furniture from templates, up to three clearance lines, the layout in words, the engine explanation and an optional concept picture whose words carry the layout (Idempotency-Key required with a concept). Every size is an estimate (AI3-11)',
    tags: ['Workspace'],
    security: member,
    request: {
      headers: z.object({ 'idempotency-key': z.uuid().optional() }),
      body: { content: { 'application/json': { schema: SpatialPlanRequest } } },
    },
    responses: {
      201: ok('The plan', spatialPlan),
      400: error('VALIDATION_FAILED or IDEMPOTENCY_KEY_REQUIRED'),
      ...common,
      404: error('NOT_FOUND (the spatial plan is off, or the workspace project is not yours)'),
      409: error('DESIGN_LIMIT_REACHED'),
      422: error(
        'WORKSPACE_SCENE_INVALID (sizes missing or out of range, openings that do not fit)',
      ),
    },
  });

  // AI3-12: one tapped revision reason after a professional saves a new version (new routes).
  const revision = registry.register('DesignRevisionView', DesignRevisionView);
  const reasonBody = {
    content: { 'application/json': { schema: CreateRevisionReason } },
  };
  const reasonResponses = (what: string) => ({
    201: ok('The reason, kept', revision),
    200: ok('The reason already kept for this version (the first tap stands)', revision),
    400: error('VALIDATION_FAILED (one reason_code, nothing else)'),
    401: error('Signed out'),
    403: error('FORBIDDEN (not acting as a professional)'),
    404: error(`NOT_FOUND (dataset signals off, or ${what})`),
    429: error('RATE_LIMITED'),
  });
  registry.registerPath({
    method: 'post',
    path: '/design/projects/{id}/versions/{version}/revision-reason',
    operationId: 'createDesignRevisionReason',
    summary:
      'Why a professional changed a room designer design: one reason code for a saved version 2 or later. The tap is the consent for that answer; no free text is kept (AI3-12)',
    tags: ['Rooms'],
    security: member,
    request: {
      params: z.object({ id: z.uuid(), version: z.number().int().min(2) }),
      body: reasonBody,
    },
    responses: reasonResponses('not your design, or no such version 2 or later'),
  });
  registry.registerPath({
    method: 'post',
    path: '/canvas/documents/{id}/versions/{n}/revision-reason',
    operationId: 'createCanvasRevisionReason',
    summary:
      'Why a professional saved a new canvas version: one reason code, only for a version they saved themselves (number 2 or later). No free text is kept (AI3-12)',
    tags: ['Canvas'],
    security: member,
    request: {
      params: z.object({ id: z.uuid(), n: z.number().int().min(2) }),
      body: reasonBody,
    },
    responses: reasonResponses('no such version 2 or later saved by you'),
  });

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
