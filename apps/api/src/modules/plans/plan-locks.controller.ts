import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { Lock, type PlanLockList, type PlanLockView } from '@tatva/contracts';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { PlanLocksService } from './plan-locks.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
const READ = {
  realm: 'app',
  auth: 'session',
  states: ['active', 'suspended'],
  role: 'any',
} as const;
const WRITE = { realm: 'app', auth: 'session', states: ['active'], role: 'any' } as const;
const L_PLAN = {
  id: 'L-PLAN',
  limit: 60,
  windowS: 60,
  key: 'user',
  limitSetting: 'design_write_per_min',
} as const;

/** Scenario 2 W1.07: the locks a plan keeps (`GET`, `POST`, `DELETE /plans/{id}/locks`). */
@Controller('plans')
@WebSession()
export class PlanLocksController {
  constructor(private readonly locks: PlanLocksService) {}

  @Get(':id/locks')
  @Access(READ)
  list(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<PlanLockList> {
    return this.locks.list(actor, id);
  }

  @Post(':id/locks')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  @HttpCode(201)
  add(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(Lock)) body: Lock,
  ): Promise<PlanLockView> {
    return this.locks.add(actor, id, body);
  }

  @Delete(':id/locks/:lockId')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  @HttpCode(204)
  async remove(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('lockId') lockId: string,
  ): Promise<void> {
    if (lockId.length < 1 || lockId.length > 64) throw new ApiError('NOT_FOUND');
    await this.locks.remove(actor, id, lockId);
  }
}
