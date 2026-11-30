import { Controller, Get, Inject, Param, ParseUUIDPipe, Query } from '@nestjs/common';
import type {
  ApproximateSceneCheck,
  FromThisDesign,
  WorkspaceDesignStatuses,
  WorkspaceSceneSizes,
} from '@tatva/contracts';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { WorkspaceSceneService } from './workspace-scene.service';
import { ownProject } from './workspace-sql';
import type { DbHandle } from '@tatva/db';
import { DB } from '../../infra/infra.module';
import { FeatureFlagsService } from '../settings/feature-flags.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
const HOMEOWNER = { realm: 'app', auth: 'session', states: ['active'], role: 'homeowner' } as const;
const AI_READ = {
  id: 'L-40',
  limit: 120,
  windowS: 60,
  key: 'user',
  limitSetting: 'ai_read_per_min',
} as const;

/**
 * T2-7: "Plan this room in 3D" from an AI concept. Read routes only, each 404 while
 * `ai_workspace_scene` (which needs `ai_workspace` and `design_canvas`) is off. No AI call.
 */
@Controller('workspace')
export class WorkspaceSpatialController {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    private readonly scenes: WorkspaceSceneService,
    private readonly features: FeatureFlagsService,
  ) {}

  private async own(actor: UserActor, projectId: string): Promise<void> {
    await this.scenes.assertOn();
    if (!(await ownProject(this.db.sql, actor.userId, projectId))) throw new ApiError('NOT_FOUND');
  }

  /** T2-7a: the sizes typed for this project's newest approximate room, to prefill the sheet. */
  @Get('projects/:id/scene-sizes')
  @Access(HOMEOWNER)
  @WebSession()
  @RateLimit(AI_READ)
  async sizes(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
  ): Promise<WorkspaceSceneSizes> {
    await this.own(actor, id);
    return this.scenes.sizes(actor.userId, id);
  }

  /** T2-7b, T2-7c: the concept's pieces in one room and up to three clearance lines. */
  @Get('projects/:id/scenes/:designId/check')
  @Access(HOMEOWNER)
  @WebSession()
  @RateLimit(AI_READ)
  async check(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('designId', uuid) designId: string,
  ): Promise<ApproximateSceneCheck> {
    await this.own(actor, id);
    return this.scenes.check(actor.userId, id, designId);
  }

  /**
   * AI3-02: the honest status of every made concept and every room made from this project. 404
   * while `ai_workspace` is off or for a project that is not the caller's. A new route, so no
   * payload an installed phone parses strictly gains a key.
   */
  @Get('projects/:id/design-status')
  @Access(HOMEOWNER)
  @WebSession()
  @RateLimit(AI_READ)
  async designStatus(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
  ): Promise<WorkspaceDesignStatuses> {
    await this.features.assertOn('ai_workspace');
    if (!(await ownProject(this.db.sql, actor.userId, id))) throw new ApiError('NOT_FOUND');
    return this.scenes.designStatuses(actor.userId, id);
  }

  /** T2-7d: "From this design": rooms and moodboards made from the same concept. */
  @Get('from-design')
  @Access(HOMEOWNER)
  @WebSession()
  @RateLimit(AI_READ)
  async fromDesign(
    @CurrentUser() actor: UserActor,
    @Query() query: unknown,
  ): Promise<FromThisDesign> {
    await this.scenes.assertOn();
    return this.scenes.fromDesign(actor.userId, query);
  }
}
