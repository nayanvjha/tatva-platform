import { OpenAPIRegistry, OpenApiGeneratorV31 } from '@asteasolutions/zod-to-openapi';
import { ErrorEnvelope } from '../envelope';
import { AppFlags, AppStatus, ServerVersion, HealthLive, HealthReady } from '../platform';
import { TagList } from '../taxonomy';
import { AdminFeatureStatus, AppFeatures } from '../feature-flags';
import { registerAdminOps } from './admin-ops';
import { registerBoards } from './boards';
import { registerConversations } from './conversations';
import { registerDesign } from './design';
import { registerDiscovery } from './discovery';
import { registerRoomRedesign } from './room-redesign';
import { registerRedesignVersions } from './redesign-versions';
import { registerRooms } from './rooms';
import { registerIdeas } from './ideas';
import { registerStudio } from './studio';
import { registerSharing } from './sharing';
import { registerSupplier } from './supplier';
import { registerCanvasFeed } from './canvas-feed';
import { registerStudioAdmin } from './studio-admin';
import { registerNotifications } from './notifications';
import { registerPortfolio } from './portfolio';
import { registerSafety } from './safety';
import { registerVerification } from './verification';
import { registerCommunity } from './community';
import { registerLibrary } from './library';
import { registerCatalogue } from './catalogue';
import { registerDesignAssets } from './design-assets';
import { registerPlanExports } from './plan-exports';
import { registerSpecification } from './specification';
import { registerCabinets } from './cabinets';
import { registerPlanParts } from './plan-parts';
import { registerPanels } from './panels';
import { registerPlanEstimate } from './plan-estimate';
import { registerProTools } from './pro-tools';
import { registerProjectRecord } from './project-record';
import { registerWorkspace } from './workspace';
import { registerWorkspaceSpatial } from './workspace-spatial';
import { registerSite } from './site';
import { registerCollections } from './collections';
import { registerProjects } from './projects';
import { registerImageEngine } from './image-engine';
import { registerCanvasCollab } from './canvas-collab';
import { registerCanvasDocuments } from './canvas-documents';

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
    path: '/app/flags',
    operationId: 'getAppFlags',
    summary: 'Amendment A area switches (MB-2); both false until a phase turns them on',
    tags: ['App'],
    security: [],
    responses: {
      200: {
        description: 'OK',
        headers: requestIdHeader,
        content: { 'application/json': { schema: registry.register('AppFlags', AppFlags) } },
      },
      429: error('Rate limited (L-30)'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/app/features',
    operationId: 'getAppFeatures',
    summary:
      'Every feature flag of the central registry (EC-003): on, off or not_set_up, and what is missing',
    tags: ['App'],
    security: [],
    responses: {
      200: {
        description: 'OK',
        headers: requestIdHeader,
        content: {
          'application/json': { schema: registry.register('AppFeatures', AppFeatures) },
        },
      },
      429: error('Rate limited (L-30)'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/admin/features',
    operationId: 'getAdminFeatures',
    summary:
      'Feature status (EC-A-01) and AI providers (EC-A-10): per flag defaults, state here, why, last change; keys as yes or no only',
    tags: ['Admin'],
    security: [{ staffSession: [] }],
    responses: {
      200: {
        description: 'OK',
        headers: requestIdHeader,
        content: {
          'application/json': {
            schema: registry.register('AdminFeatureStatus', AdminFeatureStatus),
          },
        },
      },
      401: error('Signed out'),
      429: error('Rate limited (L-30)'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/taxonomy/tags',
    operationId: 'getTaxonomyTags',
    summary: 'Active tags of the published vocabulary version (MB-2, 21/04 section 5)',
    tags: ['Taxonomy'],
    security: [],
    responses: {
      200: {
        description: 'OK',
        headers: requestIdHeader,
        content: { 'application/json': { schema: registry.register('TagList', TagList) } },
      },
      429: error('Rate limited (L-30)'),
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
    path: '/version',
    operationId: 'getVersion',
    summary: 'The commit the API runs and the newest applied migration (MVP-T11)',
    tags: ['Operations'],
    security: [],
    responses: {
      200: {
        description: 'Version',
        content: {
          'application/json': { schema: registry.register('ServerVersion', ServerVersion) },
        },
      },
      429: error('Rate limited (L-30)'),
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
  registerBoards(registry, { error, requestIdHeader });
  registerIdeas(registry, { error, requestIdHeader });
  registerRooms(registry, { error, requestIdHeader });
  registerRoomRedesign(registry, { error, requestIdHeader });
  registerRedesignVersions(registry, { error, requestIdHeader });
  registerSharing(registry, { error, requestIdHeader });
  registerAdminOps(registry, { error, requestIdHeader });
  registerStudio(registry, { error, requestIdHeader });
  registerCanvasFeed(registry, { error, requestIdHeader });
  registerStudioAdmin(registry, { error, requestIdHeader });
  registerDesign(registry, { error, requestIdHeader });
  registerCommunity(registry, { error, requestIdHeader });
  registerLibrary(registry, { error, requestIdHeader });
  registerCatalogue(registry, { error, requestIdHeader });
  registerSupplier(registry, { error, requestIdHeader });
  registerPlanEstimate(registry, { error, requestIdHeader });
  registerProTools(registry, { error, requestIdHeader });
  registerProjectRecord(registry, { error, requestIdHeader });
  registerWorkspace(registry, { error, requestIdHeader });
  registerSite(registry, { error, requestIdHeader });
  registerCollections(registry, { error, requestIdHeader });
  registerProjects(registry, { error, requestIdHeader });
  registerImageEngine(registry, { error, requestIdHeader });
  registerCanvasDocuments(registry, { error, requestIdHeader });
  registerCanvasCollab(registry, { error, requestIdHeader });
  registerWorkspaceSpatial(registry, { error, requestIdHeader });
  registerDesignAssets(registry, { error, requestIdHeader });
  registerPlanExports(registry, { error, requestIdHeader });
  registerSpecification(registry, { error, requestIdHeader });
  registerCabinets(registry, { error, requestIdHeader });
  registerPlanParts(registry, { error, requestIdHeader });
  registerPanels(registry, { error, requestIdHeader });

  return new OpenApiGeneratorV31(registry.definitions).generateDocument({
    openapi: '3.1.0',
    info: { title: 'Tatva API', version },
    servers: [{ url: '/api/v1' }],
  });
}
