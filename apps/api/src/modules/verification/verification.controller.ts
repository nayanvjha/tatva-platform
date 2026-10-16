import { Body, Controller, Get, Headers, HttpCode, Post, Res } from '@nestjs/common';
import type {
  ProfessionalDashboard,
  VerificationRequirementsDetail,
  VerificationStatusView,
} from '@tatva/contracts';
import type { Response } from 'express';
import { Access } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { VerificationService } from './verification.service';
import { VerificationViews } from './verification-views';

/** Reads: active, suspended and deletion pending, as the portfolio reads (08 §2.9 common). */
const READ = {
  realm: 'app',
  auth: 'session',
  states: ['active', 'suspended', 'deletion_pending'],
  role: 'professional',
} as const;
/** Submit and resubmit need an active account and the professional role. */
const WRITE = { realm: 'app', auth: 'session', states: ['active'], role: 'professional' } as const;

/**
 * A9 Verification, owner routes (08 §2.9; P7-PLAN §5 routes 1 to 5). Default rate limit bucket
 * (L-29). Everything is resolved from the session: there is no case id in an owner path, so
 * another professional's case cannot be named (IDOR).
 */
@Controller()
export class VerificationController {
  constructor(
    private readonly verification: VerificationService,
    private readonly views: VerificationViews,
  ) {}

  /** 1. The standard resolved for the signed-in member (VERIFY-001, D-P7-09). */
  @Get('verification/requirements')
  @Access({ realm: 'app', auth: 'session', states: ['active'], role: 'any' })
  requirements(@CurrentUser() actor: UserActor): Promise<VerificationRequirementsDetail> {
    return this.views.requirements(actor.userId);
  }

  /** 2. Submit (Idempotency-Key required). The body is checked in the service (Aadhaar rule). */
  @Post('professionals/me/verification')
  @HttpCode(201)
  @Access(WRITE)
  async submit(
    @CurrentUser() actor: UserActor,
    @Body() body: unknown,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<VerificationStatusView> {
    const result = await this.verification.submit(actor, body, idempotencyKey);
    res.status(result.status);
    if (result.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return result.body;
  }

  /** 3. Resubmit the items sent back (VERIFY-017; Idempotency-Key required). */
  @Post('professionals/me/verification/documents')
  @HttpCode(200)
  @Access(WRITE)
  async resubmit(
    @CurrentUser() actor: UserActor,
    @Body() body: unknown,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<VerificationStatusView> {
    const result = await this.verification.resubmit(actor, body, idempotencyKey);
    res.status(result.status);
    if (result.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return result.body;
  }

  /** 4. Where the case stands (P-11). */
  @Get('professionals/me/verification')
  @Access(READ)
  async status(@CurrentUser() actor: UserActor): Promise<VerificationStatusView> {
    return this.views.status(await this.views.requireProfessional(actor.userId));
  }

  /** 5. The professional home (P-10, P7.5-01). */
  @Get('professionals/me/dashboard')
  @Access(READ)
  async dashboard(@CurrentUser() actor: UserActor): Promise<ProfessionalDashboard> {
    return this.views.dashboard(await this.views.requireProfessional(actor.userId));
  }
}
