import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  type Badges,
  type Device,
  type DeviceList,
  HEADER,
  type NoticeEmail,
  type NotificationPreferences,
  PreferencesQuery,
  RegisterDevice,
  SetNoticeEmail,
  UpdatePreferences,
  VerifyNoticeEmail,
} from '@tatva/contracts';
import type { Request, Response } from 'express';
import { Access } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { DevicesService } from './devices.service';
import { NoticeEmailService } from './notice-email.service';
import { PreferencesService } from './preferences.service';

/** Suspended and deletion-pending members still register, so they can be told about their account. */
const DEVICE_STATES = ['active', 'suspended', 'deletion_pending'] as const;

/**
 * Devices, notification preferences and badges (08 §2.14, P11-PLAN §5). Default rate limit
 * bucket (L-29). Every route is the caller's own: there is no user id in any path.
 */
@Controller('me')
export class MeNotificationsController {
  constructor(
    private readonly devices: DevicesService,
    private readonly preferences: PreferencesService,
    private readonly email: NoticeEmailService,
  ) {}

  @Get('devices')
  @Access({ realm: 'app', auth: 'session', states: DEVICE_STATES, role: 'any' })
  async listDevices(@CurrentUser() actor: UserActor): Promise<DeviceList> {
    return { data: await this.devices.list(actor.userId) };
  }

  @Post('devices')
  @Access({ realm: 'app', auth: 'session', states: DEVICE_STATES, role: 'any' })
  async register(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(RegisterDevice)) body: RegisterDevice,
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Device> {
    // The app sends its platform twice (header and body); a disagreement is a broken client.
    const header = req.get(HEADER.platform);
    if (header && header !== body.platform) {
      throw new ApiError('VALIDATION_FAILED', { field: 'platform' });
    }
    const { device, created } = await this.devices.register(actor.userId, actor.sessionId, body);
    res.status(created ? 201 : 200);
    return device;
  }

  @Delete('devices/:id')
  @HttpCode(204)
  @Access({ realm: 'app', auth: 'session', states: DEVICE_STATES, role: 'any' })
  async remove(
    @CurrentUser() actor: UserActor,
    @Param('id', new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') }))
    id: string,
  ): Promise<void> {
    await this.devices.remove(actor.userId, id);
  }

  @Get('notification-preferences')
  @Access({ realm: 'app', auth: 'session', states: ['active', 'suspended'], role: 'any' })
  getPreferences(
    @CurrentUser() actor: UserActor,
    @Query(new ZodPipe(PreferencesQuery)) query: PreferencesQuery,
  ): Promise<NotificationPreferences> {
    return this.preferences.get(actor.userId, query);
  }

  @Put('notification-preferences')
  @Access({ realm: 'app', auth: 'session', states: ['active'], role: 'any' })
  updatePreferences(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(UpdatePreferences)) body: UpdatePreferences,
    @Query(new ZodPipe(PreferencesQuery)) query: PreferencesQuery,
  ): Promise<NotificationPreferences> {
    return this.preferences.update(actor, body, query);
  }

  /**
   * W4.05: set the address notices go to; a code is mailed by the worker (202). Mails per person per
   * day come from `limits.rate.email_verify_request_per_24h` (seed 001, 08 section 1.13). 404 while
   * email notices are off (EMAIL_PROVIDER disabled, D-RM-10).
   */
  @Put('email')
  @HttpCode(202)
  @Access({ realm: 'app', auth: 'session', states: ['active'], role: 'any' })
  @RateLimit({
    id: 'L-EMAIL-SET',
    limit: 5,
    windowS: 86_400,
    key: 'user',
    limitSetting: 'email_verify_request_per_24h',
  })
  setEmail(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(SetNoticeEmail)) body: SetNoticeEmail,
  ): Promise<NoticeEmail> {
    return this.email.set(actor.userId, body.email);
  }

  /** W4.05: the code from the mail. Tries per person per hour from `limits.rate.email_verify_per_hour`. */
  @Post('email/verify')
  @HttpCode(200)
  @Access({ realm: 'app', auth: 'session', states: ['active'], role: 'any' })
  @RateLimit({
    id: 'L-EMAIL-VERIFY',
    limit: 10,
    windowS: 3_600,
    key: 'user',
    limitSetting: 'email_verify_per_hour',
  })
  verifyEmail(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(VerifyNoticeEmail)) body: VerifyNoticeEmail,
  ): Promise<NoticeEmail> {
    return this.email.verify(actor.userId, body.token);
  }

  @Get('badges')
  @Access({ realm: 'app', auth: 'session', states: DEVICE_STATES, role: 'any' })
  badges(@CurrentUser() actor: UserActor): Promise<Badges> {
    return this.preferences.badges(actor);
  }
}
