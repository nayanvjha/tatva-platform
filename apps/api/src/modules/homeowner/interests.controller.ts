import { Body, Controller, Get, Put } from '@nestjs/common';
import { PutInterests, type Interests } from '@tatva/contracts';
import { Access } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { InterestsService } from './interests.service';

/**
 * ST-05 Interests (Track C Part 6a, D-TC-94 to D-TC-96). Homeowners only, as MB-7's preferences;
 * the MB-7 routes `GET` and `PUT /me/canvas-preferences` keep working unchanged beside these.
 */
@Controller('me/interests')
export class InterestsController {
  constructor(private readonly interests: InterestsService) {}

  @Get()
  @Access({ realm: 'app', auth: 'session', states: ['active'], role: 'homeowner' })
  get(@CurrentUser() actor: UserActor): Promise<Interests> {
    return this.interests.get(actor.userId);
  }

  @Put()
  @Access({ realm: 'app', auth: 'session', states: ['active'], role: 'homeowner' })
  put(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(PutInterests)) body: PutInterests,
  ): Promise<Interests> {
    return this.interests.put(actor.userId, body);
  }
}
