import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import { CreateA3Set, CreatePartExport, PlanExport } from '../plan-export';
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
  registry.registerPath({
    method: 'post',
    path: '/plans/{id}/exports/part',
    operationId: 'createPlanPartExport',
    summary:
      'Queue one piece\'s export: its 3D preview as a GLB with one node per part (part_glb, "Geometry preview, not manufacturing-ready"), or the same checked geometry as a STEP draft (step_draft, "Draft solid, not engineering-approved"), which is built but not offered: refused with INVALID_STATE step_not_offered until the founder decides D-AHS-02',
    tags: ['Plans'],
    security: [{ session: [] }],
    request: {
      params: z.object({ id: z.uuid() }),
      body: { required: true, ...json(CreatePartExport) },
    },
    responses: {
      200: {
        description: 'The active export of this piece',
        headers: requestIdHeader,
        ...json(planExport),
      },
      201: { description: 'A new piece export', headers: requestIdHeader, ...json(planExport) },
      400: error('VALIDATION_FAILED'),
      401: error('UNAUTHENTICATED'),
      403: error('FORBIDDEN (a step_draft, once offered, needs a commenter, editor or owner)'),
      404: error(
        'NOT_FOUND (no such plan, version or piece with a part spec, or part_model is off)',
      ),
      409: error(
        'EXPORT_NOT_READY (no finished 3D preview yet, or another piece is exporting) or INVALID_STATE (step_not_offered: a step_draft while STEP is not offered, D-AHS-02)',
      ),
      422: error('GEOMETRY_FAILED (the preview failed its geometry checks)'),
      429: error('RATE_LIMITED'),
    },
  });
}
