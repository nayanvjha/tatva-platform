import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import {
  CanvasCommentCreate,
  CanvasCommentPatch,
  CanvasExport,
  CanvasExportCreate,
  CanvasPeople,
  CanvasShareCreate,
  CanvasShareCreated,
  CanvasShareList,
  CanvasThread,
  CanvasThreadCreate,
  CanvasThreadList,
  CanvasThreadResolve,
  CanvasVersion,
  CanvasVersionCreate,
  CanvasVersionList,
  CanvasVersionRestored,
  SharedCanvas,
} from '../canvas-collab';
import { CanvasFileVariant } from '../canvas-documents';
import { RealtimeTicket, RealtimeTicketCreate } from '../realtime';
import { z } from '../zod';

interface Helpers {
  error: (description: string) => ResponseConfig;
  requestIdHeader: Record<string, { schema: { type: 'string' }; description: string }>;
}

/**
 * G-15 Creative Canvas versions, comments, exports and share links (API_PLAN section 5; the share
 * routes are an addition recorded in docs/canvas/G-15-RECORD.md). 404 FEATURE_OFF while the canvas or
 * the feature's own switch is off; 404 for a canvas the caller cannot use.
 */
export function registerCanvasCollab(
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
  const missing = error('FEATURE_OFF, NOT_FOUND');
  const one = z.object({ id: z.uuid() });
  const thread = registry.register('CanvasThread', CanvasThread);
  const version = registry.register('CanvasVersion', CanvasVersion);
  const exp = registry.register('CanvasExport', CanvasExport);
  const shared = z.object({ token: z.string() });
  registry.registerPath({
    method: 'get',
    path: '/canvas/documents/{id}/versions',
    operationId: 'listCanvasVersions',
    summary: 'Named versions, newest first (view) (G-15)',
    tags,
    security,
    request: { params: one },
    responses: {
      200: ok('Versions', registry.register('CanvasVersionList', CanvasVersionList)),
      404: missing,
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/canvas/documents/{id}/versions',
    operationId: 'saveCanvasVersion',
    summary: 'Save a named version (edit) (G-15)',
    tags,
    security,
    request: { params: one, body: json(CanvasVersionCreate) },
    responses: { 200: ok('Saved', version), 404: missing },
  });
  registry.registerPath({
    method: 'post',
    path: '/canvas/documents/{id}/versions/{n}/restore',
    operationId: 'restoreCanvasVersion',
    summary: 'Restore as a new version; history is never rewritten (edit) (G-15)',
    tags,
    security,
    request: { params: z.object({ id: z.uuid(), n: z.number().int() }) },
    responses: {
      200: ok('Restored', registry.register('CanvasVersionRestored', CanvasVersionRestored)),
      404: error('FEATURE_OFF, NOT_FOUND, CANVAS_VERSION_NOT_FOUND'),
      422: error('CANVAS_LIMIT_REACHED'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/canvas/documents/{id}/people',
    operationId: 'canvasPeople',
    summary: 'People a comment may mention, first names only (comment) (G-15)',
    tags,
    security,
    request: { params: one },
    responses: { 200: ok('People', registry.register('CanvasPeople', CanvasPeople)), 404: missing },
  });
  registry.registerPath({
    method: 'get',
    path: '/canvas/documents/{id}/threads',
    operationId: 'listCanvasThreads',
    summary: 'Comment threads, open first (view) (G-15)',
    tags,
    security,
    request: { params: one },
    responses: {
      200: ok('Threads', registry.register('CanvasThreadList', CanvasThreadList)),
      404: missing,
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/canvas/documents/{id}/threads/read',
    operationId: 'markCanvasThreadsRead',
    summary: 'Move the caller’s read marker to now (G-15)',
    tags,
    security,
    request: { params: one },
    responses: { 204: { description: 'Marked' }, 404: missing },
  });
  registry.registerPath({
    method: 'post',
    path: '/canvas/documents/{id}/threads',
    operationId: 'createCanvasThread',
    summary: 'A thread at an element or a point (comment) (G-15)',
    tags,
    security,
    request: { params: one, body: json(CanvasThreadCreate) },
    responses: {
      201: ok('Thread', thread),
      400: error('VALIDATION_FAILED, BLOCKED_TEXT'),
      403: error('CANVAS_COMMENT_NOT_ALLOWED'),
      404: missing,
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/canvas/threads/{id}/comments',
    operationId: 'replyCanvasThread',
    summary: 'A reply (comment) (G-15)',
    tags,
    security,
    request: { params: one, body: json(CanvasCommentCreate) },
    responses: {
      201: ok('Thread', thread),
      403: error('CANVAS_COMMENT_NOT_ALLOWED'),
      404: missing,
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/canvas/threads/{id}/resolve',
    operationId: 'resolveCanvasThread',
    summary: 'Resolve or reopen (comment) (G-15)',
    tags,
    security,
    request: { params: one, body: json(CanvasThreadResolve) },
    responses: {
      200: ok('Thread', thread),
      403: error('CANVAS_COMMENT_NOT_ALLOWED'),
      404: missing,
    },
  });
  registry.registerPath({
    method: 'patch',
    path: '/canvas/comments/{id}',
    operationId: 'editCanvasComment',
    summary: 'Edit one’s own comment (G-15)',
    tags,
    security,
    request: { params: one, body: json(CanvasCommentPatch) },
    responses: { 200: ok('Thread', thread), 404: missing },
  });
  registry.registerPath({
    method: 'delete',
    path: '/canvas/comments/{id}',
    operationId: 'deleteCanvasComment',
    summary: 'Remove one’s own comment, or any as the owner (audited) (G-15)',
    tags,
    security,
    request: { params: one },
    responses: { 204: { description: 'Removed' }, 404: missing },
  });
  registry.registerPath({
    method: 'post',
    path: '/canvas/documents/{id}/exports',
    operationId: 'exportCanvas',
    summary: 'PNG, JPG or PDF of a selection, frames or the board (edit) (G-15)',
    tags,
    security,
    request: { params: one, body: json(CanvasExportCreate) },
    responses: {
      202: ok('Queued', exp),
      400: error('VALIDATION_FAILED'),
      404: missing,
      409: error('CANVAS_EXPORT_ACTIVE'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/canvas/exports/{id}',
    operationId: 'getCanvasExport',
    summary: 'Progress, and a short private download link when ready (the requester) (G-15)',
    tags,
    security,
    request: { params: one },
    responses: { 200: ok('Export', exp), 404: missing },
  });
  registry.registerPath({
    method: 'post',
    path: '/canvas/exports/{id}/cancel',
    operationId: 'cancelCanvasExport',
    summary: 'Cancel an export in progress (G-15)',
    tags,
    security,
    request: { params: one },
    responses: { 200: ok('Export', exp), 404: missing },
  });
  registry.registerPath({
    method: 'get',
    path: '/canvas/documents/{id}/shares',
    operationId: 'listCanvasShares',
    summary: 'Share links (owner) (G-15)',
    tags,
    security,
    request: { params: one },
    responses: {
      200: ok('Links', registry.register('CanvasShareList', CanvasShareList)),
      404: missing,
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/canvas/documents/{id}/shares',
    operationId: 'createCanvasShare',
    summary: 'A view-only or comment-only link; the token is shown once (owner) (G-15)',
    tags,
    security,
    request: { params: one, body: json(CanvasShareCreate) },
    responses: {
      201: ok('Link', registry.register('CanvasShareCreated', CanvasShareCreated)),
      404: missing,
    },
  });
  registry.registerPath({
    method: 'delete',
    path: '/canvas/shares/{id}',
    operationId: 'revokeCanvasShare',
    summary: 'Revoke a link (owner) (G-15)',
    tags,
    security,
    request: { params: one },
    responses: { 204: { description: 'Revoked' }, 404: missing },
  });
  registry.registerPath({
    method: 'get',
    path: '/shared/canvas/{token}',
    operationId: 'sharedCanvas',
    summary: 'A shared canvas, read-only; threads for a comment link (no sign-in) (G-15)',
    tags,
    request: { params: shared },
    responses: {
      200: ok('Canvas', registry.register('SharedCanvas', SharedCanvas)),
      404: error('FEATURE_OFF, CANVAS_SHARE_REVOKED'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/shared/canvas/{token}/files/{fileId}',
    operationId: 'sharedCanvasFile',
    summary: 'A picture on a shared canvas (no sign-in) (G-15)',
    tags,
    request: {
      params: z.object({ token: z.string(), fileId: z.uuid() }),
      query: z.object({ variant: CanvasFileVariant }),
    },
    responses: {
      302: { description: 'Redirect to a short-lived link' },
      404: error('FEATURE_OFF, CANVAS_SHARE_REVOKED, NOT_FOUND'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/shared/canvas/{token}/threads',
    operationId: 'sharedCanvasThread',
    summary: 'A thread through a comment link (signed in) (G-15)',
    tags,
    security,
    request: { params: shared, body: json(CanvasThreadCreate) },
    responses: {
      201: ok('Thread', thread),
      403: error('CANVAS_COMMENT_NOT_ALLOWED'),
      404: error('CANVAS_SHARE_REVOKED'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/shared/canvas/{token}/threads/{id}/comments',
    operationId: 'sharedCanvasReply',
    summary: 'A reply through a comment link (signed in) (G-15)',
    tags,
    security,
    request: {
      params: z.object({ token: z.string(), id: z.uuid() }),
      body: json(CanvasCommentCreate),
    },
    responses: {
      201: ok('Thread', thread),
      403: error('CANVAS_COMMENT_NOT_ALLOWED'),
      404: error('CANVAS_SHARE_REVOKED'),
    },
  });
  // G-16: tickets for the realtime service (the service's own internal routes are not part of the public API).
  registry.registerPath({
    method: 'post',
    path: '/realtime/tickets',
    operationId: 'createRealtimeTicket',
    summary: 'A short signed ticket for live editing of one canvas (G-16)',
    tags,
    security,
    request: { body: json(RealtimeTicketCreate) },
    responses: {
      201: ok('Ticket', registry.register('RealtimeTicket', RealtimeTicket)),
      404: missing,
      503: error('SERVICE_UNAVAILABLE (no realtime service configured)'),
    },
  });
}
