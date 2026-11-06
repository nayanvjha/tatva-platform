import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import { CommunityStatus, HideResult, Interests, PutInterests } from '../community';
import { LibraryStatus } from '../library';
import { z } from '../zod';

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

  // TC-6a member controls (D-TC-93 to D-TC-96). 404 COMMUNITY_DISABLED while `features.community` is off.
  const hidden = registry.register('HideResult', HideResult);
  const interests = registry.register('Interests', Interests);
  const session = [{ session: [] }];
  const params = z.object({ id: z.uuid() });
  const hideResponses = {
    200: ok('The resulting state', hidden),
    401: error('Signed out'),
    404: error('COMMUNITY_DISABLED, or an item the caller cannot see'),
    429: error('RATE_LIMITED'),
  };
  for (const [kind, base, what] of [
    ['Design', '/studio/designs/{id}/hide', 'a Studio design (idea or library)'],
    ['Idea', '/ideas/{id}/hide', 'an idea'],
  ] as const) {
    registry.registerPath({
      method: 'post',
      path: base,
      operationId: `hide${kind}`,
      summary: `"Not for me": hide ${what} from the caller's own discovery reads; idempotent`,
      tags: ['Community'],
      security: session,
      request: { params },
      responses: hideResponses,
    });
    registry.registerPath({
      method: 'delete',
      path: base,
      operationId: `unhide${kind}`,
      summary: `Undo "Not for me" on ${what}; a no-op when it was not hidden`,
      tags: ['Community'],
      security: session,
      request: { params },
      responses: hideResponses,
    });
  }
  registry.registerPath({
    method: 'get',
    path: '/me/interests',
    operationId: 'getInterests',
    summary:
      'Rooms, styles, materials and colour families the homeowner chose, with limits (ST-05)',
    tags: ['Community'],
    security: session,
    responses: {
      200: ok('The interests', interests),
      401: error('Signed out'),
      403: error('Not a homeowner'),
      404: error('COMMUNITY_DISABLED'),
    },
  });
  registry.registerPath({
    method: 'put',
    path: '/me/interests',
    operationId: 'putInterests',
    summary: 'Replace every interest axis in one transaction (ST-05)',
    tags: ['Community'],
    security: session,
    request: { body: { content: { 'application/json': { schema: PutInterests } } } },
    responses: {
      200: ok('The interests', interests),
      400: error('VALIDATION_FAILED'),
      401: error('Signed out'),
      403: error('Not a homeowner'),
      404: error('COMMUNITY_DISABLED'),
      422: error('INTERESTS_TOO_MANY or INTERESTS_UNKNOWN'),
    },
  });
}
