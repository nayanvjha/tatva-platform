import { Body, Controller, Get, Put } from '@nestjs/common';
import { PutCanvasPreferences, type CanvasPreferences } from '@tatva/contracts';
import { Access } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { CanvasPreferencesService } from './canvas-preferences.service';

/**
 * MB-7 Ideas preferences (prompt 08 section 5.1). Homeowners only: a professional viewing C-01 sees
 * the unfiltered feed (Canvas tab design 70.7). A separate route from `me/homeowner-profile` because
 * installed builds parse that response strictly (D-MB7-05).
 */
@Controller('me/canvas-preferences')
export class CanvasPreferencesController {
  constructor(private readonly prefs: CanvasPreferencesService) {}

  @Get()
  @Access({ realm: 'app', auth: 'session', states: ['active'], role: 'homeowner' })
  get(@CurrentUser() actor: UserActor): Promise<CanvasPreferences> {
    return this.prefs.get(actor.userId);
  }

  @Put()
  @Access({ realm: 'app', auth: 'session', states: ['active'], role: 'homeowner' })
  put(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(PutCanvasPreferences)) body: PutCanvasPreferences,
  ): Promise<CanvasPreferences> {
    return this.prefs.put(actor.userId, body);
  }
}
