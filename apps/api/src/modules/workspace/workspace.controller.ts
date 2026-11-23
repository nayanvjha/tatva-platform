import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import type {
  WorkspaceProject,
  WorkspaceProjectList,
  WorkspaceRoomTypeList,
  WorkspaceRun,
  WorkspaceStyleList,
} from '@tatva/contracts';
import type { Response } from 'express';
import { Access, Public, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { WorkspaceService } from './workspace.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });

/** Homeowners only, as every redesign route (`redesign.controller.ts`). */
const HOMEOWNER = { realm: 'app', auth: 'session', states: ['active'], role: 'homeowner' } as const;
/** The `ai.read` and `ai.write` limits (L-40, L-41), as the redesign routes. */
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
/** Public data reads per IP, as `GET /rooms/shared/:token` (D-ARD-14 guest preview). */
const L_WORKSPACE_PUBLIC = {
  id: 'L-WORKSPACE-PUBLIC',
  limit: 30,
  windowS: 60,
  key: 'ip',
  limitSetting: 'plan_share_read_per_ip_min',
} as const;

/**
 * ARD 03C: the AI Redesign workspace (D-ARD-01). Every member route is HOMEOWNER, accepts the web
 * member cookie (CSRF on writes) and answers 404 while `ai_workspace` is off. Bodies are checked in
 * the service after the flag and the owner, so a switched-off or foreign project is always 404.
 * Not here yet (added with their engines, no stubs): references (P08), edits and segments (P09),
 * turns (P10), scene (P11).
 */
@Controller('workspace')
export class WorkspaceController {
  constructor(private readonly workspace: WorkspaceService) {}

  @Get('projects')
  @Access(HOMEOWNER)
  @WebSession()
  @RateLimit(AI_READ)
  list(@CurrentUser() actor: UserActor, @Query() query: unknown): Promise<WorkspaceProjectList> {
    return this.workspace.list(actor, query);
  }

  @Post('projects')
  @Access(HOMEOWNER)
  @WebSession()
  @RateLimit(AI_WRITE)
  async create(
    @CurrentUser() actor: UserActor,
    @Body() body: unknown,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<WorkspaceProject> {
    const { status, project } = await this.workspace.create(actor, body, key);
    res.status(status);
    res.setHeader('Location', `/api/v1/workspace/projects/${project.id}`);
    return project;
  }

  @Get('projects/:id')
  @Access(HOMEOWNER)
  @WebSession()
  @RateLimit(AI_READ)
  get(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<WorkspaceProject> {
    return this.workspace.get(actor, id);
  }

  @Patch('projects/:id')
  @Access(HOMEOWNER)
  @WebSession()
  @RateLimit(AI_WRITE)
  update(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body() body: unknown,
  ): Promise<WorkspaceProject> {
    return this.workspace.update(actor, id, body);
  }

  @Delete('projects/:id')
  @Access(HOMEOWNER)
  @WebSession()
  @RateLimit(AI_WRITE)
  @HttpCode(204)
  async remove(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<void> {
    await this.workspace.remove(actor, id);
  }

  @Post('projects/:id/generations')
  @Access(HOMEOWNER)
  @WebSession()
  @RateLimit(AI_WRITE)
  @HttpCode(202)
  async generate(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body() body: unknown,
    @Res({ passthrough: true }) res: Response,
  ): Promise<WorkspaceRun> {
    const { run, replayed } = await this.workspace.generate(actor, id, body);
    res.setHeader('Location', `/api/v1/workspace/projects/${id}`);
    if (replayed) res.setHeader('Idempotent-Replayed', 'true');
    return run;
  }

  @Post('projects/:id/versions/:versionId/keep')
  @Access(HOMEOWNER)
  @WebSession()
  @RateLimit(AI_WRITE)
  @HttpCode(200)
  keep(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('versionId', uuid) versionId: string,
  ): Promise<WorkspaceProject> {
    return this.workspace.keep(actor, id, versionId);
  }

  /** Public (D-ARD-14: the signed-out web preview shows every setting). Active styles only. */
  @Get('styles')
  @Public()
  @RateLimit(L_WORKSPACE_PUBLIC)
  @Header('Cache-Control', 'public, max-age=60')
  async styles(): Promise<WorkspaceStyleList> {
    await this.workspace.assertWorkspaceOn();
    return this.workspace.styles();
  }

  /** Public: the fixed room type list, Indian rooms first (D-ARD-19). */
  @Get('room-types')
  @Public()
  @RateLimit(L_WORKSPACE_PUBLIC)
  @Header('Cache-Control', 'public, max-age=60')
  async roomTypes(): Promise<WorkspaceRoomTypeList> {
    await this.workspace.assertWorkspaceOn();
    return this.workspace.roomTypes();
  }
}
