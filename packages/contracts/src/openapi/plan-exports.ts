import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import { CreateA3Set, PlanExport } from '../plan-export';
import { z } from '../zod';

interface Helpers {
  error: (description: string) => ResponseConfig;
  requestIdHeader: Record<string, { schema: { type: 'string' }; description: string }>;
}

/**
 * Scenario 2 W2.10: the combined A3 drawing set. It follows the per-kind route pattern of
 * `exports/sheets` (TATVA-ROADMAP/09 writes it as `POST /plans/:id/exports {kind: a3_set}`); the
 * export is read and removed through the existing `GET` and `DELETE /plans/:id/exports/:exportId`.
 */
export function registerPlanExports(
  registry: OpenAPIRegistry,
  { error, requestIdHeader }: Helpers,
) {
  const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
  const planExport = registry.register('PlanExport', PlanExport);
  registry.registerPath({
    method: 'post',
    path: '/plans/{id}/exports/a3-set',
    operationId: 'createPlanA3Set',
    summary:
      'Queue the combined A3 drawing set of a saved plan version (cover and index, plans, elevations, sections, ceiling plans, schedules)',
    tags: ['Plans'],
    security: [{ session: [] }],
    request: {
      params: z.object({ id: z.uuid() }),
      body: { required: true, ...json(CreateA3Set) },
    },
    responses: {
      200: { description: 'The active set export', headers: requestIdHeader, ...json(planExport) },
      201: { description: 'A new set export', headers: requestIdHeader, ...json(planExport) },
      400: error('VALIDATION_FAILED'),
      401: error('UNAUTHENTICATED'),
      403: error('FORBIDDEN (a viewer or commenter of the plan)'),
      404: error('NOT_FOUND (no such plan, or exports are switched off)'),
      409: error('PLAN_VERSION_NOT_FOUND'),
      422: error('A3_SET_EMPTY (nothing included) or ISSUE_NOT_FOR_VERSION'),
      429: error('RATE_LIMITED'),
    },
  });
}
