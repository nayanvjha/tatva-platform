import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import { CommunityStatus } from '../community';
import { LibraryStatus } from '../library';
import type { z } from '../zod';

interface Helpers {
  error: (description: string) => ResponseConfig;
  requestIdHeader: Record<string, { schema: { type: 'string' }; description: string }>;
}

/**
 * Design Studio community, Phase 1 skeleton (D-TC-31): the member status route, which never 404s,
 * and the staff library status route. Booleans only.
 */
export function registerCommunity(registry: OpenAPIRegistry, { error, requestIdHeader }: Helpers) {
  const community = registry.register('CommunityStatus', CommunityStatus);
  const library = registry.register('LibraryStatus', LibraryStatus);
  const ok = (description: string, schema: z.ZodType) => ({
    description,
    headers: requestIdHeader,
    content: { 'application/json': { schema } },
  });

  registry.registerPath({
    method: 'get',
    path: '/community/status',
    operationId: 'getCommunityStatus',
    summary: 'The community switches: community, For you and web Studio (kept apart from AppFlags)',
    tags: ['Community'],
    security: [{}, { session: [] }],
    responses: { 200: ok('The switches', community), 429: error('RATE_LIMITED') },
  });

  registry.registerPath({
    method: 'get',
    path: '/admin/studio/library/status',
    operationId: 'adminGetLibraryStatus',
    summary: 'The switches the content library console depends on (ops, support, super_admin)',
    tags: ['Admin Studio'],
    security: [{ staffSession: [] }],
    responses: {
      200: ok('The switches', library),
      401: error('No staff session, or it ended'),
      403: error('STAFF_ROLE_REQUIRED'),
    },
  });
}
