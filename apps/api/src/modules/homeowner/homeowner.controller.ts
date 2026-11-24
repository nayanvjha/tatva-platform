import { Body, Controller, Get, Patch } from '@nestjs/common';
import { UpdateHomeownerProfile, type HomeownerProfile } from '@tatva/contracts';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { HomeownerService } from './homeowner.service';

/** 08 §2.2 homeowner preferences (H-04, A-09). G-04: also the web cookie (`/welcome/area`). */
@Controller('me/homeowner-profile')
export class HomeownerController {
  constructor(private readonly homeowner: HomeownerService) {}

  /** Role held is enough (not active), so Account can show it (08 §2.2). */
  @Get()
  @Access({ realm: 'app', auth: 'session', states: ['active', 'suspended'], role: 'any' })
  @WebSession()
  get(@CurrentUser() actor: UserActor): Promise<HomeownerProfile> {
    return this.homeowner.get(actor.userId);
  }

  @Patch()
  @Access({ realm: 'app', auth: 'session', states: ['active'], role: 'homeowner' })
  @WebSession()
  update(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(UpdateHomeownerProfile)) body: UpdateHomeownerProfile,
  ): Promise<HomeownerProfile> {
    return this.homeowner.update(actor.userId, body);
  }
}
