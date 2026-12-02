import { Body, Controller, Headers, HttpCode, Post } from '@nestjs/common';
import type { SpatialPlanResult } from '@tatva/contracts';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { SpatialPlanService } from './spatial-plan.service';

/** Homeowners only, as every workspace route. */
const HOMEOWNER = { realm: 'app', auth: 'session', states: ['active'], role: 'homeowner' } as const;
/** The `ai.write` limit (L-41), as the workspace write routes. */
const AI_WRITE = {
  id: 'L-41',
  limit: 20,
  windowS: 60,
  key: 'user',
  limitSetting: 'ai_write_per_min',
} as const;

/**
 * AI3-11: "Plan a room from its sizes". 404 while `spatial_plan` (which needs `ai_workspace_scene`)
 * is off. No path id: the room is the caller's own new room designer project; a
 * `workspace_project_id` in the body that is not the caller's answers 404.
 */
@Controller('workspace')
export class SpatialPlanController {
  constructor(private readonly plans: SpatialPlanService) {}

  /**
   * 201 the plan (room, clearance lines, layout words, explanation, concept run or why none
   * started); 400 (strict body; Idempotency-Key when a concept is asked for); 404; 409 at the room
   * designer project limit; 422 sizes or openings that cannot make a room; 429 (L-41).
   */
  @Post('spatial-plans')
  @Access(HOMEOWNER)
  @WebSession()
  @RateLimit(AI_WRITE)
  @HttpCode(201)
  create(
    @CurrentUser() actor: UserActor,
    @Body() body: unknown,
    @Headers('idempotency-key') key: string | undefined,
  ): Promise<SpatialPlanResult> {
    return this.plans.create(actor, body, key);
  }
}
