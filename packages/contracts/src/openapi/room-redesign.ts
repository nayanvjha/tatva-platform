import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import {
  CreateRoomRedesign,
  ReviseRoomRedesign,
  RoomRedesign,
  RoomRedesignList,
  RoomRedesignListQuery,
  SaveRoomRedesign,
} from '../room-redesign';
import {
  RedesignProducts,
  RedesignShortlist,
  RedesignShortlistQuery,
} from '../room-redesign-products';
import { z } from '../zod';

interface Helpers {
  error: (description: string) => ResponseConfig;
  requestIdHeader: Record<string, { schema: { type: 'string' }; description: string }>;
}

/**
 * EC-009 AI room redesign (home design ecosystem Prompt 009). Homeowners only, behind `ai_redesign`
 * (404 while off). Without a provider key a start answers 503 `AI_DISABLED` `not_set_up` and nothing
 * is written (D-EC-02). Every redesign is tied to a design project and its version (D-EC-0901).
 */
export function registerRoomRedesign(
  registry: OpenAPIRegistry,
  { error, requestIdHeader }: Helpers,
) {
  const redesign = registry.register('RoomRedesign', RoomRedesign);
  const list = registry.register('RoomRedesignList', RoomRedesignList);
  const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
  const ok = (description: string, schema: z.ZodType) => ({
    description,
    headers: requestIdHeader,
    ...json(schema),
  });
  const member: Record<string, string[]>[] = [{ session: [] }];
  const runId = z.object({ runId: z.uuid() });
  const starting = {
    401: error('Signed out'),
    403: error('FORBIDDEN (not a homeowner), AI_CONSENT_REQUIRED'),
    404: error('NOT_FOUND (not yours, or redesign is off)'),
    409: error('AI_RUN_IN_PROGRESS'),
    400: error('VALIDATION_FAILED (unknown style, markup, not a variation of this redesign)'),
    429: error('RATE_LIMITED, AI_LIMIT_REACHED'),
    503: error('AI_DISABLED (switched off, paused, or not_set_up without a provider key)'),
  };

  registry.registerPath({
    method: 'post',
    path: '/rooms/redesigns',
    operationId: 'createRoomRedesign',
    summary: "Redesign a saved room's main view in up to 4 variations (EC-009)",
    tags: ['Rooms'],
    security: member,
    request: { body: json(CreateRoomRedesign) },
    responses: {
      202: ok('Queued (or replayed within the dedupe window); poll it until it ends', redesign),
      ...starting,
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/rooms/redesigns',
    operationId: 'listRoomRedesigns',
    summary: 'My redesigns, newest first, optionally of one design project (EC-009)',
    tags: ['Rooms'],
    security: member,
    request: { query: RoomRedesignListQuery },
    responses: {
      200: ok('Up to 50 redesigns', list),
      401: error('Signed out'),
      404: error('NOT_FOUND (redesign is off)'),
      429: error('RATE_LIMITED'),
    },
  });
  // EC-010 (0.109.0): product-aware redesign. Behind `product_matching` (404 while off).
  registry.registerPath({
    method: 'get',
    path: '/rooms/redesigns/shortlist',
    operationId: 'getRedesignShortlist',
    summary:
      'Real catalogue products for a saved room before a redesign is made (EC-010, EC-R-05b)',
    tags: ['Rooms'],
    security: member,
    request: { query: RedesignShortlistQuery },
    responses: {
      200: ok(
        'Up to 4 approved, permitted products with a photo per category; no price',
        registry.register('RedesignShortlist', RedesignShortlist),
      ),
      400: error('VALIDATION_FAILED (unknown style)'),
      401: error('Signed out'),
      403: error('FORBIDDEN (not a homeowner)'),
      404: error('NOT_FOUND (not your saved room, or product matching is off)'),
      429: error('RATE_LIMITED'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/rooms/redesigns/{runId}/products',
    operationId: 'getRedesignProducts',
    summary:
      'Products in a redesign, each labelled exact, similar, Tatva AI approximation or concept (EC-010)',
    tags: ['Rooms'],
    security: member,
    request: { params: runId },
    responses: {
      200: ok(
        'The lines; exact only when the product photo was an input to this run; no price or total',
        registry.register('RedesignProducts', RedesignProducts),
      ),
      401: error('Signed out'),
      404: error('AI_RUN_NOT_FOUND, NOT_FOUND (no products were matched, or matching is off)'),
      429: error('RATE_LIMITED'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/rooms/redesigns/{runId}',
    operationId: 'getRoomRedesign',
    summary: 'One redesign with its run, variations, request and project (EC-009)',
    tags: ['Rooms'],
    security: member,
    request: { params: runId },
    responses: {
      200: ok('The redesign', redesign),
      401: error('Signed out'),
      404: error('AI_RUN_NOT_FOUND, NOT_FOUND (redesign is off)'),
      429: error('RATE_LIMITED'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/rooms/redesigns/{runId}/revise',
    operationId: 'reviseRoomRedesign',
    summary: 'Continue from one variation, the whole picture or one part of it (EC-009)',
    tags: ['Rooms'],
    security: member,
    request: { params: runId, body: json(ReviseRoomRedesign) },
    responses: {
      202: ok('The new redesign, a child run of this one', redesign),
      ...starting,
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/rooms/redesigns/{runId}/save',
    operationId: 'saveRoomRedesign',
    summary: 'Keep one variation in the design project (EC-009)',
    tags: ['Rooms'],
    security: member,
    request: { params: runId, body: json(SaveRoomRedesign) },
    responses: {
      200: ok('The redesign with the kept variation', redesign),
      401: error('Signed out'),
      404: error('AI_RUN_NOT_FOUND, NOT_FOUND (redesign is off)'),
      400: error('VALIDATION_FAILED (not a variation of this redesign)'),
      429: error('RATE_LIMITED'),
    },
  });
}
