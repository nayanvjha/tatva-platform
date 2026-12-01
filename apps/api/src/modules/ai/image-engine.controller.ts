import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Res,
} from '@nestjs/common';
import {
  EnhanceBody,
  ImageConceptBody,
  ImageGenerateBody,
  OutpaintBody,
  UpscaleBody,
  VariationsCreate,
  WorkspaceEditCreate,
  type AiImageRun,
  type WorkspaceEditView,
} from '@tatva/contracts';
import type { Response } from 'express';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { ImageEngineService } from './image-engine.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
const HOMEOWNER = { realm: 'app', auth: 'session', states: ['active'], role: 'homeowner' } as const;
const READ = {
  realm: 'app',
  auth: 'session',
  states: ['active', 'suspended'],
  role: 'homeowner',
} as const;
/**
 * Spend routes fail closed (TD-10): when the rate store is down they answer 503. Limits per member
 * per minute are targets set at build (API_PLAN section 4 names the ids).
 */
const bucket = (id: string, limit: number) =>
  ({ id, limit, windowS: 60, key: 'user', strict: true }) as const;
const L_EDIT = bucket('ai.edit.create', 10);
const L_VARIATION = bucket('ai.variation.create', 10);
const L_GENERATE = bucket('ai.generate.create', 10);
const L_OUTPAINT = bucket('ai.outpaint.create', 10);
const L_ENHANCE = bucket('ai.enhance.create', 10);
const L_UPSCALE = bucket('ai.upscale.create', 10);
const L_READ = {
  id: 'L-40',
  limit: 120,
  windowS: 60,
  key: 'user',
  limitSetting: 'ai_read_per_min',
} as const;

/**
 * G-11 (API_PLAN section 4): masked edits and variations on a workspace project, and the image
 * routes on an output the member owns. 202 with the run (or edit); its state follows the run.
 */
@Controller()
@WebSession()
export class ImageEngineController {
  constructor(private readonly engine: ImageEngineService) {}

  @Post('workspace/projects/:id/masked-edits')
  @Access(HOMEOWNER)
  @RateLimit(L_EDIT)
  @HttpCode(202)
  async edit(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    // The body is read after the id, so a malformed id answers 404 before any validation (ARD 13 sweep).
    @Body() raw: unknown,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<WorkspaceEditView> {
    const body = new ZodPipe(WorkspaceEditCreate).transform(raw);
    const { edit, replayed } = await this.engine.createEdit(actor, id, body, key);
    if (replayed) res.setHeader('Idempotent-Replayed', 'true');
    return edit;
  }

  @Get('workspace/projects/:id/masked-edits/:editId')
  @Access(READ)
  @RateLimit(L_READ)
  getEdit(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('editId', uuid) editId: string,
  ): Promise<WorkspaceEditView> {
    return this.engine.getEdit(actor, id, editId);
  }

  @Post('workspace/projects/:id/variations')
  @Access(HOMEOWNER)
  @RateLimit(L_VARIATION)
  @HttpCode(202)
  async variations(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    // The body is read after the id, so a malformed id answers 404 before any validation (ARD 13 sweep).
    @Body() raw: unknown,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AiImageRun> {
    const body = new ZodPipe(VariationsCreate).transform(raw);
    const r = await this.engine.variations(actor, id, body, key);
    if (r.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return r.run;
  }

  @Post('ai/images/generate')
  @Access(HOMEOWNER)
  @RateLimit(L_GENERATE)
  @HttpCode(202)
  async generate(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(ImageGenerateBody)) body: ImageGenerateBody,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AiImageRun> {
    const r = await this.engine.generate(actor, body, key);
    if (r.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return r.run;
  }

  /** AI3-07: "Start from an idea" (furniture, ceiling, wall or exterior concept). */
  @Post('ai/images/concepts')
  @Access(HOMEOWNER)
  @RateLimit(L_GENERATE)
  @HttpCode(202)
  async concept(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(ImageConceptBody)) body: ImageConceptBody,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AiImageRun> {
    const r = await this.engine.concept(actor, body, key);
    if (r.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return r.run;
  }

  @Post('ai/images/:outputId/outpaint')
  @Access(HOMEOWNER)
  @RateLimit(L_OUTPAINT)
  @HttpCode(202)
  async outpaint(
    @CurrentUser() actor: UserActor,
    @Param('outputId', uuid) outputId: string,
    @Body(new ZodPipe(OutpaintBody)) body: OutpaintBody,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AiImageRun> {
    const r = await this.engine.outpaint(actor, outputId, body, key);
    if (r.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return r.run;
  }

  @Post('ai/images/:outputId/enhance')
  @Access(HOMEOWNER)
  @RateLimit(L_ENHANCE)
  @HttpCode(202)
  async enhance(
    @CurrentUser() actor: UserActor,
    @Param('outputId', uuid) outputId: string,
    @Body(new ZodPipe(EnhanceBody)) body: EnhanceBody,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AiImageRun> {
    const r = await this.engine.enhance(actor, outputId, body, key);
    if (r.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return r.run;
  }

  @Post('ai/images/:outputId/upscale')
  @Access(HOMEOWNER)
  @RateLimit(L_UPSCALE)
  @HttpCode(202)
  async upscale(
    @CurrentUser() actor: UserActor,
    @Param('outputId', uuid) outputId: string,
    @Body(new ZodPipe(UpscaleBody)) body: UpscaleBody,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AiImageRun> {
    const r = await this.engine.upscale(actor, outputId, body, key);
    if (r.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return r.run;
  }

  @Get('ai/images/runs/:runId')
  @Access(READ)
  @RateLimit(L_READ)
  read(@CurrentUser() actor: UserActor, @Param('runId', uuid) runId: string): Promise<AiImageRun> {
    return this.engine.read(actor, runId);
  }
}
