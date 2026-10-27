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
  type NotificationPreferences,
  PreferencesQuery,
  RegisterDevice,
  UpdatePreferences,
} from '@tatva/contracts';
import type { Request, Response } from 'express';
import { Access } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { DevicesService } from './devices.service';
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
    return this.preferences.get(actor.userId, query.installation_id);
  }

  @Put('notification-preferences')
  @Access({ realm: 'app', auth: 'session', states: ['active'], role: 'any' })
  updatePreferences(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(UpdatePreferences)) body: UpdatePreferences,
    @Query(new ZodPipe(PreferencesQuery)) query: PreferencesQuery,
  ): Promise<NotificationPreferences> {
    return this.preferences.update(actor, body, query.installation_id);
  }

  @Get('badges')
  @Access({ realm: 'app', auth: 'session', states: DEVICE_STATES, role: 'any' })
  badges(@CurrentUser() actor: UserActor): Promise<Badges> {
    return this.preferences.badges(actor);
  }
}
