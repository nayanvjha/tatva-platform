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
}
