import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import {
  AdminDashboard,
  AdminHide,
  AdminHideResult,
  AdminPersonRecord,
  AdminReportCase,
  AdminReportDecision,
  AdminReportDecisionResult,
  AdminReportList,
  AdminReportPatch,
  AdminReportsQuery,
  AdminReportSummary,
  AdminRestore,
  AdminRestoreResult,
  AdminRevealRequest,
  AdminRevealResult,
  AdminUserList,
  AdminUserSearch,
  AdminUserSearchResult,
  AdminUsersQuery,
  PublishingAction,
  PublishingResult,
  ReinstateResult,
  ReinstateUser,
  RevokeSessionsResult,
  SuspendResult,
  SuspendUser,
} from '../admin-ops';
import { MaintenanceSetting } from '../platform';
import { z } from '../zod';

interface Helpers {
  error: (description: string) => ResponseConfig;
  requestIdHeader: Record<string, { schema: { type: 'string' }; description: string }>;
}

/**
 * P14 admin operations (08 §4.3, §4.5, §4.6, §4.12; P14-PLAN §5). Staff session only; roles per
 * the matrix in `@tatva/core` (`ADMIN_OPS_ROUTES`). The held-image decision stays at
 * `POST /admin/files/{id}/moderation` (D-P14-09). Built in phases 7.2 to 7.5 of PART-7.
 */
