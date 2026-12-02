import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import {
  ValidateProjectRequest,
  type EngineeringCheckLatest,
  type EngineeringCheckRun,
} from '@tatva/contracts';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { EngineeringChecksService } from './engineering-checks.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
/** Homeowners only, as every workspace route. */
const HOMEOWNER = { realm: 'app', auth: 'session', states: ['active'], role: 'homeowner' } as const;
/** The `ai.read` and `ai.write` limits (L-40, L-41), as the workspace routes. */
const AI_READ = {
  id: 'L-40',
  limit: 120,
  windowS: 60,
  key: 'user',
  limitSetting: 'ai_read_per_min',
} as const;
const AI_WRITE = {
  id: 'L-41',
  limit: 20,
  windowS: 60,
  key: 'user',
  limitSetting: 'ai_write_per_min',
} as const;

/**
 * AI3-10: engineering checks on a workspace project ("Checks" in the Spec tab). Both routes answer
 * 404 while `validation_records` (which needs `design_spec`) is off, and for a project that is not
 * the caller's. The flag and the owner are checked before the body (404 before 400). No Tatva AI
 * call: code runs the checks and writes the records.
 */
@Controller('workspace')
export class EngineeringChecksController {
  constructor(private readonly checks: EngineeringChecksService) {}

  /** 200 the newest run or null; 400 for any query key; 404; 429 (L-40). */
  @Get('projects/:id/validation')
  @Access(HOMEOWNER)
  @WebSession()
  @RateLimit(AI_READ)
  latest(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Query() query: unknown,
  ): Promise<EngineeringCheckLatest> {
    return this.checks.latest(actor, id, query);
  }

  /** 201 the run with its records; 400; 404; 429 (L-41). */
  @Post('projects/:id/validate')
  @Access(HOMEOWNER)
  @WebSession()
  @RateLimit(AI_WRITE)
  @HttpCode(201)
  async validate(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body() body: unknown,
  ): Promise<EngineeringCheckRun> {
    const project = await this.checks.assertProject(actor, id);
    const parsed = new ZodPipe(ValidateProjectRequest).transform(body ?? {});
    return this.checks.validate(actor, project, parsed);
  }
}
