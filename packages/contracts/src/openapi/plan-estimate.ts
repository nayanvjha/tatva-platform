import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import {
  AdminRateCard,
  AdminRateCardList,
  CreateRateCard,
  RateCardList,
  RateCardsQuery,
} from '../plan-estimate';
import { z } from '../zod';

interface Helpers {
  error: (description: string) => ResponseConfig;
  requestIdHeader: Record<string, { schema: { type: 'string' }; description: string }>;
}

/**
 * DS-058 run by BF-131 (0.101.0): rate cards. The member read answers 404 unless both
 * `features.plan_estimates` and `features.plan_estimates_display` are on (the second waits for the
 * publisher's written permission, D-DS-071). Staff routes take `X-Action-Reason` on every write and
 * write one audit row; a card is published by a different staff member from the one who entered it.
 * The plan estimate and quote routes sit with the plans routes, which are not in this document.
 */
export function registerPlanEstimate(
  registry: OpenAPIRegistry,
  { error, requestIdHeader }: Helpers,
) {
  const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
  const ok = (description: string, schema: z.ZodType) => ({
    description,
    headers: requestIdHeader,
    ...json(schema),
  });
  const list = registry.register('RateCardList', RateCardList);
  const adminList = registry.register('AdminRateCardList', AdminRateCardList);
  const adminCard = registry.register('AdminRateCard', AdminRateCard);
  const id = z.object({ id: z.uuid() });
  const staff = [{ staffSession: [] }];
  const tags = ['Admin Studio'];
  const read = { 401: error('No staff session, or it ended'), 429: error('Rate limited') };
  const write = {
    ...read,
    400: error('VALIDATION_FAILED (also a missing X-Action-Reason)'),
    403: error('STAFF_ROLE_REQUIRED or CSRF_REJECTED'),
    404: error('NOT_FOUND'),
  };
  const actionReason = z.object({ 'x-action-reason': z.string().min(1) });
  const base = '/admin/studio/rate-cards';

  registry.registerPath({
    method: 'get',
    path: '/rate-cards',
    operationId: 'listRateCards',
    summary: 'Published rate cards for a city, with source, city and dates (DS-058)',
    tags: ['Estimates'],
    security: [],
    request: { query: RateCardsQuery },
    responses: {
      200: ok('Published cards, newest first', list),
      400: error('VALIDATION_FAILED'),
      404: error('NOT_FOUND (estimates or their display are switched off)'),
      429: error('RATE_LIMITED'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: base,
    operationId: 'adminListRateCards',
    summary: 'Every rate card, draft, published and withdrawn (staff only)',
    tags,
    security: staff,
    responses: { 200: ok('The cards', adminList), ...read },
  });
  registry.registerPath({
    method: 'post',
    path: base,
    operationId: 'createRateCard',
    summary: 'Enter a draft rate card from a dated source, items as CSV; all or nothing',
    tags,
    security: staff,
    request: { headers: actionReason, body: json(CreateRateCard) },
    responses: {
      201: ok('The draft card', adminCard),
      422: error('RATE_CARD_INVALID (any bad row; details.rows)'),
      ...write,
    },
  });
  registry.registerPath({
    method: 'get',
    path: `${base}/{id}`,
    operationId: 'adminGetRateCard',
    summary: 'One rate card with its items (staff only)',
    tags,
    security: staff,
    request: { params: id },
    responses: { 200: ok('The card', adminCard), 404: error('NOT_FOUND'), ...read },
  });
  for (const action of ['publish', 'withdraw'] as const)
    registry.registerPath({
      method: 'post',
      path: `${base}/{id}/${action}`,
      operationId: action === 'publish' ? 'publishRateCard' : 'withdrawRateCard',
      summary:
        action === 'publish'
          ? 'Publish a draft card (a second staff member, not the one who entered it)'
          : 'Withdraw a published card (it is never edited; a correction is a new card)',
      tags,
      security: staff,
      request: { params: id, headers: actionReason },
      responses: {
        200: ok('The card', adminCard),
        409: error('RATE_CARD_STATE (details.reason state or same_staff)'),
        ...write,
      },
    });
}
