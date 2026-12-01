import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ConfirmRequirement, type RequirementList, type RequirementRow } from '@tatva/contracts';
import { z } from 'zod';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { RequirementsService } from './requirements.service';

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
const ListQuery = z.object({ plan_id: z.uuid().optional() }).strict();

/** Scenario 2 W1.10: the requirement list with Met, Open and Conflict, and confirmations. */
@Controller('home-projects')
@WebSession()
export class ProjectRequirementsController {
  constructor(private readonly requirements: RequirementsService) {}

  @Get(':id/requirements')
  @Access(READ)
  list(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Query(new ZodPipe(ListQuery)) q: z.infer<typeof ListQuery>,
  ): Promise<RequirementList> {
    return this.requirements.list(actor, id, q.plan_id ?? null);
  }

  @Post(':id/requirements/confirmations')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  @HttpCode(201)
  confirm(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(ConfirmRequirement)) body: ConfirmRequirement,
  ): Promise<RequirementRow> {
    return this.requirements.confirm(actor, id, body);
  }

  @Delete(':id/requirements/confirmations/:key')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  @HttpCode(204)
  async withdraw(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('key') key: string,
  ): Promise<void> {
    if (key.length < 1 || key.length > 80) throw new ApiError('NOT_FOUND');
    await this.requirements.withdraw(actor, id, key);
  }
}
