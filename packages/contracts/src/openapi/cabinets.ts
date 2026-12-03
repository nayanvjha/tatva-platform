import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import {
  CabinetsQuery,
  CabinetsView,
  CreateCabinetScheduleExport,
  FillCabinetResult,
  FillCabinetRun,
  SaveCabinets,
} from '../cabinets';
import { PlanExport } from '../plan-export';
import { z } from '../zod';

interface Helpers {
  error: (description: string) => ResponseConfig;
  requestIdHeader: Record<string, { schema: { type: 'string' }; description: string }>;
}

/** Scenario 2 W3.03: modular kitchen cabinets of a plan. */
export function registerCabinets(registry: OpenAPIRegistry, { error, requestIdHeader }: Helpers) {
  const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
  const ok = (description: string, schema: z.ZodType) => ({
    description,
    headers: requestIdHeader,
    ...json(schema),
  });
  const view = registry.register('CabinetsView', CabinetsView);
  const id = z.object({ id: z.uuid() });
  const session = [{ session: [] }];
  const tags = ['Plans'];
  const common = {
    401: error('UNAUTHENTICATED'),
    404: error('NOT_FOUND (no such plan or version, no access, or the switch is off)'),
    429: error('RATE_LIMITED'),
  };
  const csv = (description: string) => ({
    200: {
      description,
      headers: requestIdHeader,
      content: { 'text/csv': { schema: { type: 'string' as const } } },
    },
    ...common,
  });

  registry.registerPath({
    method: 'get',
    path: '/plans/{id}/cabinets',
    operationId: 'getPlanCabinets',
    summary: 'Cabinet runs with the computed schedule, parts, hardware, sheets and findings',
    tags,
    security: session,
    request: { params: id, query: CabinetsQuery },
    responses: { 200: ok('The cabinets of the version', view), ...common },
  });
  registry.registerPath({
    method: 'put',
    path: '/plans/{id}/cabinets',
    operationId: 'putPlanCabinets',
    summary: 'Replace every cabinet run; saved as a new plan version',
    tags,
    security: session,
    request: { params: id, body: { required: true, ...json(SaveCabinets) } },
    responses: {
      200: ok('The cabinets of the new version', view),
      400: error('VALIDATION_FAILED'),
      403: error('FORBIDDEN (a viewer or commenter of the plan)'),
      409: error('DESIGN_VERSION_CONFLICT (the base version is not current) or PLAN_LOCKED'),
      422: error('MODULES_INVALID (a module kind not allowed on its tier, or a missing level)'),
      ...common,
    },
  });
  registry.registerPath({
    method: 'post',
    path: '/plans/{id}/cabinets/fill',
    operationId: 'fillPlanCabinetRun',
    summary: 'Propose library modules and fillers for one run (nothing is saved)',
    tags,
    security: session,
    request: { params: id, body: { required: true, ...json(FillCabinetRun) } },
    responses: {
      200: ok('The proposed run with its findings', FillCabinetResult),
      400: error('VALIDATION_FAILED'),
      422: error('MODULES_INVALID'),
      ...common,
    },
  });
  registry.registerPath({
    method: 'get',
    path: '/plans/{id}/cabinets/cut-list.csv',
    operationId: 'planCabinetCutListCsv',
    summary: 'The cut list in the Tatva generic columns (no machine code)',
    tags,
    security: session,
    request: { params: id, query: CabinetsQuery },
    responses: csv('The CSV file'),
  });
  registry.registerPath({
    method: 'get',
    path: '/plans/{id}/cabinets/hardware.csv',
    operationId: 'planCabinetHardwareCsv',
    summary: 'The hardware list (hinges, channels, handles, legs, hangers)',
    tags,
    security: session,
    request: { params: id, query: CabinetsQuery },
    responses: csv('The CSV file'),
  });
  registry.registerPath({
    method: 'post',
    path: '/plans/{id}/exports/cabinet-schedule',
    operationId: 'createPlanCabinetSchedule',
    summary: 'Make the cabinet schedule PDF on the server',
    tags,
    security: session,
    request: {
      params: id,
      body: { required: false, ...json(CreateCabinetScheduleExport) },
    },
    responses: {
      200: ok('The export already running', PlanExport),
      201: ok('A new export', PlanExport),
      403: error('FORBIDDEN (a viewer or commenter of the plan)'),
      ...common,
    },
  });
}
