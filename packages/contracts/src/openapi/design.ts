import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import {
  AdaptRequest,
  AdaptResult,
  CreateDesignProject,
  DesignExport,
  DesignExportFormat,
  DesignLibrary,
  DesignProject,
  DesignProjectList,
  DesignStatus,
  DesignVersionList,
  SaveDesignScene,
  ShareDesignRequest,
  ShareDesignResult,
  SharedDesign,
} from '../design';
import { DesignRulesResponse } from '../ai-rules';
import { PlanLinkForDesign } from '../plan-room-links';
import {
  AssistantLayoutsRequest,
  AssistantLayoutsResult,
  AssistantSession,
  AssistantTurnRequest,
  AssistantTurnResult,
} from '../assistant';
import { z } from '../zod';

interface Helpers {
  error: (description: string) => ResponseConfig;
  requestIdHeader: Record<string, { schema: { type: 'string' }; description: string }>;
}

/**
 * AI design slice (26-AI-DESIGN-PLATFORM doc 03 §5). Projects need a member session; another
 * member's project is 404, never 403. Every route but status answers 404 while
 * `features.design_studio` is off. Validation is computed by the server on every save.
 */
export function registerDesign(registry: OpenAPIRegistry, { error, requestIdHeader }: Helpers) {
  const status = registry.register('DesignStatus', DesignStatus);
  const library = registry.register('DesignLibrary', DesignLibrary);
  const project = registry.register('DesignProject', DesignProject);
  const list = registry.register('DesignProjectList', DesignProjectList);
  const versions = registry.register('DesignVersionList', DesignVersionList);
  const adapt = registry.register('AdaptResult', AdaptResult);
  const shareResult = registry.register('ShareDesignResult', ShareDesignResult);
  const shared = registry.register('SharedDesign', SharedDesign);

  const tags = ['Design'];
  const session = [{ session: [] }];
  const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
  const ok = (description: string, schema: z.ZodType) => ({
    description,
    headers: requestIdHeader,
    ...json(schema),
  });
  const params = z.object({ id: z.uuid() });
  const common = {
    401: error('Signed out'),
    404: error("Design off, or not the caller's project (DESIGN_PROJECT_NOT_FOUND)"),
    429: error('RATE_LIMITED'),
  };

  registry.registerPath({
    method: 'get',
    path: '/design/status',
    operationId: 'getDesignStatus',
    summary: 'Whether the design studio is switched on',
    tags,
    responses: { 200: ok('The switch', status) },
  });
  registry.registerPath({
    method: 'get',
    path: '/design/rules',
    operationId: 'getDesignRules',
    summary:
      'AI3-03: the active clearance rule values the validator uses, with a version (also the ETag). Clients keep the compiled defaults when this fails',
    tags,
    security: session,
    responses: {
      200: ok('The active rule set', DesignRulesResponse),
      304: { description: 'Not modified (If-None-Match matched the version)' },
      401: error('Signed out'),
      429: error('RATE_LIMITED'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/design/library',
    operationId: 'getDesignLibrary',
    summary: 'Furniture and material library (demo templates in this slice)',
    tags,
    security: session,
    responses: { 200: ok('The library', library), ...common },
  });
  registry.registerPath({
    method: 'get',
    path: '/design/projects',
    operationId: 'listDesignProjects',
    summary: "The caller's room projects, most recently updated first",
    tags,
    security: session,
    responses: { 200: ok('Projects', list), ...common },
  });
  registry.registerPath({
    method: 'post',
    path: '/design/projects',
    operationId: 'createDesignProject',
    summary: 'Create a room project, optionally from an idea (no dimensions needed yet)',
    tags,
    security: session,
    request: {
      headers: z.object({ 'idempotency-key': z.uuid() }),
      body: json(CreateDesignProject),
    },
    responses: {
      201: ok('Created at version 0', project),
      400: error('VALIDATION_FAILED or IDEMPOTENCY_KEY_REQUIRED'),
      422: error('DESIGN_LIMIT_REACHED'),
      ...common,
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/design/projects/{id}',
    operationId: 'getDesignProject',
    summary: 'A project with its current scene and the server validation report',
    tags,
    security: session,
    request: { params },
    responses: { 200: ok('The project', project), ...common },
  });
  registry.registerPath({
    method: 'put',
    path: '/design/projects/{id}/scene',
    operationId: 'saveDesignScene',
    summary: 'Save a new version of the scene; the server validates it',
    tags,
    security: session,
    request: { params, body: json(SaveDesignScene) },
    responses: {
      200: ok('Saved', project),
      400: error('VALIDATION_FAILED'),
      409: error('DESIGN_VERSION_CONFLICT'),
      422: error('DESIGN_LIMIT_REACHED'),
      ...common,
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/design/projects/{id}/versions',
    operationId: 'listDesignVersions',
    summary: 'Saved versions, newest first',
    tags,
    security: session,
    request: { params },
    responses: { 200: ok('Versions', versions), ...common },
  });
  registry.registerPath({
    method: 'get',
    path: '/design/projects/{id}/plan-link',
    operationId: 'getDesignPlanLink',
    summary:
      'The home plan this room was opened from, with differences since the last review (EC-012, DS-037)',
    tags,
    security: session,
    request: { params },
    responses: {
      200: ok(
        'The link; 404 NOT_FOUND when the room has no plan',
        registry.register('PlanLinkForDesign', PlanLinkForDesign),
      ),
      ...common,
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/design/projects/{id}/adapt',
    operationId: 'adaptDesign',
    summary: 'Rule-based layout candidates for the room, from an idea when given',
    tags,
    security: session,
    request: { params, body: json(AdaptRequest) },
    responses: {
      200: ok('Candidates (nothing is saved)', adapt),
      422: error('DESIGN_ROOM_REQUIRED'),
      ...common,
    },
  });
  registry.registerPath({
    method: 'put',
    path: '/design/projects/{id}/share',
    operationId: 'shareDesign',
    summary: 'Make or revoke a read-only link; the token is shown once',
    tags,
    security: session,
    request: { params, body: json(ShareDesignRequest) },
    responses: {
      200: ok('Share state', shareResult),
      422: error('DESIGN_ROOM_REQUIRED'),
      ...common,
    },
  });
  registry.registerPath({
    method: 'delete',
    path: '/design/projects/{id}',
    operationId: 'deleteDesignProject',
    summary: 'Delete a project (its link stops working)',
    tags,
    security: session,
    request: { params },
    responses: { 204: { description: 'Deleted', headers: requestIdHeader }, ...common },
  });
  // Exports (TB-10, D-TB-92, D-TB-93): behind `features.design_studio`, owner only.
  const designExport = registry.register('DesignExport', DesignExport);
  registry.registerPath({
    method: 'get',
    path: '/design/projects/{id}/export',
    operationId: 'exportDesign',
    summary:
      'The saved scene as a DXF plan drawing (mm) or a glTF binary model (m), base64 in JSON; nothing is stored',
    tags,
    security: session,
    request: { params, query: z.object({ format: DesignExportFormat }) },
    responses: {
      200: ok('The file and what it holds', designExport),
      400: error('VALIDATION_FAILED (format is not dxf or glb)'),
      422: error('DESIGN_ROOM_REQUIRED'),
      ...common,
    },
  });
  // Design assistant (TB-9, D-TB-79). Behind `features.design_studio` and
  // `ai.capabilities.design_assistant`: 404 while either is off, and for anyone but the owner.
  const session_ = registry.register('AssistantSession', AssistantSession);
  const turnResult = registry.register('AssistantTurnResult', AssistantTurnResult);
  const layouts = registry.register('AssistantLayoutsResult', AssistantLayoutsResult);
  const assistantCommon = {
    401: error('Signed out'),
    404: error(
      "Design or the assistant off, or not the caller's project (NOT_FOUND, DESIGN_PROJECT_NOT_FOUND)",
    ),
    429: error('RATE_LIMITED, or AI_LIMIT_REACHED (turns per period, details.reset_at)'),
  };
  registry.registerPath({
    method: 'get',
    path: '/design/projects/{id}/assistant',
    operationId: 'getDesignAssistant',
    summary: "The caller's assistant session for a project, or an empty one in intake",
    tags,
    security: session,
    request: { params },
    responses: { 200: ok('The session', session_), ...assistantCommon },
  });
  registry.registerPath({
    method: 'post',
    path: '/design/projects/{id}/assistant/turns',
    operationId: 'postDesignAssistantTurn',
    summary:
      'One turn: the model answers a typed step, the engine runs the tools, the reply guards run; idempotent on client_turn_id',
    tags,
    security: session,
    request: { params, body: json(AssistantTurnRequest) },
    responses: {
      200: ok(
        'The turn and the session after it (a repeat client_turn_id answers the stored turn)',
        turnResult,
      ),
      400: error('VALIDATION_FAILED'),
      403: error('AI_CONSENT_REQUIRED'),
      409: error('DESIGN_ASSISTANT_STALE (another request wrote the session), AI_RUN_IN_PROGRESS'),
      503: error('AI_DISABLED (features.ai off, kill switch, paused)'),
      ...assistantCommon,
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/design/projects/{id}/assistant/layouts',
    operationId: 'postDesignAssistantLayouts',
    summary:
      "Layouts from the engine ranked with the brief's weights; refused while conflicts are open unless anyway",
    tags,
    security: session,
    request: { params, body: json(AssistantLayoutsRequest) },
    responses: {
      200: ok('Candidates (nothing is saved) and the conflicts open when they were made', layouts),
      400: error('VALIDATION_FAILED'),
      403: error('AI_CONSENT_REQUIRED'),
      409: error('DESIGN_BRIEF_CONFLICT (details.conflicts), DESIGN_ASSISTANT_STALE'),
      422: error('DESIGN_ROOM_REQUIRED'),
      503: error('AI_DISABLED'),
      ...assistantCommon,
    },
  });
  registry.registerPath({
    method: 'delete',
    path: '/design/projects/{id}/assistant',
    operationId: 'deleteDesignAssistant',
    summary: 'Start over: the session is removed; the saved scene is untouched',
    tags,
    security: session,
    request: { params },
    responses: { 204: { description: 'Removed', headers: requestIdHeader }, ...assistantCommon },
  });
  registry.registerPath({
    method: 'get',
    path: '/design/shared/{token}',
    operationId: 'getSharedDesign',
    summary: 'Read-only view for a link holder: no owner identity, no history',
    tags,
    request: { params: z.object({ token: z.string() }) },
    responses: { 200: ok('The shared design', shared), 404: error('DESIGN_SHARE_NOT_FOUND') },
  });
}
