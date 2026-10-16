import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import {
  AdminVerificationCase,
  AdminVerificationCoa,
  AdminVerificationDocument,
  AdminVerificationList,
  AdminVerificationQuery,
  AdminVerificationReference,
  CoaCheck,
  DocumentDecision,
  ProfessionalDashboard,
  ReferenceOutcomeUpdate,
  ResubmitVerification,
  RevealRequest,
  RevealResult,
  SubmitVerification,
  VerificationDecision,
  VerificationDecisionResult,
  VerificationFacts,
  VerificationReasonCode,
  VerificationRequirementsDetail,
  VerificationStatusView,
} from '../verification';
import { z } from '../zod';

interface Helpers {
  error: (description: string) => ResponseConfig;
  requestIdHeader: Record<string, { schema: { type: 'string' }; description: string }>;
}

/**
 * P7 verification (08 §2.9 and §4.4; P7-PLAN §5, routes 1 to 12 and the dashboard). Owner routes
 * use the member session; staff routes use the staff cookie and answer 403 STAFF_ROLE_REQUIRED
 * to support (D-P7-39). The routes are built in phases 2.2 and 2.3.
 */
export function registerVerification(
  registry: OpenAPIRegistry,
  { error, requestIdHeader }: Helpers,
) {
  registry.registerComponent('securitySchemes', 'staffSession', {
    type: 'apiKey',
    in: 'cookie',
    name: '__Host-tatva_admin',
    description: 'Staff session cookie after password and TOTP (08 §4.2)',
  });

  registry.register('VerificationReasonCode', VerificationReasonCode);
  registry.register('VerificationFacts', VerificationFacts);
  const requirements = registry.register(
    'VerificationRequirementsDetail',
    VerificationRequirementsDetail,
  );
  const status = registry.register('VerificationStatusView', VerificationStatusView);
  const dashboard = registry.register('ProfessionalDashboard', ProfessionalDashboard);
  const list = registry.register('AdminVerificationList', AdminVerificationList);
  const detail = registry.register('AdminVerificationCase', AdminVerificationCase);
  const reveal = registry.register('RevealResult', RevealResult);
  const document = registry.register('AdminVerificationDocument', AdminVerificationDocument);
  const reference = registry.register('AdminVerificationReference', AdminVerificationReference);
  const coa = registry.register('AdminVerificationCoa', AdminVerificationCoa);
  const decision = registry.register('VerificationDecisionResult', VerificationDecisionResult);

  const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
  const ok = (description: string, schema: z.ZodType) => ({
    description,
    headers: requestIdHeader,
    ...json(schema),
  });
  const session = [{ session: [] }];
  const staff = [{ staffSession: [] }];
  const ownerTags = ['Verification'];
  const adminTags = ['Admin verification'];
  const idempotency = z.object({ 'idempotency-key': z.uuid() });
  const accessReason = z.object({ 'x-access-reason': z.string().min(1) });
  const actionReason = z.object({ 'x-action-reason': z.string().min(1) });
  const caseParams = z.object({ id: z.uuid() });

  const ownerCommon = {
    401: error('Not signed in, or the session expired'),
    403: error('ROLE_REQUIRED, ACCOUNT_SUSPENDED or DELETION_PENDING'),
    429: error('Rate limited'),
  };
  const ownerWrite = {
    ...ownerCommon,
    400: error('VALIDATION_FAILED (format, aadhaar_not_accepted, own number, same number twice)'),
    404: error('A file that does not belong to the caller or is not a verification file'),
    429: error('Rate limited (L-29)'),
    503: error('SERVICE_UNAVAILABLE: verification keys are not configured'),
  };
  const adminCommon = {
    401: error('No staff session, or it ended'),
    403: error('STAFF_ROLE_REQUIRED (support), CSRF_REJECTED'),
    404: error('No such case'),
  };

  registry.registerPath({
    method: 'get',
    path: '/verification/requirements',
    operationId: 'getVerificationRequirements',
    summary: 'The verification standard, resolved for the signed-in professional (P-06)',
    tags: ownerTags,
    security: session,
    responses: { 200: ok('OK', requirements), ...ownerCommon },
  });

  registry.registerPath({
    method: 'post',
    path: '/professionals/me/verification',
    operationId: 'submitVerification',
    summary: 'Submit documents and references for review (P-06)',
    tags: ownerTags,
    security: session,
    request: { headers: idempotency, body: json(SubmitVerification) },
    responses: {
      201: ok('Submitted', status),
      ...ownerWrite,
      409: error('VERIFICATION_OPEN'),
      422: error('MISSING_DOCUMENTS, FILE_NOT_READY, COA_REQUIRED or IDEMPOTENCY_KEY_REUSED'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/professionals/me/verification/documents',
    operationId: 'resubmitVerification',
    summary: 'Send the items that were sent back (P-06 resubmit mode)',
    tags: ownerTags,
    security: session,
    request: { headers: idempotency, body: json(ResubmitVerification) },
    responses: {
      200: ok('Resubmitted', status),
      ...ownerWrite,
      409: error('NO_OPEN_CASE'),
      422: error(
        'DOCUMENT_NOT_REPLACEABLE, MISSING_DOCUMENTS, FILE_NOT_READY or IDEMPOTENCY_KEY_REUSED',
      ),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/professionals/me/verification',
    operationId: 'getVerificationStatus',
    summary: 'Where the case stands (P-11)',
    tags: ownerTags,
    security: session,
    responses: { 200: ok('OK', status), ...ownerCommon },
  });

  registry.registerPath({
    method: 'get',
    path: '/professionals/me/dashboard',
    operationId: 'getProfessionalDashboard',
    summary: 'Banner, chip, missing items and 7-day counts for the professional home (P-10)',
    tags: ownerTags,
    security: session,
    responses: { 200: ok('OK', dashboard), ...ownerCommon },
  });

  registry.registerPath({
    method: 'get',
    path: '/admin/verifications',
    operationId: 'listVerifications',
    summary: 'Verification queue, oldest first (ADM-03). Not audited',
    tags: adminTags,
    security: staff,
    request: { query: AdminVerificationQuery },
    responses: { 200: ok('OK', list), ...adminCommon, 400: error('VALIDATION_FAILED') },
  });

  registry.registerPath({
    method: 'get',
    path: '/admin/verifications/{id}',
    operationId: 'getVerificationCase',
    summary: 'One case (ADM-24). The access reason is audited before data is returned',
    tags: adminTags,
    security: staff,
    request: { params: caseParams, headers: accessReason },
    responses: {
      200: ok('OK', detail),
      ...adminCommon,
      400: error('VALIDATION_FAILED or REASON_REQUIRED'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/admin/verifications/{id}/reveal',
    operationId: 'revealVerificationValue',
    summary: 'Show one ID number or reference phone; audited, never logged, not stored',
    tags: adminTags,
    security: staff,
    request: { params: caseParams, headers: accessReason, body: json(RevealRequest) },
    responses: {
      200: ok('The value, with Cache-Control: no-store', reveal),
      ...adminCommon,
      400: error('VALIDATION_FAILED or REASON_REQUIRED'),
      409: error('INVALID_STATE: the value was erased'),
      429: error('Rate limited: 30 reveals per hour per staff member'),
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/admin/verifications/{id}/documents/{documentId}',
    operationId: 'decideVerificationDocument',
    summary: 'Accept a document, ask for a new copy, or refuse it',
    tags: adminTags,
    security: staff,
    request: {
      params: z.object({ id: z.uuid(), documentId: z.uuid() }),
      headers: actionReason,
      body: json(DocumentDecision),
    },
    responses: {
      200: ok('The updated document', document),
      ...adminCommon,
      400: error('VALIDATION_FAILED or REASON_REQUIRED'),
      409: error('INVALID_STATE: the case is decided or not open'),
      422: error('FILE_NOT_READY or REASON_CODE_REQUIRED'),
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/admin/verifications/{id}/references/{index}',
    operationId: 'recordReferenceOutcome',
    summary: 'Record the outcome of a reference call',
    tags: adminTags,
    security: staff,
    request: {
      params: z.object({ id: z.uuid(), index: z.coerce.number().int().min(0).max(4) }),
      headers: actionReason,
      body: json(ReferenceOutcomeUpdate),
    },
    responses: {
      200: ok('The updated reference, masked', reference),
      ...adminCommon,
      400: error('VALIDATION_FAILED or REASON_REQUIRED'),
      409: error('INVALID_STATE: erased or decided'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/admin/verifications/{id}/coa-check',
    operationId: 'recordCoaCheck',
    summary: 'Record the Council of Architecture register check (Architect cases)',
    tags: adminTags,
    security: staff,
    request: { params: caseParams, headers: actionReason, body: json(CoaCheck) },
    responses: {
      200: ok('The case COA block', coa),
      ...adminCommon,
      400: error('VALIDATION_FAILED or REASON_REQUIRED'),
      409: error('INVALID_STATE'),
      422: error('ACTION_NOT_APPLICABLE: no category needs a COA check'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/admin/verifications/{id}/decision',
    operationId: 'decideVerification',
    summary: 'Verify, ask for more, or reject (C1; C2 for reject)',
    tags: adminTags,
    security: staff,
    request: { params: caseParams, headers: actionReason, body: json(VerificationDecision) },
    responses: {
      200: ok('Decided, with the next oldest pending case', decision),
      ...adminCommon,
      400: error('VALIDATION_FAILED or REASON_REQUIRED'),
      409: error('INVALID_STATE: already decided (details name who and when)'),
      422: error(
        'FILE_NOT_READY, DECISION_INCOMPLETE, REASON_CODE_REQUIRED, COA_CHECK_REQUIRED or VALIDATION_FAILED',
      ),
    },
  });
}
