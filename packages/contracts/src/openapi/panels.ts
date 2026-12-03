import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import { PanelsQuery, PanelsView, SavePanels } from '../panels';
import { z } from '../zod';

interface Helpers {
  error: (description: string) => ResponseConfig;
  requestIdHeader: Record<string, { schema: { type: 'string' }; description: string }>;
}

/** Scenario 2 W3.05: wall panel designs of a plan. */
export function registerPanels(registry: OpenAPIRegistry, { error, requestIdHeader }: Helpers) {
  const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
  const view = registry.register('PanelsView', PanelsView);
  const id = z.object({ id: z.uuid() });
  const session = [{ session: [] }];
  const tags = ['Plans'];
  const common = {
    401: error('UNAUTHENTICATED'),
    404: error('NOT_FOUND (no such plan, version or design, no access, or the switch is off)'),
    429: error('RATE_LIMITED'),
  };
  registry.registerPath({
    method: 'get',
    path: '/plans/{id}/panels',
    operationId: 'getPlanPanels',
    summary: 'Wall panel designs with their pieces, schedule and findings',
    tags,
    security: session,
    request: { params: id, query: PanelsQuery },
    responses: {
      200: { description: 'The panels of the version', headers: requestIdHeader, ...json(view) },
      ...common,
    },
  });
  registry.registerPath({
    method: 'put',
    path: '/plans/{id}/panels',
    operationId: 'putPlanPanels',
    summary: 'Replace every wall panel design; saved as a new plan version',
    tags,
    security: session,
    request: { params: id, body: { required: true, ...json(SavePanels) } },
    responses: {
      200: {
        description: 'The panels of the new version',
        headers: requestIdHeader,
        ...json(view),
      },
      400: error('VALIDATION_FAILED'),
      403: error('FORBIDDEN (a viewer or commenter of the plan)'),
      409: error('DESIGN_VERSION_CONFLICT (the base version is not current) or PLAN_LOCKED'),
      422: error('PANELS_INVALID (past the wall end or the floor height, or overlapping)'),
      ...common,
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/plans/{id}/panels/{panelId}/profile.dxf',
    operationId: 'planPanelProfileDxf',
    summary: 'The DXF profile of one design (layout outline and section, mm, no toolpaths)',
    tags,
    security: session,
    request: { params: z.object({ id: z.uuid(), panelId: z.string() }), query: PanelsQuery },
    responses: {
      200: {
        description: 'The DXF file',
        headers: requestIdHeader,
        content: { 'application/dxf': { schema: { type: 'string' } } },
      },
      ...common,
    },
  });
}