export function registerAdminOps(registry: OpenAPIRegistry, { error, requestIdHeader }: Helpers) {
  const dashboard = registry.register('AdminDashboard', AdminDashboard);
  const users = registry.register('AdminUserList', AdminUserList);
  const search = registry.register('AdminUserSearchResult', AdminUserSearchResult);
  const record = registry.register('AdminPersonRecord', AdminPersonRecord);
  const reveal = registry.register('AdminRevealResult', AdminRevealResult);
  const suspended = registry.register('SuspendResult', SuspendResult);
  const reinstated = registry.register('ReinstateResult', ReinstateResult);
  const revoked = registry.register('RevokeSessionsResult', RevokeSessionsResult);
  const publishing = registry.register('PublishingResult', PublishingResult);
  const reports = registry.register('AdminReportList', AdminReportList);
  const reportCase = registry.register('AdminReportCase', AdminReportCase);
  const summary = registry.register('AdminReportSummary', AdminReportSummary);
  const decided = registry.register('AdminReportDecisionResult', AdminReportDecisionResult);
  const hidden = registry.register('AdminHideResult', AdminHideResult);
  const restored = registry.register('AdminRestoreResult', AdminRestoreResult);
  const maintenance = registry.register('MaintenanceSetting', MaintenanceSetting);

  const tags = ['Admin operations'];
  const staff = [{ staffSession: [] }];
  const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
  const ok = (description: string, schema: z.ZodType) => ({
    description,
    headers: requestIdHeader,
    ...json(schema),
  });
  const accessReason = z.object({ 'x-access-reason': z.string().min(1) });
  const optionalAccessReason = z.object({ 'x-access-reason': z.string().min(1).optional() });
  const actionReason = z.object({ 'x-action-reason': z.string().min(1) });
  const params = z.object({ id: z.uuid() });
  const common = {
    401: error('No staff session, or it ended'),
    403: error('STAFF_ROLE_REQUIRED or CSRF_REJECTED'),
    429: error('Rate limited'),
  };
  const write = {
    ...common,
    400: error('VALIDATION_FAILED or REASON_REQUIRED'),
    404: error('No such record'),
    409: error('INVALID_STATE'),
  };

  registry.registerPath({
    method: 'get',
    path: '/admin/dashboard',
    operationId: 'getAdminDashboard',
    summary: 'Today counts (ADM-02, ADMIN-008). Counts only; category_density is null for Support',
    tags,
    security: staff,
    responses: { 200: ok('OK', dashboard), ...common },
  });

  registry.registerPath({
    method: 'get',
    path: '/admin/users',
    operationId: 'listAdminUsers',
    summary: 'Browse people by status, role or verification (ADM-04). No free text: q answers 422',
    tags,
    security: staff,
    request: { query: AdminUsersQuery },
    responses: {
      200: ok('OK, newest first', users),
      ...common,
      400: error('VALIDATION_FAILED or INVALID_CURSOR'),
      422: error('USE_BODY_SEARCH'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/admin/users/search',
    operationId: 'searchAdminUsers',
    summary: 'Find a person by phone, name or id (ADM-04). A phone search needs X-Access-Reason',
    tags,
    security: staff,
    request: { headers: optionalAccessReason, body: json(AdminUserSearch) },
    responses: {
      200: ok('Matches, with masked phones', search),
      ...common,
      400: error('VALIDATION_FAILED or REASON_REQUIRED (phone without a reason)'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/admin/users/{id}',
    operationId: 'getAdminPerson',
    summary: 'Person record (ADM-25). The access reason is audited before data is returned',
    tags,
    security: staff,
    request: { params, headers: accessReason },
    responses: {
      200: ok('OK; Support receives the support scope', record),
      ...common,
      400: error('VALIDATION_FAILED or REASON_REQUIRED'),
      404: error('No such account'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/admin/users/{id}/reveal',
    operationId: 'revealAdminPersonContact',
    summary: 'Show the phone or email once; audited, never logged, 30 per hour per staff member',
    tags,
    security: staff,
    request: { params, headers: accessReason, body: json(AdminRevealRequest) },
    responses: {
      200: ok('The value, with Cache-Control: no-store', reveal),
      ...write,
      409: error('INVALID_STATE: no value to show'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/admin/users/{id}/suspend',
    operationId: 'suspendUser',
    summary: 'Suspend an account (ADMIN-011). Ops and Super admin; C2 reason',
    tags,
    security: staff,
    request: { params, headers: actionReason, body: json(SuspendUser) },
    responses: {
      200: ok('Suspended, with the blast radius', suspended),
      ...write,
      409: error('INVALID_STATE: already suspended, deletion pending or deleted'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/admin/users/{id}/reinstate',
    operationId: 'reinstateUser',
    summary: 'Reinstate an account. Never by the staff member whose suspension stands',
    tags,
    security: staff,
    request: { params, headers: actionReason, body: json(ReinstateUser) },
    responses: {
      200: ok('Active again', reinstated),
      ...write,
      403: error('STAFF_ROLE_REQUIRED or SELF_ACTION_NOT_ALLOWED'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/admin/users/{id}/sessions/revoke',
    operationId: 'revokeUserSessions',
    summary: 'Sign a person out on every device (ADMIN-012); NTF-53 follows',
    tags,
    security: staff,
    request: { params, headers: actionReason },
    responses: {
      200: ok('Sessions ended', revoked),
      ...write,
      409: error('INVALID_STATE: no active session'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/admin/professionals/{id}/publishing',
    operationId: 'setProfessionalPublishing',
    summary: 'Suspend or restore publishing (SAFETY-011). C2 to suspend, C1 to restore',
    tags,
    security: staff,
    request: { params, headers: actionReason, body: json(PublishingAction) },
    responses: { 200: ok('OK', publishing), ...write },
  });

  registry.registerPath({
    method: 'get',
    path: '/admin/reports',
    operationId: 'listAdminReports',
    summary: 'Reports queue with held images (ADM-21): high severity first, then oldest',
    tags,
    security: staff,
    request: { query: AdminReportsQuery },
    responses: {
      200: ok('OK', reports),
      ...common,
      400: error('VALIDATION_FAILED or INVALID_CURSOR'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/admin/reports/{id}',
    operationId: 'getAdminReport',
    summary: 'Report case (ADM-26) with the item in context; access reason audited first',
    tags,
    security: staff,
    request: { params, headers: accessReason },
    responses: {
      200: ok('OK', reportCase),
      ...common,
      400: error('VALIDATION_FAILED or REASON_REQUIRED'),
      404: error('No such report'),
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/admin/reports/{id}',
    operationId: 'updateAdminReport',
    summary: 'Take, assign or re-rate a report. Support may not change severity',
    tags,
    security: staff,
    request: { params, headers: actionReason, body: json(AdminReportPatch) },
    responses: { 200: ok('OK', summary), ...write, 409: error('INVALID_STATE: decided') },
  });

  registry.registerPath({
    method: 'post',
    path: '/admin/reports/{id}/decision',
    operationId: 'decideAdminReport',
    summary: 'Decide a report and every open sibling on the same target (ADMIN-013)',
    tags,
    security: staff,
    request: { params, headers: actionReason, body: json(AdminReportDecision) },
    responses: {
      200: ok('Decided', decided),
      ...write,
      409: error('INVALID_STATE: already decided; details.decision is the one that stands'),
      422: error('ACTION_NOT_APPLICABLE or REASON_CODE_REQUIRED'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/admin/moderation/hide',
    operationId: 'hideContent',
    summary: 'Hide a project or photo outside a report. Ops and Super admin',
    tags,
    security: staff,
    request: { headers: actionReason, body: json(AdminHide) },
    responses: { 200: ok('Hidden', hidden), ...write, 409: error('INVALID_STATE: already hidden') },
  });

  registry.registerPath({
    method: 'post',
    path: '/admin/moderation/restore',
    operationId: 'restoreContent',
    summary: 'Restore hidden content (REQ-SAFE-007). Ops and Super admin only (MVP-D-079)',
    tags,
    security: staff,
    request: { headers: actionReason, body: json(AdminRestore) },
    responses: {
      200: ok('Restored', restored),
      ...write,
      409: error('INVALID_STATE: not hidden'),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/admin/settings/maintenance',
    operationId: 'getMaintenance',
    summary: 'The maintenance switch (ADM-02, Super admin; MVP-D-106)',
    tags,
    security: staff,
    responses: { 200: ok('OK', maintenance), ...common },
  });

  registry.registerPath({
    method: 'put',
    path: '/admin/settings/maintenance',
    operationId: 'setMaintenance',
    summary: 'Turn maintenance on or off (Super admin, C2 reason). App users see A-23',
    tags,
    security: staff,
    request: { headers: actionReason, body: json(MaintenanceSetting) },
    responses: { 200: ok('Saved', maintenance), ...write },
  });
}
