import { Body, Controller, Get, HttpCode, Post, Req, Res } from '@nestjs/common';
import {
  ADMIN_SESSION_COOKIE,
  AdminCode,
  AdminEnrolStart,
  AdminLogin,
  AdminPasswordSet,
  type AdminChallenge,
  type AdminEnrolment,
  type AdminMe,
} from '@tatva/contracts';
import type { Request, Response } from 'express';
import { Access } from '../../common/access/access.decorator';
import { CurrentStaff, type StaffActor } from '../../common/access/current-user.decorator';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { StaffAuthService } from './staff-auth.service';

const ALL_STAFF = ['ops', 'support', 'super_admin'] as const;
const OPEN = { realm: 'admin', auth: 'none' } as const;

/** Staff cookie (08 §4.1.2): host-only, HttpOnly, Secure, SameSite=Strict, 8 hours. */
function setSessionCookie(res: Response, token: string, expiresAt: Date) {
  res.cookie(ADMIN_SESSION_COOKIE, token, {
    httpOnly: true,
    secure: true,
    sameSite: 'strict',
    path: '/',
    maxAge: Math.max(0, expiresAt.getTime() - Date.now()),
  });
}

/** A4 Staff realm: sign-in, 2FA, enrolment, invite acceptance, sign-out (08 §4.2). */
@Controller('admin')
export class StaffAuthController {
  constructor(private readonly auth: StaffAuthService) {}

  @Post('auth/login')
  @HttpCode(200)
  @Access(OPEN)
  @RateLimit({ id: 'L-27', limit: 20, windowS: 3600, key: 'ip' })
  login(
    @Body(new ZodPipe(AdminLogin)) body: AdminLogin,
    @Req() req: Request,
  ): Promise<AdminChallenge> {
    return this.auth.login(body.email, body.password, req.ip, req.get('user-agent'));
  }

  @Post('auth/2fa')
  @HttpCode(200)
  @Access(OPEN)
  @RateLimit({ id: 'L-28', limit: 30, windowS: 3600, key: 'ip' })
  async verify(
    @Body(new ZodPipe(AdminCode)) body: AdminCode,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AdminMe> {
    const { token, me } = await this.auth.verifyCode(body.challenge_id, body.code);
    setSessionCookie(res, token, new Date(me.session_expires_at));
    return me;
  }

  @Post('auth/2fa/enrol')
  @HttpCode(200)
  @Access(OPEN)
  @RateLimit({ id: 'L-28', limit: 30, windowS: 3600, key: 'ip' })
  enrol(@Body(new ZodPipe(AdminEnrolStart)) body: AdminEnrolStart): Promise<AdminEnrolment> {
    return this.auth.startEnrolment(body.challenge_id);
  }

  @Post('auth/2fa/enrol/confirm')
  @HttpCode(200)
  @Access(OPEN)
  @RateLimit({ id: 'L-28', limit: 30, windowS: 3600, key: 'ip' })
  async confirm(
    @Body(new ZodPipe(AdminCode)) body: AdminCode,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AdminMe> {
    const { token, me } = await this.auth.confirmEnrolment(body.challenge_id, body.code);
    setSessionCookie(res, token, new Date(me.session_expires_at));
    return me;
  }

  @Post('auth/password/set')
  @HttpCode(200)
  @Access(OPEN)
  @RateLimit({ id: 'L-26', limit: 10, windowS: 3600, key: 'ip' })
  setPassword(
    @Body(new ZodPipe(AdminPasswordSet)) body: AdminPasswordSet,
    @Req() req: Request,
  ): Promise<AdminChallenge> {
    return this.auth.setPassword(body.token, body.password, req.ip, req.get('user-agent'));
  }

  @Post('auth/logout')
  @HttpCode(204)
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ALL_STAFF })
  async logout(
    @CurrentStaff() staff: StaffActor,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    await this.auth.logout(staff.staffId, staff.sessionId);
    res.clearCookie(ADMIN_SESSION_COOKIE, {
      httpOnly: true,
      secure: true,
      sameSite: 'strict',
      path: '/',
    });
  }

  @Get('me')
  @Access({ realm: 'admin', auth: 'staff', staffRoles: ALL_STAFF })
  me(@CurrentStaff() staff: StaffActor): Promise<AdminMe> {
    return this.auth.me(staff.staffId, staff);
  }
}
