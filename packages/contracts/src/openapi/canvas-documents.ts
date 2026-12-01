import {
  BoardBrief,
  BoardBriefList,
  BoardBriefPatch,
  BoardBriefStarted,
  BoardPlanStartBody,
  BoardPlanStartResult,
  BoardRoomImageList,
  BoardRoomImageStart,
  BoardRoomImageStarted,
  InterpretBoard,
} from '../board-brief';
import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import {
  CanvasFileVariant,
  CanvasImportList,
  CanvasImportTab,
  CanvasDocument,
  CanvasDocumentCreate,
  CanvasDocumentFull,
  CanvasDocumentList,
  CanvasDocumentPatch,
  CanvasImport,
  CanvasOpBatch,
  CanvasOpResult,
} from '../canvas-documents';
import { z } from '../zod';

interface Helpers {
  error: (description: string) => ResponseConfig;
  requestIdHeader: Record<string, { schema: { type: 'string' }; description: string }>;
}

/**
 * G-13 Creative Canvas (API_PLAN section 5): documents, op batches with the field merge, imports.
 * 404 FEATURE_OFF while `features.canvas_web` is off; 404 for a document the caller cannot use.
 */
export function registerCanvasDocuments(
  registry: OpenAPIRegistry,
  { error, requestIdHeader }: Helpers,
) {
  const tags = ['Canvas'];
  const security = [{ session: [] }];
  const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
  const ok = (description: string, schema: z.ZodType) => ({
    description,
    headers: requestIdHeader,
    content: { 'application/json': { schema } },
  });
  const doc = registry.register('CanvasDocument', CanvasDocument);
  const result = registry.register('CanvasOpResult', CanvasOpResult);
  const missing = error('FEATURE_OFF, NOT_FOUND');
  const one = z.object({ id: z.uuid() });
  registry.registerPath({
    method: 'get',
    path: '/canvas/documents',
    operationId: 'listCanvasDocuments',
    summary: 'The member’s canvases and those in their projects (G-13)',
    tags,
    security,
    responses: {
      200: ok('Documents', registry.register('CanvasDocumentList', CanvasDocumentList)),
      404: missing,
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/canvas/documents',
    operationId: 'createCanvasDocument',
    summary: 'A new canvas, optionally in a spine project (G-13)',
    tags,
    security,
    request: { body: json(CanvasDocumentCreate) },
    responses: {
      201: ok('Created', doc),
      400: error('IDEMPOTENCY_KEY_REQUIRED, VALIDATION_FAILED'),
      404: error('FEATURE_OFF, PROJECT_NOT_FOUND'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/canvas/documents/{id}',
    operationId: 'getCanvasDocument',
    summary: 'A canvas with every element (G-13)',
    tags,
    security,
    request: { params: one },
    responses: {
      200: ok('Document', registry.register('CanvasDocumentFull', CanvasDocumentFull)),
      404: missing,
    },
  });
  registry.registerPath({
    method: 'patch',
    path: '/canvas/documents/{id}',
    operationId: 'renameCanvasDocument',
    summary: 'Rename (edit) (G-13)',
    tags,
    security,
    request: { params: one, body: json(CanvasDocumentPatch) },
    responses: { 200: ok('Document', doc), 404: missing },
  });
  registry.registerPath({
    method: 'delete',
    path: '/canvas/documents/{id}',
    operationId: 'deleteCanvasDocument',
    summary: 'Delete (owner) (G-13)',
    tags,
    security,
    request: { params: one },
    responses: { 204: { description: 'Deleted' }, 404: missing },
  });
  registry.registerPath({
    method: 'post',
    path: '/canvas/documents/{id}/ops',
    operationId: 'applyCanvasOps',
    summary: 'A batch of ops against base_version; merged field by field (G-13)',
    tags,
    security,
    request: { params: one, body: json(CanvasOpBatch) },
    responses: {
      200: ok('Applied', result),
      400: error('VALIDATION_FAILED'),
      404: missing,
      409: error('CANVAS_VERSION_CONFLICT (details.conflicts, details.elements)'),
      422: error('CANVAS_LIMIT_REACHED'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/canvas/documents/{id}/import',
    operationId: 'importIntoCanvas',
    summary: 'An uploaded file or a project asset placed as an image (G-13)',
    tags,
    security,
    request: { params: one, body: json(CanvasImport) },
    responses: { 201: ok('Placed', result), 404: missing, 422: error('CANVAS_LIMIT_REACHED') },
  });
  registry.registerPath({
    method: 'get',
    path: '/canvas/documents/{id}/import-candidates',
    operationId: 'canvasImportCandidates',
    summary: 'One tab of the import panel (G-14)',
    tags,
    security,
    request: { params: one, query: z.object({ tab: CanvasImportTab }) },
    responses: { 200: ok('Candidates', CanvasImportList), 404: missing },
  });
  registry.registerPath({
    method: 'get',
    path: '/canvas/documents/{id}/files/{fileId}',
    operationId: 'canvasFile',
    summary: 'A picture on the document, rights re-checked (G-14)',
    tags,
    security,
    request: {
      params: z.object({ id: z.string().uuid(), fileId: z.string().uuid() }),
      query: z.object({ variant: CanvasFileVariant }),
    },
    responses: { 302: { description: 'Redirect to a short-lived link' }, 404: missing },
  });
  // Scenario 2 W2.04: Plan this.
  registry.registerPath({
    method: 'post',
    path: '/canvas/documents/{id}/to-plan',
    operationId: 'startCanvasBoardPlan',
    summary:
      'Plan this: the missing measurements, or a plan saved in the home project from an approved board brief (W2.04)',
    tags,
    security,
    request: { params: one, body: json(BoardPlanStartBody) },
    responses: {
      200: ok(
        'Needs measurements, or ready',
        registry.register('BoardPlanStartResult', BoardPlanStartResult),
      ),
      400: error('VALIDATION_FAILED (sizes out of range)'),
      403: error('FORBIDDEN (a viewer or commenter)'),
      404: error('NOT_FOUND, AI_RUN_NOT_FOUND'),
      409: error('BRIEF_NOT_APPROVED or CANVAS_NOT_IN_PROJECT'),
    },
  });

  // Scenario 2 W2.03: Show me this room (a Tatva AI room picture from an approved board brief).
  registry.registerPath({
    method: 'post',
    path: '/canvas/documents/{id}/room-image',
    operationId: 'startCanvasRoomImage',
    summary:
      'Start a Tatva AI room picture from an approved board brief (owner or editor; Idempotency-Key required) (W2.03)',
    tags,
    security,
    request: { params: one, body: json(BoardRoomImageStart) },
    responses: {
      200: ok('Run started', registry.register('BoardRoomImageStarted', BoardRoomImageStarted)),
      400: error('IDEMPOTENCY_KEY_REQUIRED or VALIDATION_FAILED'),
      403: error('FORBIDDEN (a viewer or commenter)'),
      404: error('NOT_FOUND, FEATURE_OFF, AI_RUN_NOT_FOUND'),
      409: error('BRIEF_NOT_APPROVED or CANVAS_NOT_IN_PROJECT'),
      429: error('AI_LIMIT_REACHED, spend envelope or rate limited'),
      503: error('AI_DISABLED (capability_off, not_set_up)'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/canvas/documents/{id}/room-images',
    operationId: 'listCanvasRoomImages',
    summary:
      'The room picture runs of a canvas with their outputs and whether each is placed (W2.03)',
    tags,
    security,
    request: { params: one },
    responses: {
      200: ok('Runs', registry.register('BoardRoomImageList', BoardRoomImageList)),
      404: missing,
    },
  });

  // Scenario 2 W2.02: Make a brief from a project canvas.
  const brief = registry.register('BoardBrief', BoardBrief);
  const briefParams = z.object({ id: z.uuid(), runId: z.uuid() });
  registry.registerPath({
    method: 'post',
    path: '/canvas/documents/{id}/interpret',
    operationId: 'interpretCanvasBoard',
    summary: 'Make a brief: Tatva AI reads the visible board items once (owner or editor) (W2.02)',
    tags,
    security,
    request: { params: one, body: json(InterpretBoard) },
    responses: {
      200: ok('Draft brief', registry.register('BoardBriefStarted', BoardBriefStarted)),
      403: error('FORBIDDEN (a viewer or commenter)'),
      404: missing,
      409: error('CANVAS_NOT_IN_PROJECT'),
      429: error('AI_LIMIT_REACHED or rate limited'),
      503: error('AI_DISABLED (capability_off, not_set_up, provider_unavailable)'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/canvas/documents/{id}/briefs',
    operationId: 'listCanvasBoardBriefs',
    summary: 'The board briefs of a canvas, newest first; a viewer sees approved ones (W2.02)',
    tags,
    security,
    request: { params: one },
    responses: {
      200: ok('Briefs', registry.register('BoardBriefList', BoardBriefList)),
      404: missing,
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/canvas/documents/{id}/brief/{runId}',
    operationId: 'getCanvasBoardBrief',
    summary: 'One board brief (W2.02)',
    tags,
    security,
    request: { params: briefParams },
    responses: { 200: ok('Brief', brief), 404: error('NOT_FOUND, AI_RUN_NOT_FOUND') },
  });
  registry.registerPath({
    method: 'patch',
    path: '/canvas/documents/{id}/brief/{runId}',
    operationId: 'patchCanvasBoardBrief',
    summary: 'Edit, approve or use a board brief (owner or editor) (W2.02)',
    tags,
    security,
    request: { params: briefParams, body: json(BoardBriefPatch) },
    responses: {
      200: ok('Brief', brief),
      400: error('VALIDATION_FAILED'),
      403: error('FORBIDDEN'),
      404: error('NOT_FOUND, AI_RUN_NOT_FOUND'),
      409: error('BRIEF_APPROVED, INVALID_STATE (stale version or not approved)'),
    },
  });
}
