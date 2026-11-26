import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import {
  CreateRoomRedesign,
  RedesignShortlistQuery,
  ReviseRoomRedesign,
  RoomRedesignListQuery,
  SaveRoomRedesign,
  type RedesignProducts,
  type RedesignShortlist,
  type RoomRedesign,
  type RoomRedesignList,
} from '@tatva/contracts';
import type { Response } from 'express';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { RoomRedesignService } from './redesign.service';

const runUuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('AI_RUN_NOT_FOUND') });

/** Homeowners only, as room photos and readings (D-TB-16). */
const HOMEOWNER = { realm: 'app', auth: 'session', states: ['active'], role: 'homeowner' } as const;
/** The `ai.read` and `ai.write` limits (L-40, L-41) also cover redesigns. */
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
/** TD-10 (G-26 gap): a route that starts a paid AI run fails closed (503) when the rate store is down. */
const AI_SPEND = { ...AI_WRITE, strict: true } as const;

/**
 * EC-009 AI room redesign (home design ecosystem Prompt 009). 404 while `ai_redesign` is off; 503
 * `AI_DISABLED` `not_set_up` without a provider key (D-EC-02), before anything is written.
 * Wall Studio (22 Nov 2026): also reachable with the web member cookie (CSRF on writes).
 */
@Controller('rooms/redesigns')
export class RoomRedesignController {
  constructor(private readonly redesigns: RoomRedesignService) {}

  @Post()
  @Access(HOMEOWNER)
  @WebSession()
  @RateLimit(AI_SPEND)
  @HttpCode(202)
  async create(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(CreateRoomRedesign)) body: CreateRoomRedesign,
    @Res({ passthrough: true }) res: Response,
  ): Promise<RoomRedesign> {
    const { redesign, replayed } = await this.redesigns.create(actor, body);
    res.setHeader('Location', `/api/v1/rooms/redesigns/${redesign.run.id}`);
    if (replayed) res.setHeader('Idempotent-Replayed', 'true');
    return redesign;
  }

  @Get()
  @Access(HOMEOWNER)
  @WebSession()
  @RateLimit(AI_READ)
  list(
    @CurrentUser() actor: UserActor,
    @Query(new ZodPipe(RoomRedesignListQuery)) query: RoomRedesignListQuery,
  ): Promise<RoomRedesignList> {
    return this.redesigns.list(actor, query.project_id);
  }

  /** EC-010 (EC-R-05b): declared before `:runId` so the word is not read as a run id. */
  @Get('shortlist')
  @Access(HOMEOWNER)
  @WebSession()
  @RateLimit(AI_READ)
  shortlist(
    @CurrentUser() actor: UserActor,
    @Query(new ZodPipe(RedesignShortlistQuery)) query: RedesignShortlistQuery,
  ): Promise<RedesignShortlist> {
    return this.redesigns.shortlist(actor, query);
  }

  /** EC-010 (EC-R-09): every item of the design with its label; no price or total. */
  @Get(':runId/products')
  @Access(HOMEOWNER)
  @WebSession()
  @RateLimit(AI_READ)
  products(
    @CurrentUser() actor: UserActor,
    @Param('runId', runUuid) runId: string,
  ): Promise<RedesignProducts> {
    return this.redesigns.productsOf(actor, runId);
  }

  @Get(':runId')
  @Access(HOMEOWNER)
  @WebSession()
  @RateLimit(AI_READ)
  get(
    @CurrentUser() actor: UserActor,
    @Param('runId', runUuid) runId: string,
  ): Promise<RoomRedesign> {
    return this.redesigns.get(actor, runId);
  }

  @Post(':runId/revise')
  @Access(HOMEOWNER)
  @WebSession()
  @RateLimit(AI_SPEND)
  @HttpCode(202)
  async revise(
    @CurrentUser() actor: UserActor,
    @Param('runId', runUuid) runId: string,
    @Body(new ZodPipe(ReviseRoomRedesign)) body: ReviseRoomRedesign,
    @Res({ passthrough: true }) res: Response,
  ): Promise<RoomRedesign> {
    const { redesign, replayed } = await this.redesigns.revise(actor, runId, body);
    res.setHeader('Location', `/api/v1/rooms/redesigns/${redesign.run.id}`);
    if (replayed) res.setHeader('Idempotent-Replayed', 'true');
    return redesign;
  }

  @Post(':runId/save')
  @Access(HOMEOWNER)
  @WebSession()
  @RateLimit(AI_WRITE)
  @HttpCode(200)
  save(
    @CurrentUser() actor: UserActor,
    @Param('runId', runUuid) runId: string,
    @Body(new ZodPipe(SaveRoomRedesign)) body: SaveRoomRedesign,
  ): Promise<RoomRedesign> {
    return this.redesigns.save(actor, runId, body.file_id);
  }
}
