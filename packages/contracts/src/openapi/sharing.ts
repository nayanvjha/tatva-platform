import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import {
  ApproveRedesignVersion,
  CreateRedesignShare,
  ReceivedRedesign,
  RedesignShareCreated,
  RedesignSharing,
  SendRedesignVersion,
  SharedRedesign,
} from '../sharing';
import { z } from '../zod';

interface Helpers {
  error: (description: string) => ResponseConfig;
  requestIdHeader: Record<string, { schema: { type: 'string' }; description: string }>;
}

/**
 * EC-018 (TATVA-DOCS/36 Prompt 018, D-EC-1801 to D-EC-1806): one room redesign version shared as an
 * expiring link or sent to a professional, and the owner's named approval. Behind `ai_redesign` and
 * `sharing` (404 while off). The routes accept the web session cookie (writes need the CSRF header).
 */
export function registerSharing(registry: OpenAPIRegistry, { error, requestIdHeader }: Helpers) {
  const sharing = registry.register('RedesignSharing', RedesignSharing);
  const created = registry.register('RedesignShareCreated', RedesignShareCreated);
  const shared = registry.register('SharedRedesign', SharedRedesign);
  const received = registry.register('ReceivedRedesign', ReceivedRedesign);
  const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
  const ok = (description: string, schema: z.ZodType) => ({
    description,
    headers: requestIdHeader,
    ...json(schema),
  });
  const member: Record<string, string[]>[] = [{ session: [] }];
  const versionId = z.object({ versionId: z.uuid() });
  const projectId = z.object({ projectId: z.uuid() });
  const common = {
    401: error('Signed out'),
    403: error('ROLE_REQUIRED (not a homeowner)'),
    404: error('NOT_FOUND (not yours, or sharing or redesign is off)'),
    429: error('RATE_LIMITED'),
  };

  registry.registerPath({
    method: 'get',
    path: '/rooms/projects/{projectId}/sharing',
    operationId: 'getRedesignSharing',
    summary: "A design project's live links, conversation shares and approval (EC-018)",
    tags: ['Rooms'],
    security: member,
    request: { params: projectId },
    responses: { 200: ok('What is shared and the approval', sharing), ...common },
  });
  registry.registerPath({
    method: 'post',
    path: '/rooms/versions/{versionId}/shares',
    operationId: 'createRedesignShare',
    summary: 'A view-only link to one version that ends after 7 or 30 days (EC-018)',
    tags: ['Rooms'],
    security: member,
    request: { params: versionId, body: json(CreateRedesignShare) },
    responses: {
      201: ok('The link; the token is shown only here', created),
      400: error('VALIDATION_FAILED'),
      ...common,
      429: error('REDESIGN_SHARE_LIMIT_REACHED or RATE_LIMITED'),
    },
  });
  registry.registerPath({
    method: 'delete',
    path: '/rooms/versions/{versionId}/shares/{shareId}',
    operationId: 'revokeRedesignShare',
    summary: 'Stop a link or a conversation share at once (EC-018)',
    tags: ['Rooms'],
    security: member,
    request: { params: z.object({ versionId: z.uuid(), shareId: z.uuid() }) },
    responses: { 204: { description: 'Stopped', headers: requestIdHeader }, ...common },
  });
  registry.registerPath({
    method: 'post',
    path: '/rooms/versions/{versionId}/approve',
    operationId: 'approveRedesignVersion',
    summary: "The owner's named approval of one version; never Tatva AI (EC-018)",
    tags: ['Rooms'],
    security: member,
    request: { params: versionId, body: json(ApproveRedesignVersion) },
    responses: {
      200: ok('The sharing view with the approval', sharing),
      400: error('VALIDATION_FAILED'),
      ...common,
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/rooms/projects/{projectId}/approval/withdraw',
    operationId: 'withdrawRedesignApproval',
    summary: 'Withdraw the approval (EC-018)',
    tags: ['Rooms'],
    security: member,
    request: { params: projectId },
    responses: { 200: ok('The sharing view without an approval', sharing), ...common },
  });
  registry.registerPath({
    method: 'post',
    path: '/rooms/versions/{versionId}/send',
    operationId: 'sendRedesignVersion',
    summary: 'Send one version into a conversation with a professional (EC-018)',
    tags: ['Rooms'],
    security: member,
    request: { params: versionId, body: json(SendRedesignVersion) },
    responses: {
      201: {
        description: 'The message (a plain line with the web link)',
        headers: requestIdHeader,
      },
      422: error('REDESIGN_SEND_TARGET_INVALID or BLOCKED_TEXT'),
      400: error('VALIDATION_FAILED'),
      ...common,
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/rooms/shared/{token}',
    operationId: 'getSharedRedesign',
    summary: 'Anyone with the link: the one version (EC-018)',
    tags: ['Rooms'],
    request: { params: z.object({ token: z.string() }) },
    responses: {
      200: ok('The version with short-lived image links', shared),
      404: error('NOT_FOUND (the same for a missing, ended or stopped link)'),
      429: error('RATE_LIMITED'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/rooms/received/{conversationId}/{shareId}',
    operationId: 'getReceivedRedesign',
    summary: 'The professional reads a version sent into their conversation (EC-018)',
    tags: ['Rooms'],
    security: member,
    request: { params: z.object({ conversationId: z.uuid(), shareId: z.uuid() }) },
    responses: {
      200: ok('The version', received),
      401: error('Signed out'),
      404: error('NOT_FOUND (not a participant, stopped, or off)'),
    },
  });
}
