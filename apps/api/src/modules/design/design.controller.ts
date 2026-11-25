import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
  Res,
} from '@nestjs/common';
import {
  AdaptRequest,
  AssistantLayoutsRequest,
  AssistantTurnRequest,
  BenchRequest,
  CreateDesignProject,
  DesignExportQuery,
  SaveDesignSceneAny,
  ShareDesignRequest,
  ShareTokenParam,
  type AdaptResult,
  type AdaptResultV2,
  type AssistantLayoutsResult,
  type AssistantSession,
  type AssistantTurnResult,
  type BenchProposal,
  type DesignExport,
  type DesignLibrary,
  type DesignProject,
  type DesignProjectList,
  type DesignProjectV2,
  type DesignStatus,
  type DesignVersionList,
  type ShareDesignResult,
  type SharedDesign,
  type SharedDesignV2,
} from '@tatva/contracts';
import type { Response } from 'express';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { DesignOrchestratorService } from './design-orchestrator.service';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { DesignService } from './design.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });

const READ = {
  realm: 'app',
  auth: 'session',
  states: ['active', 'suspended'],
  role: 'any',
} as const;
const WRITE = { realm: 'app', auth: 'session', states: ['active'], role: 'any' } as const;

/** Design writes per member per minute, from `limits.rate.design_write_per_min` (seed 019). */
const L_DESIGN = {
  id: 'L-DESIGN',
  limit: 60,
  windowS: 60,
  key: 'user',
  limitSetting: 'design_write_per_min',
} as const;

/**
 * AI design slice (26-AI-DESIGN-PLATFORM doc 03 §5). Scenes on the wire follow
 * `x-tatva-scene-versions` (TB-8, D-TB-56): v2 only for a client that lists 2, else v1. Fixed paths (`status`, `library`, `shared`)
 * are declared before `projects/:id`.
 */
@Controller('design')
export class DesignController {
  constructor(
    private readonly design: DesignService,
    private readonly assistant: DesignOrchestratorService,
    private readonly features: FeatureFlagsService,
  ) {}

  @Get('status')
  @Access({ realm: 'app', auth: 'optional' })
  status(): Promise<DesignStatus> {
    return this.design.status();
  }

  @Get('library')
  @Access(READ)
  library(): Promise<DesignLibrary> {
    return this.design.library();
  }

  @Get('shared/:token')
  @Access({ realm: 'app', auth: 'optional' })
  shared(
    @Param('token', new ZodPipe(ShareTokenParam)) token: string,
  ): Promise<SharedDesign | SharedDesignV2> {
    return this.design.shared(token);
  }

  @Get('projects')
  @Access(READ)
  list(@CurrentUser() actor: UserActor): Promise<DesignProjectList> {
    return this.design.list(actor);
  }

  @Post('projects')
  @Access(WRITE)
  @RateLimit(L_DESIGN)
  async create(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(CreateDesignProject)) body: CreateDesignProject,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<DesignProject | DesignProjectV2> {
    const result = await this.design.create(actor, body, key);
    res.status(result.status);
    if (result.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return result.body;
  }

  /** Read-only, so the web may read it with the member cookie (ARD 11: the approximate room preview). */
  @Get('projects/:id')
  @Access(READ)
  @WebSession()
  get(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
  ): Promise<DesignProject | DesignProjectV2> {
    return this.design.get(actor, id);
  }

  @Put('projects/:id/scene')
  @Access(WRITE)
  @RateLimit(L_DESIGN)
  save(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(SaveDesignSceneAny)) body: SaveDesignSceneAny,
  ): Promise<DesignProject | DesignProjectV2> {
    return this.design.save(actor, id, body);
  }

  @Get('projects/:id/versions')
  @Access(READ)
  versions(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
  ): Promise<DesignVersionList> {
    return this.design.versions(actor, id);
  }

  @Post('projects/:id/adapt')
  @HttpCode(200)
  @Access(WRITE)
  @RateLimit(L_DESIGN)
  adapt(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(AdaptRequest)) body: AdaptRequest,
  ): Promise<AdaptResult | AdaptResultV2> {
    return this.design.adapt(actor, id, body.idea_id);
  }

  /** TB-7 (D-TB-46): bench options for one wall of the current room; read only. */
  @Post('projects/:id/bench-options')
  @HttpCode(200)
  @Access(WRITE)
  @RateLimit(L_DESIGN)
  benchOptions(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(BenchRequest)) body: BenchRequest,
  ): Promise<BenchProposal> {
    return this.design.benchOptions(actor, id, body);
  }

  /**
   * TB-10 (D-TB-92): the saved scene as a DXF plan drawing or a glTF binary model, base64 in JSON;
   * read only, owner only, rate limited like the design writes because each call builds a file.
   */
  @Get('projects/:id/export')
  @Access(READ)
  @RateLimit(L_DESIGN)
  exportScene(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Query(new ZodPipe(DesignExportQuery)) query: DesignExportQuery,
  ): Promise<DesignExport> {
    return this.design.exportScene(actor, id, query.format);
  }

  // Design assistant (TB-9, D-TB-79): owner only; 404 while features.design_studio or
  // ai.capabilities.design_assistant is off.

  @Get('projects/:id/assistant')
  @Access(READ)
  assistantSession(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
  ): Promise<AssistantSession> {
    return this.assistant.get(actor, id);
  }

  @Post('projects/:id/assistant/turns')
  @HttpCode(200)
  @Access(WRITE)
  @RateLimit(L_DESIGN)
  assistantTurn(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(AssistantTurnRequest)) body: AssistantTurnRequest,
  ): Promise<AssistantTurnResult> {
    return this.assistant.turn(actor, id, body);
  }

  @Post('projects/:id/assistant/layouts')
  @HttpCode(200)
  @Access(WRITE)
  @RateLimit(L_DESIGN)
  assistantLayouts(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(AssistantLayoutsRequest)) body: AssistantLayoutsRequest,
  ): Promise<AssistantLayoutsResult> {
    return this.assistant.layouts(actor, id, body);
  }

  @Delete('projects/:id/assistant')
  @HttpCode(204)
  @Access(WRITE)
  @RateLimit(L_DESIGN)
  assistantReset(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<void> {
    return this.assistant.remove(actor, id);
  }

  @Put('projects/:id/share')
  @Access(WRITE)
  @RateLimit(L_DESIGN)
  async share(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(ShareDesignRequest)) body: ShareDesignRequest,
  ): Promise<ShareDesignResult> {
    // EC-003 `sharing`: with the sub-switch off a link cannot be made; making a design private
    // again always works.
    if (body.visibility !== 'private') await this.features.assertOn('sharing');
    return this.design.share(actor, id, body.visibility);
  }

  @Delete('projects/:id')
  @HttpCode(204)
  @Access(WRITE)
  @RateLimit(L_DESIGN)
  remove(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<void> {
    return this.design.remove(actor, id);
  }
}
