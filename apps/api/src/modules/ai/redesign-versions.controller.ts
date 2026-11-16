import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import {
  DuplicateRedesignVersion,
  RestoreRedesignVersion,
  UpdateRedesignVersion,
  type RedesignVersion,
  type RedesignVersionList,
} from '@tatva/contracts';
import { Access } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { RedesignVersionsService } from './redesign-versions.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });

/** Homeowners only, as redesigns (EC-009). */
const HOMEOWNER = { realm: 'app', auth: 'session', states: ['active'], role: 'homeowner' } as const;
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
 * EC-011 versions of a room redesign (home design ecosystem Prompt 011, spec EC-R-10). 404 while
 * `ai_redesign` is off. Nothing here calls a provider, so it works without a key.
 */
@Controller('rooms')
export class RedesignVersionsController {
  constructor(private readonly versions: RedesignVersionsService) {}

  @Get('projects/:projectId/versions')
  @Access(HOMEOWNER)
  @RateLimit(AI_READ)
  list(
    @CurrentUser() actor: UserActor,
    @Param('projectId', uuid) projectId: string,
  ): Promise<RedesignVersionList> {
    return this.versions.list(actor, projectId);
  }

  @Post('versions/:versionId/restore')
  @Access(HOMEOWNER)
  @RateLimit(AI_WRITE)
  @HttpCode(200)
  restore(
    @CurrentUser() actor: UserActor,
    @Param('versionId', uuid) versionId: string,
    @Body(new ZodPipe(RestoreRedesignVersion)) body: RestoreRedesignVersion,
  ): Promise<RedesignVersionList> {
    return this.versions.restore(actor, versionId, body.expected_current_version_id);
  }

  @Patch('versions/:versionId')
  @Access(HOMEOWNER)
  @RateLimit(AI_WRITE)
  note(
    @CurrentUser() actor: UserActor,
    @Param('versionId', uuid) versionId: string,
    @Body(new ZodPipe(UpdateRedesignVersion)) body: UpdateRedesignVersion,
  ): Promise<RedesignVersion> {
    return this.versions.note(actor, versionId, body.note);
  }

  @Post('versions/:versionId/duplicate')
  @Access(HOMEOWNER)
  @RateLimit(AI_WRITE)
  @HttpCode(201)
  duplicate(
    @CurrentUser() actor: UserActor,
    @Param('versionId', uuid) versionId: string,
    @Body(new ZodPipe(DuplicateRedesignVersion)) body: DuplicateRedesignVersion,
  ): Promise<RedesignVersionList> {
    return this.versions.duplicate(actor, versionId, body);
  }
}
