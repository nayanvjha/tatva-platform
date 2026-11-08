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
} from '@nestjs/common';
import {
  CreatePlan,
  GeneratePlanRequest,
  SavePlan,
  type GeneratePlanResult,
  type PlanDetail,
  type PlanAiStatus,
  type PlanList,
  type PlanStatus,
} from '@tatva/contracts';
import { Access } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { PlanAiService } from './plan-ai.service';
import { PlansService } from './plans.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
const READ = {
  realm: 'app',
  auth: 'session',
  states: ['active', 'suspended'],
  role: 'any',
} as const;
const WRITE = { realm: 'app', auth: 'session', states: ['active'], role: 'any' } as const;

/** Plan writes share the design write rate (`limits.rate.design_write_per_min`, seed 019). */
const L_PLAN = {
  id: 'L-PLAN',
  limit: 60,
  windowS: 60,
  key: 'user',
  limitSetting: 'design_write_per_min',
} as const;

/**
 * Plan Studio API (PS1.6, 32-AI-DESIGN-STUDIO/03 §2). `status` and `generate` are declared before
 * `:id`. Body size is bounded by the contract limits (400 walls, 200 openings, 100 rooms).
 */
@Controller('plans')
export class PlansController {
  constructor(
    private readonly plans: PlansService,
    private readonly planAi: PlanAiService,
  ) {}

  @Get('status')
  @Access({ realm: 'app', auth: 'optional' })
  status(): Promise<PlanStatus> {
    return this.plans.status();
  }

  /**
   * DS-042 (D-DS-205): the Studio AI capabilities for this member, each with the gateway's reason.
   * Behind `features.plan_studio` (404 when off, as every plan route). Reads no plan. With the
   * seeds every capability reads off.
   */
  @Get('ai/status')
  @Access(READ)
  async aiStatus(@CurrentUser() actor: UserActor): Promise<PlanAiStatus> {
    await this.plans.assertOn();
    return this.planAi.status(actor);
  }

  @Post('generate')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  @HttpCode(200)
  generate(
    @Body(new ZodPipe(GeneratePlanRequest)) body: GeneratePlanRequest,
  ): Promise<GeneratePlanResult> {
    return this.plans.generate(body.brief, body.site, body.engine);
  }

  @Get()
  @Access(READ)
  list(@CurrentUser() actor: UserActor): Promise<PlanList> {
    return this.plans.list(actor);
  }

  @Post()
  @Access(WRITE)
  @RateLimit(L_PLAN)
  create(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(CreatePlan)) body: CreatePlan,
  ): Promise<PlanDetail> {
    return this.plans.create(actor, body);
  }

  @Get(':id')
  @Access(READ)
  get(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<PlanDetail> {
    return this.plans.get(actor, id);
  }

  @Put(':id')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  save(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(SavePlan)) body: SavePlan,
  ): Promise<PlanDetail> {
    return this.plans.save(actor, id, body);
  }

  @Delete(':id')
  @Access(WRITE)
  @RateLimit(L_PLAN)
  @HttpCode(204)
  async remove(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<void> {
    await this.plans.remove(actor, id);
  }
}
