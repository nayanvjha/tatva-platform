import { Body, Controller, HttpCode, Post, Req } from '@nestjs/common';
import {
  OtpRequest,
  OtpVerify,
  type OtpRequestAccepted,
  type OtpVerifyResult,
} from '@tatva/contracts';
import type { Request } from 'express';
import { Access, Public } from '../../common/access/access.decorator';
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

  @Post('otp/request')
  @HttpCode(202)
  @Public()
  request(
    @Body(new ZodPipe(OtpRequest)) body: OtpRequest,
    @Req() req: Request,
  ): Promise<OtpRequestAccepted> {
    return this.otp.request(body.phone, req.ip);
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
    });
  }

  @Post('logout')
  @HttpCode(204)
  @Access({ realm: 'app', auth: 'session', states: ANY_STATE, role: 'any' })
  async logout(@CurrentUser() actor: UserActor): Promise<void> {
    await this.auth.logout(actor);
  }

  @Post('logout-all')
  @HttpCode(204)
  @Access({ realm: 'app', auth: 'session', states: ANY_STATE, role: 'any' })
  async logoutAll(@CurrentUser() actor: UserActor): Promise<void> {
    await this.auth.logoutAll(actor.userId);
  }
}
