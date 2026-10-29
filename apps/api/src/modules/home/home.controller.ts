import { Controller, Get } from '@nestjs/common';
import type { HomeContinue } from '@tatva/contracts';
import { Access } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { HomeContinueService } from './home-continue.service';

/** H-11 (A1, prompt 70.2): the homeowner's continue sources; L-29 (the authenticated default). */
@Controller('home')
export class HomeContinueController {
  constructor(private readonly home: HomeContinueService) {}

  @Get('continue')
  @Access({ realm: 'app', auth: 'session', states: ['active'], role: 'homeowner' })
  continue(@CurrentUser() actor: UserActor): Promise<HomeContinue> {
    return this.home.continue(actor.userId);
  }
}
