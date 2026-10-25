import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import {
  BlockCreated,
  BlockedUserPage,
  BlocksQuery,
  CreateBlock,
  CreateReport,
  ReportCreated,
} from '../safety';
import { z } from '../zod';

interface Helpers {
  error: (description: string) => ResponseConfig;
  requestIdHeader: Record<string, { schema: { type: 'string' }; description: string }>;
}

/**
 * P10 blocks and reports (08 §2.13; P10-PLAN §5). Every route needs a member session. A target the
 * caller cannot see answers 404 with the same body as an unknown id. Built in phases 5.2 and 5.4
 * of PART-5; until then the routes answer 404.
 */
export function registerSafety(registry: OpenAPIRegistry, { error, requestIdHeader }: Helpers) {
  const created = registry.register('BlockCreated', BlockCreated);
  const page = registry.register('BlockedUserPage', BlockedUserPage);
  const report = registry.register('ReportCreated', ReportCreated);

  const tags = ['Safety'];
  const session = [{ session: [] }];
  const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
  const ok = (description: string, schema: z.ZodType) => ({
    description,
    headers: requestIdHeader,
    ...json(schema),
  });

  registry.registerPath({
    method: 'post',
    path: '/blocks',
    operationId: 'createBlock',
    summary: 'Block a member, both ways and silently (A-22, SAFETY-002)',
    tags,
    security: session,
    request: { body: json(CreateBlock) },
    responses: {
      201: ok('Blocked', created),
      400: error('VALIDATION_FAILED (not exactly one of user_id or professional_id)'),
      401: error('Signed out'),
      403: error('DELETION_PENDING'),
      404: error('Unknown, or not someone the caller can see'),
      409: error('BLOCK_EXISTS (the app shows it as success)'),
      422: error('SELF_TARGET'),
      429: error('RATE_LIMITED (L-23, blocks_per_day)'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/blocks',
    operationId: 'listBlocks',
    summary: "The caller's own blocks, newest first (A-09 Blocked people, SAFETY-004)",
    tags,
    security: session,
    request: { query: BlocksQuery },
    responses: {
      200: ok('A page of blocked members', page),
      400: error('VALIDATION_FAILED or INVALID_CURSOR'),
      401: error('Signed out'),
      429: error('Rate limited (L-29)'),
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/blocks/{userId}',
    operationId: 'removeBlock',
    summary: "Remove the caller's own block (SAFETY-004)",
    tags,
    security: session,
    request: { params: z.object({ userId: z.uuid() }) },
    responses: {
      204: { description: 'Unblocked', headers: requestIdHeader },
      401: error('Signed out'),
      403: error('DELETION_PENDING'),
      404: error('The caller has no block on this member'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/reports',
    operationId: 'createReport',
    summary: 'Report a person, message, project or photo (A-22, SAFETY-005)',
    tags,
    security: session,
    request: { headers: z.object({ 'idempotency-key': z.uuid() }), body: json(CreateReport) },
    responses: {
      201: ok('Reported; three distinct reporters hold the content pending review', report),
      400: error(
        'VALIDATION_FAILED (note rules, context, target shape) or IDEMPOTENCY_KEY_REQUIRED',
      ),
      401: error('Signed out'),
      403: error('ACCOUNT_SUSPENDED or DELETION_PENDING'),
      404: error('Unknown, or not something the caller can see'),
      409: error('REPORT_EXISTS (details.report_id) or IDEMPOTENCY_IN_PROGRESS'),
      422: error('SELF_TARGET or IDEMPOTENCY_KEY_REUSED'),
      429: error('RATE_LIMITED (L-24, reports_per_day)'),
    },
  });
}
