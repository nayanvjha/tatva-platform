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
  Res,
} from '@nestjs/common';
import {
  CreateRedesignExport,
  DuplicateRedesignVersion,
  type RedesignExport,
  RestoreRedesignVersion,
  UpdateRedesignVersion,
  type RedesignVersion,
  type RedesignVersionList,
} from '@tatva/contracts';
import type { Response } from 'express';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { RedesignExportsService } from './redesign-exports.service';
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
 * ARD 03C (web parity): every route also accepts the web member cookie; writes then pass the CSRF
 * check (`@WebSession()` at class level, as `RedesignSharesController`).
 */
@Controller('rooms')
@WebSession()
export class RedesignVersionsController {
  constructor(
    private readonly versions: RedesignVersionsService,
    private readonly exports: RedesignExportsService,
  ) {}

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
    return this.versions.note(actor, versionId, body);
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

  /**
   * EC-011a (spec EC-R-11): a PNG of a version made with AI with the "Made with Tatva AI" mark, drawn by
   * J-41. 201 for a new export, 200 for the one of this kind already being made.
   */
  @Post('versions/:versionId/exports')
  @Access(HOMEOWNER)
  @RateLimit(AI_WRITE)
  async createExport(
    @CurrentUser() actor: UserActor,
    @Param('versionId', uuid) versionId: string,
    @Body(new ZodPipe(CreateRedesignExport)) body: CreateRedesignExport,
    @Res({ passthrough: true }) res: Response,
  ): Promise<RedesignExport> {
    const result = await this.exports.create(actor, versionId, body);
    res.status(result.status);
    return result.body;
  }

  @Get('exports/:exportId')
  @Access(HOMEOWNER)
  @RateLimit(AI_READ)
  getExport(
    @CurrentUser() actor: UserActor,
    @Param('exportId', uuid) exportId: string,
  ): Promise<RedesignExport> {
    return this.exports.get(actor, exportId);
  }

  @Delete('exports/:exportId')
  @Access(HOMEOWNER)
  @RateLimit(AI_WRITE)
  @HttpCode(204)
  async removeExport(
    @CurrentUser() actor: UserActor,
    @Param('exportId', uuid) exportId: string,
  ): Promise<void> {
    await this.exports.remove(actor, exportId);
  }
}
