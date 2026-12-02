import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import {
  SpecColour,
  SpecColourIn,
  SpecColourList,
  SpecColourQuery,
  SpecificationLine,
  SpecificationLineIn,
  SpecificationList,
  SpecOptions,
  SpecOptionsQuery,
} from '../specification';
import { z } from '../zod';

interface Helpers {
  error: (description: string) => ResponseConfig;
  requestIdHeader: Record<string, { schema: { type: 'string' }; description: string }>;
}

/** Scenario 2 W3.01: exact product specification lines and the staff colour codes. */
export function registerSpecification(
  registry: OpenAPIRegistry,
  { error, requestIdHeader }: Helpers,
) {
  const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
  const ok = (description: string, schema: z.ZodType) => ({
    description,
    headers: requestIdHeader,
    ...json(schema),
  });
  const line = registry.register('SpecificationLine', SpecificationLine);
  const lines = registry.register('SpecificationList', SpecificationList);
  const colour = registry.register('SpecColour', SpecColour);
  const colours = registry.register('SpecColourList', SpecColourList);
  const id = z.object({ id: z.uuid() });
  const lineParams = z.object({ id: z.uuid(), lineId: z.uuid() });
  const session = [{ session: [] }];
  const tags = ['Plans'];
  const common = {
    401: error('UNAUTHENTICATED'),
    404: error('NOT_FOUND (no such plan, no access, or the switch is off)'),
    429: error('RATE_LIMITED'),
  };

  registry.registerPath({
    method: 'get',
    path: '/plans/{id}/specification',
    operationId: 'listPlanSpecification',
    summary: 'The exact product lines of a plan, with an orphan flag against the current version',
    tags,
    security: session,
    request: { params: id },
    responses: { 200: ok('The lines', lines), ...common },
  });
  registry.registerPath({
    method: 'get',
    path: '/plans/{id}/specification.csv',
    operationId: 'planSpecificationCsv',
    summary: 'The specification schedule as CSV (maker, code, SKU, finish, size, state)',
    tags,
    security: session,
    request: { params: id },
    responses: {
      200: {
        description: 'The CSV file',
        headers: requestIdHeader,
        content: { 'text/csv': { schema: { type: 'string' } } },
      },
      ...common,
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/plans/{id}/specification/options',
    operationId: 'planSpecificationOptions',
    summary: 'What a specification line may name for one kind of surface',
    tags,
    security: session,
    request: { params: id, query: SpecOptionsQuery },
    responses: { 200: ok('Finishes, sourced colour codes and variants', SpecOptions), ...common },
  });
  registry.registerPath({
    method: 'put',
    path: '/plans/{id}/specification/lines/{lineId}',
    operationId: 'putPlanSpecificationLine',
    summary: 'Create or replace one specification line that is not locked',
    tags,
    security: session,
    request: { params: lineParams, body: { required: true, ...json(SpecificationLineIn) } },
    responses: {
      200: ok('The saved line', line),
      400: error('VALIDATION_FAILED (not exactly one product)'),
      403: error('FORBIDDEN (a viewer or commenter of the plan)'),
      409: error('SPEC_LOCKED or SPEC_STALE'),
      422: error(
        'SPEC_EXACT_REQUIRED, SPEC_SURFACE_MISMATCH, SPEC_PRODUCT_RETIRED, SPEC_PRODUCT_NOT_FOUND or SPEC_SUBJECT_NOT_FOUND',
      ),
      ...common,
    },
  });
  registry.registerPath({
    method: 'delete',
    path: '/plans/{id}/specification/lines/{lineId}',
    operationId: 'deletePlanSpecificationLine',
    summary: 'Remove a specification line that is not locked',
    tags,
    security: session,
    request: { params: lineParams },
    responses: {
      204: { description: 'Removed', headers: requestIdHeader },
      403: error('FORBIDDEN (a viewer or commenter of the plan)'),
      409: error('SPEC_LOCKED'),
      ...common,
    },
  });

  const staff = [{ staffSession: [] }];
  const adminTags = ['Admin Studio'];
  registry.registerPath({
    method: 'get',
    path: '/admin/studio/catalogue/colours',
    operationId: 'adminListSpecColours',
    summary: 'Colour codes with their sources',
    tags: adminTags,
    security: staff,
    request: { query: SpecColourQuery },
    responses: {
      200: ok('The colour codes', colours),
      401: error('No staff session, or it ended'),
      429: error('Rate limited'),
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/admin/studio/catalogue/colours',
    operationId: 'adminCreateSpecColour',
    summary: 'Add a colour code with its source (a code without one is refused)',
    tags: adminTags,
    security: staff,
    request: { body: { required: true, ...json(SpecColourIn) } },
    responses: {
      201: ok('The colour code', colour),
      400: error('VALIDATION_FAILED (also a missing X-Action-Reason)'),
      401: error('No staff session, or it ended'),
      403: error('STAFF_ROLE_REQUIRED or CSRF_REJECTED'),
      404: error('NOT_FOUND (no such maker)'),
      409: error('ALREADY_EXISTS (the maker already has this code)'),
      422: error('SPEC_CODE_UNSOURCED'),
      429: error('Rate limited'),
    },
  });
}
