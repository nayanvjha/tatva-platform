import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import { WorkspaceRoomTypeList } from '../room-types';
import { WorkspaceStyleList } from '../style-specs';
import {
  ConceptDesignReport,
  CreateWorkspaceProject,
  GenerateConceptsRequest,
  PromptAssistRequest,
  PromptAssistResponse,
  UpdateWorkspaceSettings,
  WorkspaceProject,
  WorkspaceProjectList,
  WorkspaceProjectListQuery,
  StartWorkspaceReading,
  WorkspaceReading,
  WorkspaceRun,
} from '../workspace';
import { PatchWorkspaceReading } from '../room-photos';
import {
  ConceptSimilarProducts,
  UpdateWorkspaceLocks,
  UpdateWorkspaceRoomOptions,
  WorkspaceLocks,
  WorkspaceRoomOptions,
} from '../workspace-rr';
import { z } from '../zod';

interface Helpers {
  error: (description: string) => ResponseConfig;
  requestIdHeader: Record<string, { schema: { type: 'string' }; description: string }>;
}

/**
 * ARD 03C: the AI Redesign workspace (D-ARD-01, D-ARD-02). Homeowners only (bearer or the web
 * member cookie with CSRF on writes), behind `ai_workspace` (404 while off). Styles and room types
 * are public for the signed-out web preview (D-ARD-14).
 */
