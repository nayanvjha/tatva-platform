import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import { CanvasFeedList, CanvasFeedQuery } from '../canvas-feed';
import type { z } from '../zod';

interface Helpers {
  error: (description: string) => ResponseConfig;
  requestIdHeader: Record<string, { schema: { type: 'string' }; description: string }>;
}

/**
 * The one Canvas feed (Track C Part 2, D-TC-09). Guests and members read; 404 unless both
 * `features.canvas` and `features.studio` are on. Order, page size and cursor keys are the Ideas
 * feed's; a cursor from `GET /ideas` is refused here and the reverse.
 */
export function registerCanvasFeed(registry: OpenAPIRegistry, { error, requestIdHeader }: Helpers) {
  const list = registry.register('CanvasFeedList', CanvasFeedList);
  const ok = (description: string, schema: z.ZodType) => ({
    description,
    headers: requestIdHeader,
    content: { 'application/json': { schema } },
  });
  registry.registerPath({
    method: 'get',
    path: '/canvas/feed',
    operationId: 'listCanvasFeed',
    summary: 'Ideas and curated designs in one feed, in the published Ideas order (C-01)',
    tags: ['Canvas'],
    security: [{}, { session: [] }],
    request: { query: CanvasFeedQuery },
    responses: {
      200: ok('A page of ideas and designs', list),
      400: error('INVALID_CURSOR, VALIDATION_FAILED (an unknown studio_category)'),
      404: error('Canvas or Studio off'),
      429: error('RATE_LIMITED (guest 60 per minute per IP, member 300)'),
    },
  });
}
