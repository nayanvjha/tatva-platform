import { Body, Controller, HttpCode, Post, Req } from '@nestjs/common';
import {
  OtpRequest,
  OtpVerify,
  type OtpRequestAccepted,
  type OtpVerifyResult,
} from '@tatva/contracts';
import type { Request } from 'express';
import type { ActorRequest } from '../../common/access/access.guard';
import { ApiError } from '../../common/errors/api-error';
import { Access, Public, WebSession } from '../../common/access/access.decorator';
import { ANY_STATE, CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { AuthService } from './auth.service';
import { OtpService } from './otp.service';

const PLATFORMS = new Set(['android', 'ios', 'web']);

/** A2 Auth (08 §2.1) with the native bearer amendment (MVP-D-114). */
@Controller('auth')
export class AuthController {
  constructor(
    private readonly otp: OtpService,
    private readonly auth: AuthService,
  ) {}

  /**
   * Sign-in needs no session; a step-up code (08 §1.4) needs one, and for `deletion_request` the
   * account must be active or suspended (a pending deletion cannot be requested twice).
   */
  @Post('otp/request')
  @HttpCode(202)
  @Access({ realm: 'app', auth: 'optional' })
  request(
    @Body(new ZodPipe(OtpRequest)) body: OtpRequest,
    @Req() req: ActorRequest,
  ): Promise<OtpRequestAccepted> {
    if (!('purpose' in body) || body.purpose !== 'step_up') {
      return this.otp.request(body.phone, req.ip);
    }
    const actor = req.actor;
    if (actor?.kind !== 'user') throw new ApiError('UNAUTHENTICATED');
    if (actor.status === 'pending_consent') throw new ApiError('CONSENT_REQUIRED');
    if (actor.status === 'deletion_pending') throw new ApiError('DELETION_PENDING');
    return this.otp.requestStepUp(actor.userId, body.step_up_action, req.ip);
  }

  @Post('otp/verify')
  @HttpCode(200)
  @Public()
  verify(
    @Body(new ZodPipe(OtpVerify)) body: OtpVerify,
    @Req() req: Request,
  ): Promise<OtpVerifyResult> {
    const header = req.get('x-tatva-platform');
    const platform = body.client?.platform ?? (header && PLATFORMS.has(header) ? header : 'web');
    return this.auth.verify(body.phone, body.code, {
      platform: platform as 'android' | 'ios' | 'web',
      appVersion: body.client?.app_version ?? req.get('x-tatva-app-version')?.slice(0, 40),
      ip: req.ip,
      userAgent: req.get('user-agent'),
      anonymousId: body.anonymous_id,
    });
  }

  @Post('logout')
  @HttpCode(204)
  @Access({ realm: 'app', auth: 'session', states: ANY_STATE, role: 'any' })
  async logout(@CurrentUser() actor: UserActor): Promise<void> {
    await this.auth.logout(actor);
  }

  /** DS-008: also reachable with the web session cookie (and its CSRF check). */
  @Post('logout-all')
  @HttpCode(204)
  @Access({ realm: 'app', auth: 'session', states: ANY_STATE, role: 'any' })
  @WebSession()
  async logoutAll(@CurrentUser() actor: UserActor): Promise<void> {
    await this.auth.logoutAll(actor.userId);
  }
}
