import {
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import {
  AddPortfolioImage,
  CreatePortfolioProject,
  DeleteImageQuery,
  PortfolioImageOrder,
  UpdatePortfolioImage,
  UpdatePortfolioProject,
  type PortfolioIdeasTags,
  type InspirationBands,
  type PortfolioImage,
  type PortfolioProjectDetail,
  type PortfolioProjectList,
  type UpdatePortfolioImageResult,
} from '@tatva/contracts';
import type { Response } from 'express';
import { Access } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { ImagesService } from './images.service';
import { PortfolioService } from './portfolio.service';

/** A malformed id answers 404 with the same body as another owner's id (10 §3). */
const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
/** Reads: active, suspended and deletion pending (08 §2.8 common). */
const READ = {
  realm: 'app',
  auth: 'session',
  states: ['active', 'suspended', 'deletion_pending'],
  role: 'professional',
} as const;
/** Writes need an active account. */
const WRITE = { realm: 'app', auth: 'session', states: ['active'], role: 'professional' } as const;

/**
 * A8 Portfolio, owner routes (08 §2.8, D-P6-14). Default rate limit bucket (L-29). Only the
 * caller's own non-deleted projects exist here; everything else is 404.
 */
@Controller('professionals/me/portfolio-projects')
export class PortfolioController {
  constructor(
    private readonly portfolio: PortfolioService,
    private readonly images: ImagesService,
  ) {}

  @Get()
  @Access(READ)
  list(@CurrentUser() actor: UserActor): Promise<PortfolioProjectList> {
    return this.portfolio.list(actor);
  }

  @Post()
  @HttpCode(201)
  @Access(WRITE)
  async create(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(CreatePortfolioProject)) body: CreatePortfolioProject,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Headers('x-tatva-screen-id') screenId: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<PortfolioProjectDetail> {
    const result = await this.portfolio.create(actor, body, idempotencyKey, screenId);
    res.status(result.status);
    if (result.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return result.body;
  }

  @Get(':id')
  @Access(READ)
  get(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
  ): Promise<PortfolioProjectDetail> {
    return this.portfolio.get(actor, id);
  }

  /** MB-4 (P-14): the owner's Ideas tagging state; the project response is not widened (D-MB4-06). */
  @Get(':id/ideas-tags')
  @Access(READ)
  ideasTags(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
  ): Promise<PortfolioIdeasTags> {
    return this.portfolio.ideasTags(actor, id);
  }

  /** EC-007: the project's inspiration tags (home type, budget, room size); a separate read. */
  @Get(':id/inspiration-tags')
  @Access(READ)
  inspirationTags(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
  ): Promise<InspirationBands> {
    return this.portfolio.inspirationTags(actor, id);
  }

  @Patch(':id')
  @Access(WRITE)
  update(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(UpdatePortfolioProject)) body: UpdatePortfolioProject,
  ): Promise<PortfolioProjectDetail> {
    return this.portfolio.update(actor, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @Access(WRITE)
  remove(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<void> {
    return this.portfolio.remove(actor, id);
  }

  @Post(':id/images')
  @HttpCode(201)
  @Access(WRITE)
  async addImage(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(AddPortfolioImage)) body: AddPortfolioImage,
    @Headers('idempotency-key') idempotencyKey: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<PortfolioImage> {
    const result = await this.images.add(actor, id, body, idempotencyKey);
    res.status(result.status);
    if (result.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return result.body;
  }

  /** Declared before `:imageId` so "order" is never read as an image id. */
  @Patch(':id/images/order')
  @HttpCode(204)
  @Access(WRITE)
  order(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(PortfolioImageOrder)) body: PortfolioImageOrder,
  ): Promise<void> {
    return this.images.order(actor, id, body);
  }

  @Patch(':id/images/:imageId')
  @Access(WRITE)
  updateImage(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('imageId', uuid) imageId: string,
    @Body(new ZodPipe(UpdatePortfolioImage)) body: UpdatePortfolioImage,
  ): Promise<UpdatePortfolioImageResult> {
    return this.images.update(actor, id, imageId, body);
  }

  @Delete(':id/images/:imageId')
  @HttpCode(204)
  @Access(WRITE)
  removeImage(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('imageId', uuid) imageId: string,
    @Query(new ZodPipe(DeleteImageQuery)) query: DeleteImageQuery,
  ): Promise<void> {
    return this.images.remove(actor, id, imageId, query);
  }
}
