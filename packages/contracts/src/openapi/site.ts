import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import { AppLimits } from '../site';

interface Helpers {
  error: (description: string) => ResponseConfig;
  requestIdHeader: Record<string, { schema: { type: 'string' }; description: string }>;
}

/**
 * G-04 website: the public AI limits the pricing page states (`docs/05_WEBSITE.md` 4.12). Read from
 * the `ai.limits` setting at request time; nothing personal, no sign-in.
 */
export function registerSite(registry: OpenAPIRegistry, { error, requestIdHeader }: Helpers) {
  registry.registerPath({
    method: 'get',
    path: '/app/limits',
    operationId: 'getAppLimits',
    summary: 'Public Tatva AI limits per member for the pricing page (G-04); never a price',
    tags: ['App'],
    security: [],
    responses: {
      200: {
        description: 'OK',
        headers: requestIdHeader,
        content: { 'application/json': { schema: registry.register('AppLimits', AppLimits) } },
      },
      429: error('RATE_LIMITED (app.limits, 60 per minute per address)'),
    },
  });
}
