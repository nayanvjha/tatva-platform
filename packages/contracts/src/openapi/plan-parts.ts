import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import { ApplyPartCommands, ApplyPartCommandsResult, PartsQuery, PartsView } from '../plan-parts';
import { z } from '../zod';

interface Helpers {
  error: (description: string) => ResponseConfig;
  requestIdHeader: Record<string, { schema: { type: 'string' }; description: string }>;
}

/** AHS-P02.5 part B: the furniture part model of a plan (behind `part_model`). */
export function registerPlanParts(registry: OpenAPIRegistry, { error, requestIdHeader }: Helpers) {
  const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
  const ok = (description: string, schema: z.ZodType) => ({
    description,
    headers: requestIdHeader,
    ...json(schema),
  });
  const id = z.object({ id: z.uuid() });
  const session = [{ session: [] }];
  const tags = ['Plans'];
  const common = {
    401: error('UNAUTHENTICATED'),
    404: error('NOT_FOUND (no such plan, version or piece, no access, or the switch is off)'),
    429: error('RATE_LIMITED'),
  };

  registry.registerPath({
    method: 'get',
    path: '/plans/{id}/parts',
    operationId: 'getPlanParts',
    summary: 'The pieces of a plan version that carry a part spec (any reader)',
    tags,
    security: session,
    request: { params: id, query: PartsQuery },
    responses: {
      200: ok('The part specs of the version', registry.register('PartsView', PartsView)),
      ...common,
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/plans/{id}/parts/apply',
    operationId: 'applyPlanPartCommands',
    summary:
      'Apply up to 20 part commands (set_part_spec, edit_part_params, set_part_finish, clear_part_spec, set_part_dimension) or piece transforms (move_furniture, rotate_furniture) to one piece as one new plan version, answered with the part-by-part difference (owner or editor; Idempotency-Key required)',
    tags,
    security: session,
    request: { params: id, body: { required: true, ...json(ApplyPartCommands) } },
    responses: {
      200: ok('The new version', ApplyPartCommandsResult),
      400: error('IDEMPOTENCY_KEY_REQUIRED or VALIDATION_FAILED'),
      403: error('FORBIDDEN (a viewer or commenter of the plan)'),
      409: error(
        'DESIGN_VERSION_CONFLICT (the base version is not current), PLAN_LOCKED, IDEMPOTENCY_KEY_REUSED or IDEMPOTENCY_IN_PROGRESS',
      ),
      422: error(
        'PART_SPEC_INVALID (details `{ rule, param }`; adding, resizing or removing a piece answers rule `part.route_placement`; a part size with no single driving param answers `part.no_driving_param`)',
      ),
      ...common,
    },
  });
}
