import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import {
  ConversationCreated,
  ConversationDetail,
  ConversationList,
  ConversationsQuery,
  CreateConversation,
  DeclineEnquiry,
  MarkRead,
  Message,
  MessageList,
  MessagesQuery,
  SendMessage,
} from '../conversations';
import { EnquiryProjectShare } from '../enquiry-project-share';
import { z } from '../zod';

interface Helpers {
  error: (description: string) => ResponseConfig;
  requestIdHeader: Record<string, { schema: { type: 'string' }; description: string }>;
}

/**
 * P9 conversations and P12 call links (08 §2.11; P9-PLAN §5). Every route needs a member
 * session; non-participants get 404, never 403. The routes are built in phases 4.2 and 4.3 of
 * PART-4; until then they answer 404.
 */
export function registerConversations(
  registry: OpenAPIRegistry,
  { error, requestIdHeader }: Helpers,
) {
  const list = registry.register('ConversationList', ConversationList);
  const detail = registry.register('ConversationDetail', ConversationDetail);
  const created = registry.register('ConversationCreated', ConversationCreated);
  const message = registry.register('Message', Message);
  const messages = registry.register('MessageList', MessageList);

  const tags = ['Conversations'];
  const session = [{ session: [] }];
  const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
  const ok = (description: string, schema: z.ZodType) => ({
    description,
    headers: requestIdHeader,
    ...json(schema),
  });
  const idempotency = z.object({ 'idempotency-key': z.uuid() });
  const params = z.object({ id: z.uuid() });

  registry.registerPath({
    method: 'post',
    path: '/conversations',
    operationId: 'createConversation',
    summary: 'Start an enquiry, or add to the open conversation with this professional (M-03)',
    tags,
    security: session,
    request: { headers: idempotency, body: json(CreateConversation) },
    responses: {
      200: ok('Appended to the open conversation of the pair', created),
      201: ok('A new or reopened conversation', created),
      400: error('VALIDATION_FAILED (first message too short or long, file_ids not empty)'),
      401: error('Signed out'),
      403: error('ROLE_REQUIRED (professional role active) or ACCOUNT_SUSPENDED'),
      404: error('Unknown professional'),
      409: error('CONVERSATION_CLOSED (declined inside the wait, or closed)'),
      422: error('PRO_NOT_ACCEPTING, SELF_TARGET or IDEMPOTENCY_KEY_REUSED'),
      429: error('ENQUIRY_LIMIT (L-18, rolling 24 hours) or RATE_LIMITED (L-20)'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/conversations',
    operationId: 'listConversations',
    summary: 'The inbox for the active role (M-01)',
    tags,
    security: session,
    request: { query: ConversationsQuery },
    responses: {
      200: ok('One page, newest activity first (New enquiries: oldest first)', list),
      400: error(
        'VALIDATION_FAILED (filter new for a homeowner, filter consultations) or INVALID_CURSOR',
      ),
      401: error('Signed out'),
      429: error('Rate limited (L-29)'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/conversations/{id}',
    operationId: 'getConversation',
    summary: 'One conversation for a participant (M-02)',
    tags,
    security: session,
    request: { params },
    responses: {
      200: ok('The conversation', detail),
      401: error('Signed out'),
      403: error('ROLE_REQUIRED (the other role is active)'),
      404: error('Not found or not a participant'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/conversations/{id}/project-shares/{shareId}',
    operationId: 'getEnquiryProjectShare',
    summary: 'What the homeowner shared from a project with this enquiry (P2.5, screen 087)',
    tags,
    security: session,
    request: { params: z.object({ id: z.uuid(), shareId: z.uuid() }) },
    responses: {
      200: ok(
        'The project name, the brief snapshot, and each board or plan with whether it still opens',
        registry.register('EnquiryProjectShare', EnquiryProjectShare),
      ),
      401: error('Signed out'),
      404: error('Not a participant, no such share, or features.enquiry_project_share is off'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/conversations/{id}/messages',
    operationId: 'listMessages',
    summary: 'History by cursor, or a poll by since (M-02)',
    tags,
    security: session,
    request: { params, query: MessagesQuery },
    responses: {
      200: ok(
        'Messages oldest first within the page, with server_time for the next poll',
        messages,
      ),
      400: error('VALIDATION_FAILED (cursor and since together) or INVALID_CURSOR'),
      401: error('Signed out'),
      403: error('ROLE_REQUIRED'),
      404: error('Not found or not a participant'),
      429: error('Rate limited (L-19)'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/conversations/{id}/messages',
    operationId: 'sendMessage',
    summary: 'Send a text message, or a call link (professional only, P12)',
    tags,
    security: session,
    request: { params, body: json(SendMessage) },
    responses: {
      201: {
        ...ok('Stored; a replay of the same client_msg_id returns the original', message),
        headers: {
          ...requestIdHeader,
          'Idempotent-Replayed': {
            schema: { type: 'string' as const },
            description: 'true when the client_msg_id was seen before',
          },
        },
      },
      400: error('VALIDATION_FAILED'),
      401: error('Signed out'),
      403: error(
        'ROLE_REQUIRED (wrong role, or a homeowner sending a call link), ACCOUNT_SUSPENDED or BLOCKED',
      ),
      404: error('Not found or not a participant'),
      409: error('CONVERSATION_CLOSED (declined, closed or counterpart unavailable)'),
      422: error('CALL_LINK_INVALID with details.rule'),
      429: error('RATE_LIMITED (L-20), with Retry-After'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/conversations/{id}/read',
    operationId: 'markConversationRead',
    summary: "Move the caller's read marker forward",
    tags,
    security: session,
    request: { params, body: json(MarkRead) },
    responses: {
      204: { description: 'Marked', headers: requestIdHeader },
      401: error('Signed out'),
      404: error('Not found or not a participant'),
      422: error('VALIDATION_FAILED (a message of another conversation)'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/conversations/{id}/decline',
    operationId: 'declineEnquiry',
    summary: 'Decline a new enquiry with a reason (professional)',
    tags,
    security: session,
    request: { params, body: json(DeclineEnquiry) },
    responses: {
      200: ok('Declined; the conversation is read-only', detail),
      400: error('VALIDATION_FAILED (a note is required for other)'),
      401: error('Signed out'),
      403: error('ROLE_REQUIRED'),
      404: error('Not found or not a participant'),
      409: error('DECLINE_NOT_ALLOWED with details.current_status'),
    },
  });
}
