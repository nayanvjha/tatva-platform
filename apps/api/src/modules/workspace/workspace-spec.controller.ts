import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import type { DesignSpec, DesignSpecExport } from '@tatva/contracts';
import type { Response } from 'express';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { WorkspaceSpecService } from './workspace-spec.service';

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
 * AI3-08: the dimensioned design specification ("Spec" tab) and its PDF. Every route 404s while
 * `design_spec` (which needs `ai_workspace`) is off or for a project that is not the caller's.
 * No Tatva AI call.
 */
@Controller('workspace')
export class WorkspaceSpecController {
  constructor(private readonly specs: WorkspaceSpecService) {}

  /** 200 `DesignSpec`; 400 for any query key; 404; 429 (L-40). */
  @Get('projects/:id/spec')
  @Access(HOMEOWNER)
  @WebSession()
  @RateLimit(AI_READ)
  spec(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Query() query: unknown,
  ): Promise<DesignSpec> {
    return this.specs.spec(actor, id, query);
  }

  /**
   * The spec as a PDF through J-41. 201 a new export, 200 the active one; 400 for any body key;
   * 409 `INVALID_STATE` before the project has a version; 404; 429 (L-41).
   */
  @Post('projects/:id/spec/exports')
  @Access(HOMEOWNER)
  @WebSession()
  @RateLimit(AI_WRITE)
  async createExport(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<DesignSpecExport> {
    const out = await this.specs.createExport(actor, id, body);
    res.status(out.status);
    return out.body;
  }

  /** The export with a fresh signed link while ready; 404 after the sweep. */
  @Get('projects/:id/spec/exports/:exportId')
  @Access(HOMEOWNER)
  @WebSession()
  @RateLimit(AI_READ)
  getExport(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('exportId', uuid) exportId: string,
  ): Promise<DesignSpecExport> {
    return this.specs.getExport(actor, id, exportId);
  }
}
