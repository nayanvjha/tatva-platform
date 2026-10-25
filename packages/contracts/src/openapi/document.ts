import { OpenAPIRegistry, OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import { ErrorEnvelope } from '../envelope';
import { AppStatus, HealthLive, HealthReady } from '../platform';
import { registerConversations } from './conversations';
import { registerDiscovery } from './discovery';
import { registerNotifications } from './notifications';
import { registerPortfolio } from './portfolio';
import { registerSafety } from './safety';
import { registerVerification } from './verification';

/**
 * The OpenAPI 3.1 document is generated from the same zod schemas the API validates with
 * (08 §1.19), so contract and validator cannot drift. It is a build artefact for review and
 * the CI contract diff; it is never served on the public host.
 */
export function buildOpenApiDocument(version = '0.1.0') {
  const registry = new OpenAPIRegistry();
  const errorEnvelope = registry.register('ErrorEnvelope', ErrorEnvelope);
  const appStatus = registry.register('AppStatus', AppStatus);

  const requestIdHeader = {
    'X-Request-Id': { schema: { type: 'string' as const }, description: 'Correlation id' },
  };
  const error = (description: string) => ({
    description,
    headers: requestIdHeader,
    content: { 'application/json': { schema: errorEnvelope } },
  });

  registry.registerPath({
    method: 'get',
    path: '/app/status',
    operationId: 'getAppStatus',
    summary: 'Maintenance state and server time (never blocked by maintenance)',
    tags: ['App'],
    security: [],
    responses: {
      200: {
        description: 'OK',
        headers: requestIdHeader,
        content: { 'application/json': { schema: appStatus } },
      },
      429: error('Rate limited (L-30)'),
      500: error('Internal error'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/health',
    operationId: 'getHealth',
    summary: 'Liveness probe',
    tags: ['Operations'],
    security: [],
    responses: {
      200: { description: 'Alive', content: { 'application/json': { schema: HealthLive } } },
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/health/ready',
    operationId: 'getReadiness',
    summary: 'Readiness probe (database and Valkey)',
    tags: ['Operations'],
    security: [],
    responses: {
      200: { description: 'Ready', content: { 'application/json': { schema: HealthReady } } },
      503: { description: 'Not ready', content: { 'application/json': { schema: HealthReady } } },
    },
  });

  registerPortfolio(registry, { error, requestIdHeader });
  registerVerification(registry, { error, requestIdHeader });
  registerDiscovery(registry, { error, requestIdHeader });
  registerConversations(registry, { error, requestIdHeader });
  registerSafety(registry, { error, requestIdHeader });
  registerNotifications(registry, { error, requestIdHeader });

  return new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: '3.1.0',
    info: { title: 'Tatva API', version },
    servers: [{ url: '/api/v1' }],
  });
}