export function registerWorkspace(registry: OpenAPIRegistry, { error, requestIdHeader }: Helpers) {
  const project = registry.register('WorkspaceProject', WorkspaceProject);
  const list = registry.register('WorkspaceProjectList', WorkspaceProjectList);
  const run = registry.register('WorkspaceRun', WorkspaceRun);
  const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
  const ok = (description: string, schema: z.ZodType) => ({
    description,
    headers: requestIdHeader,
    ...json(schema),
  });
  const member: Record<string, string[]>[] = [{ session: [] }];
  const projectId = z.object({ id: z.uuid() });
  const common = {
    401: error('Signed out'),
    403: error('FORBIDDEN (not a homeowner), or CSRF_REJECTED on a cookie write'),
    404: error('NOT_FOUND (not yours, or the workspace is off)'),
    429: error('RATE_LIMITED'),
  };

  registry.registerPath({
    method: 'get',
    path: '/workspace/projects',
    operationId: 'listWorkspaceProjects',
    summary: 'Your Tatva AI Redesign projects, last opened first (ARD 03C)',
    tags: ['Workspace'],
    security: member,
    request: { query: WorkspaceProjectListQuery },
    responses: { 200: ok('At most 50 projects and the next cursor', list), ...common },
  });
  registry.registerPath({
    method: 'post',
    path: '/workspace/projects',
    operationId: 'createWorkspaceProject',
    summary: 'A new project from a saved room, one photo, or an earlier redesign (ARD 03C)',
    tags: ['Workspace'],
    security: member,
    request: { body: json(CreateWorkspaceProject) },
    responses: {
      201: ok('The new project', project),
      200: ok('The project an earlier redesign was already handed into', project),
      400: error('VALIDATION_FAILED, or IDEMPOTENCY_KEY_REQUIRED'),
      ...common,
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/workspace/projects/{id}',
    operationId: 'getWorkspaceProject',
    summary: 'The full project: settings, versions, runs, references, turns and uses (ARD 03C)',
    tags: ['Workspace'],
    security: member,
    request: { params: projectId },
    responses: { 200: ok('The project', project), ...common },
  });
  registry.registerPath({
    method: 'patch',
    path: '/workspace/projects/{id}',
    operationId: 'updateWorkspaceProject',
    summary: 'Rename the project or replace its settings draft (ARD 03C)',
    tags: ['Workspace'],
    security: member,
    request: { params: projectId, body: json(UpdateWorkspaceSettings) },
    responses: { 200: ok('The project', project), 400: error('VALIDATION_FAILED'), ...common },
  });
  registry.registerPath({
    method: 'delete',
    path: '/workspace/projects/{id}',
    operationId: 'deleteWorkspaceProject',
    summary: 'Delete the project (soft delete; files follow the retention rules) (ARD 03C)',
    tags: ['Workspace'],
    security: member,
    request: { params: projectId },
    responses: { 204: { description: 'Deleted' }, ...common },
  });
  registry.registerPath({
    method: 'post',
    path: '/workspace/projects/{id}/generations',
    operationId: 'generateWorkspaceConcepts',
    summary: 'Generate 1 to 4 concepts from the settings; one use per run (ARD 03C)',
    tags: ['Workspace'],
    security: member,
    request: { params: projectId, body: json(GenerateConceptsRequest) },
    responses: {
      202: ok(
        'The run (Idempotent-Replayed when the same settings ran in the last 10 minutes)',
        run,
      ),
      400: error('VALIDATION_FAILED'),
      409: error('AI_RUN_IN_PROGRESS (details.capability or details.limit)'),
      503: error('AI_DISABLED (details.reason: capability_off, paused, not_set_up, no_adapter)'),
      ...common,
      403: error('AI_CONSENT_REQUIRED, FORBIDDEN or CSRF_REJECTED'),
      429: error('AI_LIMIT_REACHED (details.reset_at) or RATE_LIMITED'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/workspace/projects/{id}/versions/{versionId}/keep',
    operationId: 'keepWorkspaceConcept',
    summary: 'Keep one concept (its output id) as the current version (ARD 03C)',
    tags: ['Workspace'],
    security: member,
    request: { params: z.object({ id: z.uuid(), versionId: z.uuid() }) },
    responses: { 200: ok('The project', project), ...common },
  });
  registry.registerPath({
    method: 'post',
    path: '/workspace/projects/{id}/prompt-assist',
    operationId: 'improveWorkspacePrompt',
    summary:
      'Improve: rewrite the description in plain words; an inline design_spec step, not a use (ARD 06)',
    tags: ['Workspace'],
    security: member,
    request: { params: projectId, body: json(PromptAssistRequest) },
    responses: {
      200: ok('The rewritten words', PromptAssistResponse),
      400: error('VALIDATION_FAILED'),
      422: error('AI_POLICY_BLOCKED (details.reason: injection or content)'),
      503: error(
        'AI_DISABLED (details.reason: capability_off, paused, not_set_up, no_adapter, provider_unavailable)',
      ),
      ...common,
      403: error('AI_CONSENT_REQUIRED, FORBIDDEN or CSRF_REJECTED'),
      429: error('AI_LIMIT_REACHED (details.reset_at) or RATE_LIMITED'),
    },
  });
  const reading = registry.register('WorkspaceReading', WorkspaceReading);
  registry.registerPath({
    method: 'post',
    path: '/workspace/projects/{id}/reading',
    operationId: 'startWorkspaceReading',
    summary: 'Start the room reading, or read again with a new nonce (ARD 05)',
    tags: ['Workspace'],
    security: member,
    request: { params: projectId, body: json(StartWorkspaceReading) },
    responses: {
      202: ok('The reading; Idempotent-Replayed on a repeat with the same nonce', reading),
      400: error('VALIDATION_FAILED'),
      409: error('AI_RUN_IN_PROGRESS while reading; INVALID_STATE when it cannot be read again'),
      422: error('FILE_NOT_READY, or AI_PHOTO_UNCLEAR warnings_not_accepted'),
      503: error('AI_DISABLED (not_set_up, capability_off, paused)'),
      ...common,
    },
  });
  registry.registerPath({
    method: 'patch',
    path: '/workspace/projects/{id}/reading',
    operationId: 'editWorkspaceReading',
    summary: "The person's corrections to the room reading (ARD 05)",
    tags: ['Workspace'],
    security: member,
    request: { params: projectId, body: json(PatchWorkspaceReading) },
    responses: {
      200: ok('The reading with the corrections and the new summary', reading),
      400: error('VALIDATION_FAILED'),
      409: error('INVALID_STATE (no finished v3 reading)'),
      ...common,
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/workspace/projects/{id}/concepts/{outputId}/report',
    operationId: 'getWorkspaceConceptReport',
    summary:
      'Design details of one concept: summary, palette, materials, lighting layers, what stays and what is proposed (AIA-5)',
    tags: ['Workspace'],
    security: member,
    request: { params: z.object({ id: z.uuid(), outputId: z.uuid() }) },
    responses: {
      200: ok('The design report', registry.register('ConceptDesignReport', ConceptDesignReport)),
      ...common,
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/workspace/projects/{id}/concepts/{outputId}/products',
    operationId: 'getWorkspaceConceptProducts',
    summary:
      'Similar real products for one concept: approved, listed catalogue products that share its style or a material, never the demo templates, no price (RR-7)',
    tags: ['Workspace'],
    security: member,
    request: { params: z.object({ id: z.uuid(), outputId: z.uuid() }) },
    responses: {
      200: ok(
        'Up to six similar products; empty when none match or product matching is off',
        registry.register('ConceptSimilarProducts', ConceptSimilarProducts),
      ),
      ...common,
    },
  });
  const roomOptions = registry.register('WorkspaceRoomOptions', WorkspaceRoomOptions);
  registry.registerPath({
    method: 'get',
    path: '/workspace/projects/{id}/room-options',
    operationId: 'getWorkspaceRoomOptions',
    summary:
      'The budget band, the wall direction the member gave and the Vastu guidance for that wall (RR-8)',
    tags: ['Workspace'],
    security: member,
    request: { params: projectId },
    responses: { 200: ok('The room options', roomOptions), ...common },
  });
  registry.registerPath({
    method: 'patch',
    path: '/workspace/projects/{id}/room-options',
    operationId: 'updateWorkspaceRoomOptions',
    summary: 'Set or clear the budget band or the wall direction (RR-8); never read from the photo',
    tags: ['Workspace'],
    security: member,
    request: { params: projectId, body: json(UpdateWorkspaceRoomOptions) },
    responses: {
      200: ok('The room options', roomOptions),
      400: error('VALIDATION_FAILED'),
      ...common,
    },
  });
  const locks = registry.register('WorkspaceLocks', WorkspaceLocks);
  registry.registerPath({
    method: 'get',
    path: '/workspace/projects/{id}/locks',
    operationId: 'getWorkspaceLocks',
    summary:
      'The elements locked from one generated version, and whether a locked regenerate is on',
    tags: ['Workspace'],
    security: member,
    request: { params: projectId },
    responses: { 200: ok('The locks', locks), ...common },
  });
  registry.registerPath({
    method: 'put',
    path: '/workspace/projects/{id}/locks',
    operationId: 'updateWorkspaceLocks',
    summary: 'Replace the lock list; every lock names the same generated version (empty clears)',
    tags: ['Workspace'],
    security: member,
    request: { params: projectId, body: json(UpdateWorkspaceLocks) },
    responses: {
      200: ok('The locks', locks),
      400: error('VALIDATION_FAILED (rule one_source_version or not_generated)'),
      ...common,
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/workspace/projects/{id}/locks/generations',
    operationId: 'generateWorkspaceConceptsWithLocks',
    summary:
      'Generate concepts from the locked version, keeping the locked elements and changing the rest; one use per run',
    tags: ['Workspace'],
    security: member,
    request: { params: projectId, body: json(GenerateConceptsRequest) },
    responses: {
      202: ok('The run', run),
      400: error('VALIDATION_FAILED (rule no_locks)'),
      409: error('AI_RUN_IN_PROGRESS (details.capability or details.limit)'),
      503: error('AI_DISABLED (details.reason not_set_up while room_redesign c12 is off)'),
      ...common,
      403: error('AI_CONSENT_REQUIRED, FORBIDDEN or CSRF_REJECTED'),
      429: error('AI_LIMIT_REACHED (details.reset_at) or RATE_LIMITED'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/workspace/styles',
    operationId: 'listWorkspaceStyles',
    summary: 'Active styles for the Style row; public (ARD 03C, D-ARD-14)',
    tags: ['Workspace'],
    responses: {
      200: ok('Styles (id, name, slug)', WorkspaceStyleList),
      429: error('RATE_LIMITED'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/workspace/room-types',
    operationId: 'listWorkspaceRoomTypes',
    summary: 'Room types, Indian rooms first; public (ARD 03C, D-ARD-19)',
    tags: ['Workspace'],
    responses: {
      200: ok('Room types with labels in order', WorkspaceRoomTypeList),
      429: error('RATE_LIMITED'),
    },
  });
}
