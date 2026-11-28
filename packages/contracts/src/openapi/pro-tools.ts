import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import { AiRun } from '../ai';
import { Message } from '../conversations';
import {
  CreateProDocument,
  PatchProDocument,
  ProDocument,
  ProDocumentList,
  ProTool,
  ProToolsStatus,
  SendProDocument,
  StartProDraft,
} from '../pro-tools';
import { z } from '../zod';

interface Helpers {
  error: (description: string) => ResponseConfig;
  requestIdHeader: Record<string, { schema: { type: 'string' }; description: string }>;
}

/**
 * Professional AI (TB-11, D-TB-103). Professional role only; the tools are offered only to the verified
 * professional of a `new` or `active` conversation (D-TB-99). The AI reads the professional's notes and
 * the boards shared in the conversation, never a message (D-TB-98). On the fake adapter; each tool has
 * its own switch (`ai.capabilities.pro_brief`, `boq_draft`, `client_update`), off by default.
 */
export function registerProTools(registry: OpenAPIRegistry, { error, requestIdHeader }: Helpers) {
  const status = registry.register('ProToolsStatus', ProToolsStatus);
  const doc = registry.register('ProDocument', ProDocument);
  const docs = registry.register('ProDocumentList', ProDocumentList);
  const run = registry.register('AiRunForProTool', AiRun);
  const message = registry.register('DocumentMessage', Message);

  const tags = ['Professional Tatva AI'];
  const security = [{ session: [] }];
  const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
  const ok = (description: string, schema: z.ZodType) => ({
    description,
    headers: requestIdHeader,
    ...json(schema),
  });
  const conv = z.object({ id: z.uuid() });
  const common = {
    401: error('Signed out'),
    403: error('ROLE_REQUIRED (professional)'),
    429: error('RATE_LIMITED'),
  };

  registry.registerPath({
    method: 'get',
    path: '/conversations/{id}/pro-tools',
    operationId: 'getProTools',
    summary:
      'Which tools are on here, why not, the usage left, and the boards shared in this conversation',
    tags,
    security,
    request: { params: conv },
    responses: { 200: ok('Tools', status), 404: error('NOT_FOUND'), ...common },
  });
  registry.registerPath({
    method: 'post',
    path: '/conversations/{id}/pro-tools/{tool}/drafts',
    operationId: 'startProDraft',
    summary:
      'Starts a draft run from notes and shared boards (never messages); follow it with GET /ai/runs/{id}',
    tags,
    security,
    request: {
      params: z.object({ id: z.uuid(), tool: ProTool }),
      body: json(StartProDraft),
    },
    responses: {
      202: ok('The queued run', run),
      400: error('VALIDATION_FAILED (nothing_chosen, notes_required)'),
      403: error('ROLE_REQUIRED, or AI_CONSENT_REQUIRED'),
      404: error('NOT_FOUND, BOARD_SHARE_NOT_FOUND or PRO_DOCUMENT_NOT_FOUND'),
      422: error('PRO_TOOLS_UNAVAILABLE (details.reason)'),
      503: error('AI_DISABLED'),
      401: error('Signed out'),
      429: error('RATE_LIMITED or AI_LIMIT_REACHED'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/conversations/{id}/pro-documents',
    operationId: 'createProDocument',
    summary: 'A document from a done run (one per run), or blank for "Write it myself"',
    tags,
    security,
    request: { params: conv, body: json(CreateProDocument) },
    responses: {
      201: ok('Created', doc),
      200: ok('The document this run already made', doc),
      404: error('NOT_FOUND or AI_RUN_NOT_FOUND'),
      409: error('INVALID_STATE (run not done)'),
      422: error('PRO_TOOLS_UNAVAILABLE'),
      503: error('AI_DISABLED'),
      ...common,
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/conversations/{id}/pro-documents',
    operationId: 'listProDocuments',
    summary: "The caller's own documents in this conversation, newest first",
    tags,
    security,
    request: { params: conv },
    responses: { 200: ok('Documents', docs), 404: error('NOT_FOUND'), ...common },
  });
  const docParams = z.object({ id: z.uuid() });
  registry.registerPath({
    method: 'get',
    path: '/pro-documents/{id}',
    operationId: 'getProDocument',
    summary: "One of the caller's documents, with quotation totals from their own figures",
    tags,
    security,
    request: { params: docParams },
    responses: { 200: ok('Document', doc), 404: error('PRO_DOCUMENT_NOT_FOUND'), ...common },
  });
  registry.registerPath({
    method: 'patch',
    path: '/pro-documents/{id}',
    operationId: 'patchProDocument',
    summary: 'Edits the title or body of a draft; a sent document is locked',
    tags,
    security,
    request: { params: docParams, body: json(PatchProDocument) },
    responses: {
      200: ok('Document', doc),
      400: error('VALIDATION_FAILED'),
      404: error('PRO_DOCUMENT_NOT_FOUND'),
      409: error('PRO_DOCUMENT_LOCKED'),
      ...common,
    },
  });
  registry.registerPath({
    method: 'delete',
    path: '/pro-documents/{id}',
    operationId: 'deleteProDocument',
    summary: 'Deletes the document; a card already sent stays in the conversation',
    tags,
    security,
    request: { params: docParams },
    responses: {
      204: { description: 'Deleted', headers: requestIdHeader },
      404: error('PRO_DOCUMENT_NOT_FOUND'),
      ...common,
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/pro-documents/{id}/new-version',
    operationId: 'newProDocumentVersion',
    summary: 'Copies a sent document into a new draft, version n + 1',
    tags,
    security,
    request: { params: docParams },
    responses: {
      201: ok('The new draft', doc),
      404: error('PRO_DOCUMENT_NOT_FOUND'),
      409: error('INVALID_STATE (not sent)'),
      ...common,
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/pro-documents/{id}/send',
    operationId: 'sendProDocument',
    summary:
      'Sends the document as a `document` card; needs the review tick; idempotent on the key',
    tags,
    security,
    request: { params: docParams, body: json(SendProDocument) },
    responses: {
      201: ok('The card as this client reads it', message),
      400: error('VALIDATION_FAILED (reviewed must be true)'),
      404: error('PRO_DOCUMENT_NOT_FOUND'),
      409: error('PRO_DOCUMENT_LOCKED'),
      422: error(
        'PRO_DOCUMENT_INCOMPLETE (details.gaps), PRO_TOOLS_UNAVAILABLE or BOARD_SHARE_TARGET_INVALID',
      ),
      503: error('AI_DISABLED'),
      ...common,
    },
  });
}
