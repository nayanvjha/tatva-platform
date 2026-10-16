import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Req,
} from '@nestjs/common';
import {
  AdminVerificationQuery,
  CoaCheck,
  DocumentDecision,
  ReferenceOutcomeUpdate,
  RevealRequest,
  VERIFICATION_LIMITS,
  VerificationDecision,
  type AdminVerificationCase,
  type AdminVerificationCoa,
  type AdminVerificationDocument,
  type AdminVerificationList,
  type AdminVerificationReference,
  type RevealResult,
  type VerificationDecisionResult,
} from '@tatva/contracts';
import type { Request } from 'express';
import { Access } from '../../common/access/access.decorator';
import { CurrentStaff, type StaffActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { AccessReason, ActionReason, readActionReason } from '../../common/http/action-reason';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { decisionReasonLevel } from '../verification/rules';
import { AdminVerificationService } from './admin-verification.service';
import { AdminVerificationViews } from './admin-verification-views';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
/** Ops and super admin decide; support has no verification access (D-P7-39). */
const STAFF = { realm: 'admin', auth: 'staff', staffRoles: ['ops', 'super_admin'] } as const;

/** A reference index in the path: 0 to 4 (07 at most 5 items); anything else is 404. */
function referenceIndex(raw: string): number {
  const n = /^\d$/.test(raw) ? Number(raw) : -1;
  if (n < 0 || n >= VERIFICATION_LIMITS.references_max) throw new ApiError('NOT_FOUND');
  return n;
}

/**
 * A9 Verification, staff routes (08 §4.4; P7-PLAN §5 routes 6 to 12; ADM-03 and ADM-24).
 * Writes carry `X-Action-Reason` (R for items, C1 to verify or ask for more, C2 to reject);
 * private reads and reveals carry `X-Access-Reason`. Revoke and reinstate are CLI only
 * (MVP-D-119, D-P7-13).
 */
@Controller('admin/verifications')
export class AdminVerificationController {
  constructor(
    private readonly service: AdminVerificationService,
    private readonly views: AdminVerificationViews,
  ) {}

  /** 6. The queue (no audit, VERIFY-008). */
  @Get()
  @Access(STAFF)
  queue(
    @Query(new ZodPipe(AdminVerificationQuery)) query: AdminVerificationQuery,
  ): Promise<AdminVerificationList> {
    return this.views.queue(query);
  }

  /** 7. The case, audited with the access reason before anything is returned. */
  @Get(':id')
  @Access(STAFF)
  @Header('Cache-Control', 'no-store')
  open(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @AccessReason() reason: string,
  ): Promise<AdminVerificationCase> {
    return this.service.open(staff, id, reason);
  }

  /** 8. One ID number or reference phone; 30 per hour per staff member (L-31, D-P7-68). */
  @Post(':id/reveal')
  @HttpCode(200)
  @Access(STAFF)
  @RateLimit({ id: 'L-31', limit: 30, windowS: 3_600, key: 'user' })
  @Header('Cache-Control', 'no-store')
  reveal(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @AccessReason() reason: string,
    @Body(new ZodPipe(RevealRequest)) body: RevealRequest,
  ): Promise<RevealResult> {
    return this.service.reveal(staff, id, body, reason);
  }

  /** 9. A decision on one document (D-P7-34). */
  @Patch(':id/documents/:documentId')
  @Access(STAFF)
  decideDocument(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @Param('documentId', uuid) documentId: string,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(DocumentDecision)) body: DocumentDecision,
  ): Promise<AdminVerificationDocument> {
    return this.service.decideDocument(staff, id, documentId, body, reason);
  }

  /** 10. A reference call outcome. */
  @Patch(':id/references/:index')
  @Access(STAFF)
  recordReference(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @Param('index') index: string,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(ReferenceOutcomeUpdate)) body: ReferenceOutcomeUpdate,
  ): Promise<AdminVerificationReference> {
    return this.service.recordReference(staff, id, referenceIndex(index), body, reason);
  }

  /** 11. The COA register check (Architect cases). */
  @Post(':id/coa-check')
  @HttpCode(200)
  @Access(STAFF)
  recordCoa(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @ActionReason('R') reason: string,
    @Body(new ZodPipe(CoaCheck)) body: CoaCheck,
  ): Promise<AdminVerificationCoa> {
    return this.service.recordCoa(staff, id, body, reason);
  }

  /** 12. Verify, ask for more or reject; the reason level follows the outcome. */
  @Post(':id/decision')
  @HttpCode(200)
  @Access(STAFF)
  decide(
    @CurrentStaff() staff: StaffActor,
    @Param('id', uuid) id: string,
    @Req() req: Request,
    @Body(new ZodPipe(VerificationDecision)) body: VerificationDecision,
  ): Promise<VerificationDecisionResult> {
    const reason = readActionReason(req, decisionReasonLevel(body.outcome));
    return this.service.decide(staff, id, body, reason);
  }
}
