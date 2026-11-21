import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  CreateHomeProject,
  CreateHomeProjectStep,
  DuplicateHomeProject,
  HomeProjectListQuery,
  UpdateHomeProject,
  UpdateHomeProjectStep,
  type HomeProjectDetail,
  type HomeProjectList,
  type HomeProjectPeople,
  type HomeProjectSteps,
} from '@tatva/contracts';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { HomeProjectTeamService } from './home-project-team.service';
import { HomeProjectsService } from './home-projects.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
const READ = {
  realm: 'app',
  auth: 'session',
  states: ['active', 'suspended'],
  role: 'any',
} as const;
const WRITE = { realm: 'app', auth: 'session', states: ['active'], role: 'any' } as const;
/** Writes share the plan write rate (`limits.rate.design_write_per_min`, L-PLAN). */
const L_PLAN = {
  id: 'L-PLAN',
  limit: 60,
  windowS: 60,
  key: 'user',
  limitSetting: 'design_write_per_min',
} as const;

/**
 * BF-081 running DS-009: home projects, the list above plans. Owner only, behind
 * `features.plan_studio` (404 when off), and reachable with the web session (DS-008).
 */
@Controller('home-projects')
@WebSession()
export class HomeProjectsController {
  constructor(
    private readonly projects: HomeProjectsService,
    private readonly team: HomeProjectTeamService,
  ) {}

  @Get()
  @Access(READ)
  list(
    @CurrentUser() actor: UserActor,
    @Query(new ZodPipe(HomeProjectListQuery)) query: HomeProjectListQuery,
  ): Promise<HomeProjectList> {
    return this.projects.list(actor, query);
  }

  @Post()
  @Access(WRITE)
  @RateLimit(L_PLAN)
  create(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(CreateHomeProject)) body: CreateHomeProject,
  ): Promise<HomeProjectDetail> {
    return this.projects.create(actor, body);
  }

  @Get(':id')
  @Access(READ)
  get(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<HomeProjectDetail> {
    return this.projects.get(actor, id);
  }

  @Patch(':id')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  update(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(UpdateHomeProject)) body: UpdateHomeProject,
  ): Promise<HomeProjectDetail> {
    return this.projects.update(actor, id, body);
  }

  @Post(':id/duplicate')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  duplicate(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(DuplicateHomeProject)) body: DuplicateHomeProject,
  ): Promise<HomeProjectDetail> {
    return this.projects.duplicate(actor, id, body);
  }

  @Post(':id/archive')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  @HttpCode(200)
  archive(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
  ): Promise<HomeProjectDetail> {
    return this.projects.archive(actor, id, true);
  }

  @Post(':id/restore')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  @HttpCode(200)
  restore(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
  ): Promise<HomeProjectDetail> {
    return this.projects.archive(actor, id, false);
  }

  @Delete(':id')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  @HttpCode(204)
  async remove(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<void> {
    await this.projects.remove(actor, id);
  }
  // EC-018 (spec EC-J-01, EC-J-06, 12.11 rule 1): the people on the project and its checklist.

  @Get(':id/people')
  @Access(READ)
  people(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
  ): Promise<HomeProjectPeople> {
    return this.team.people(actor, id);
  }

  @Get(':id/steps')
  @Access(READ)
  steps(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<HomeProjectSteps> {
    return this.team.steps(actor, id);
  }

  @Post(':id/steps')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  @HttpCode(201)
  addStep(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(CreateHomeProjectStep)) body: CreateHomeProjectStep,
  ): Promise<HomeProjectSteps> {
    return this.team.addStep(actor, id, body);
  }

  @Patch(':id/steps/:stepId')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  updateStep(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('stepId', uuid) stepId: string,
    @Body(new ZodPipe(UpdateHomeProjectStep)) body: UpdateHomeProjectStep,
  ): Promise<HomeProjectSteps> {
    return this.team.updateStep(actor, id, stepId, body);
  }

  @Delete(':id/steps/:stepId')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  @HttpCode(204)
  async removeStep(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('stepId', uuid) stepId: string,
  ): Promise<void> {
    await this.team.removeStep(actor, id, stepId);
  }
}
