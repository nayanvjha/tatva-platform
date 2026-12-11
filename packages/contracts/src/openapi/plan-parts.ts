import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import {
  ApplyPartCommands,
  ApplyPartCommandsResult,
  ApprovePartProposal,
  RejectPartProposal,
  GeometryJob,
  GeometryJobList,
  GeometryJobRequest,
  GeometryJobsQuery,
  PartCheckReport,
  PartChecksRequest,
  PartPreviewQuery,
  PartProposalRequest,
  PartProposalResult,
  PartsQuery,
  PartsView,
} from '../plan-parts';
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

  // AHS-P02.8: the part checks of named pieces of one version (behind `part_model`).
  registry.registerPath({
    method: 'post',
    path: '/plans/{id}/parts/checks',
    operationId: 'checkPlanParts',
    summary:
      'Run the part checks (spec rules, the preview inspection when a preview of the same spec is built, and the plan checks) on named pieces of one version (any reader). Synchronous, no Tatva AI call, nothing written. A pass never means strong, stable or buildable',
    tags,
    security: session,
    request: { params: id, body: { required: true, ...json(PartChecksRequest) } },
    responses: {
      200: ok('The check report', registry.register('PartCheckReport', PartCheckReport)),
      400: error('VALIDATION_FAILED'),
      ...common,
    },
  });

  // AHS-P02.6: approve or reject a stored Tatva AI part proposal (behind `part_model`).
  const pid = z.object({ id: z.uuid(), pid: z.uuid() });
  registry.registerPath({
    method: 'post',
    path: '/plans/{id}/parts/proposals/{pid}/approve',
    operationId: 'approvePlanPartProposal',
    summary:
      "Accept the caller's own Tatva AI part proposal as one new plan version (owner or editor; Idempotency-Key required). Recorded on the run, never as a formal approval",
    tags,
    security: session,
    request: { params: pid, body: { required: true, ...json(ApprovePartProposal) } },
    responses: {
      200: ok('The new version', ApplyPartCommandsResult),
      400: error('IDEMPOTENCY_KEY_REQUIRED or VALIDATION_FAILED'),
      403: error('FORBIDDEN (a viewer or commenter of the plan)'),
      409: error(
        'DESIGN_VERSION_CONFLICT (the base version is not current), PART_PROPOSAL_EXPIRED (expired, already reviewed, or no longer the spec it showed), PART_CHECKS_FAILED (the built preview of the proposal failed a layer 2 part check; details.finding_ids), PLAN_LOCKED, IDEMPOTENCY_KEY_REUSED or IDEMPOTENCY_IN_PROGRESS',
      ),
      422: error('PART_SPEC_INVALID (details `{ rule, param }`)'),
      ...common,
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/plans/{id}/parts/proposals/{pid}/reject',
    operationId: 'rejectPlanPartProposal',
    summary:
      "Turn down the caller's own Tatva AI part proposal, with an optional reason kept for evaluation (owner or editor)",
    tags,
    security: session,
    request: { params: pid, body: { required: true, ...json(RejectPartProposal) } },
    responses: {
      204: { description: 'Recorded', headers: requestIdHeader },
      400: error('VALIDATION_FAILED'),
      403: error('FORBIDDEN (a viewer or commenter of the plan)'),
      409: error('PART_PROPOSAL_EXPIRED (already reviewed)'),
      ...common,
    },
  });

  // AHS-P02.4: geometry previews (behind `part_model`).
  const job = registry.register('GeometryJob', GeometryJob);
  const jid = z.object({ id: z.uuid(), jid: z.uuid() });
  registry.registerPath({
    method: 'post',
    path: '/plans/{id}/geometry-jobs',
    operationId: 'createPlanGeometryJob',
    summary:
      "Build the 3D preview of one piece's stored part spec at a version, or of the caller's own unexpired Tatva AI proposal (`proposal_id`) (202 queued; 200 when a built preview of the same spec answers). The body never carries a spec or a program",
    tags,
    security: session,
    request: { params: id, body: { required: true, ...json(GeometryJobRequest) } },
    responses: {
      200: ok('A built preview of the same spec', job),
      202: ok('Queued, or attached to a run already queued', job),
      400: error('VALIDATION_FAILED'),
      403: error('FORBIDDEN (a viewer or commenter, unless this piece already has the preview)'),
      409: error('EXPIRED (the proposal can no longer be previewed)'),
      503: error(
        'AI_DISABLED (a new run is refused: kill switch, monthly envelope, `geom_eval` paused, or `part_model` paused for a proposal)',
      ),
      ...common,
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/plans/{id}/geometry-jobs',
    operationId: 'listPlanGeometryJobs',
    summary: "A plan's geometry jobs, newest first, 20 a page (any reader)",
    tags,
    security: session,
    request: { params: id, query: GeometryJobsQuery },
    responses: {
      200: ok('One page', GeometryJobList),
      400: error('VALIDATION_FAILED (a cursor that does not parse)'),
      ...common,
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/plans/{id}/geometry-jobs/{jid}',
    operationId: 'getPlanGeometryJob',
    summary: 'One geometry job (poll target, any reader)',
    tags,
    security: session,
    request: { params: jid },
    responses: { 200: ok('The job', job), ...common },
  });
  registry.registerPath({
    method: 'delete',
    path: '/plans/{id}/geometry-jobs/{jid}',
    operationId: 'cancelPlanGeometryJob',
    summary: 'Ask the worker to stop a queued or running job (owner or editor)',
    tags,
    security: session,
    request: { params: jid },
    responses: {
      202: ok('The cancel is requested', job),
      403: error('FORBIDDEN (a viewer or commenter)'),
      409: error('AI_RUN_NOT_CANCELLABLE (the job has ended)'),
      ...common,
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/plans/{id}/parts/{objectId}/preview.glb',
    operationId: 'getPlanPartPreview',
    summary:
      "The newest built 3D preview (GLB) of one piece at a version, or of the caller's own Tatva AI proposal (`proposal_id`): a 302 to a 5-minute signed link (any reader; a proposal's preview, its author only)",
    tags,
    security: session,
    request: {
      params: z.object({ id: z.uuid(), objectId: z.string().regex(/^[a-z0-9_-]{1,40}$/) }),
      query: PartPreviewQuery,
    },
    responses: {
      302: { description: 'Redirect to a 5-minute signed link to the GLB' },
      ...common,
    },
  });

  // AHS-P02.7 part B: Tatva AI part proposals (also behind `ai.capabilities.part_model`).
  const result = registry.register('PartProposalResult', PartProposalResult);
  registry.registerPath({
    method: 'post',
    path: '/plans/{id}/parts/proposals',
    operationId: 'proposePlanParts',
    summary:
      "Tatva AI proposes a part model or a params edit for one piece from the person's words; code builds the parts on a copy and nothing is applied (owner or editor; Idempotency-Key required)",
    tags,
    security: session,
    request: { params: id, body: { required: true, ...json(PartProposalRequest) } },
    responses: {
      201: ok('A proposal, a question or a placement route, stored under its run id', result),
      400: error('IDEMPOTENCY_KEY_REQUIRED or VALIDATION_FAILED'),
      403: error('FORBIDDEN (a viewer or commenter of the plan) or AI_CONSENT_REQUIRED'),
      409: error(
        'DESIGN_VERSION_CONFLICT (the base version is not current), AI_RUN_IN_PROGRESS, IDEMPOTENCY_KEY_REUSED or IDEMPOTENCY_IN_PROGRESS',
      ),
      503: error('AI_DISABLED (ai.capabilities.part_model off, no route, or paused)'),
      ...common,
      429: error('RATE_LIMITED or AI_LIMIT_REACHED'),
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/plans/{id}/parts/proposals/{pid}',
    operationId: 'getPlanPartProposal',
    summary: "The caller's own stored proposal answer for this plan",
    tags,
    security: session,
    request: { params: z.object({ id: z.uuid(), pid: z.uuid() }) },
    responses: {
      200: ok('The stored answer (an expired proposal is returned with its expires_at)', result),
      ...common,
    },
  });
}
