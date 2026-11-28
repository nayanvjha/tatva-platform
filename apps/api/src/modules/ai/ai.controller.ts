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
import {
  AiRunsQuery,
  CreateDesignBrief,
  CreateMoodboard,
  CreateRoomAnalysis,
  PatchDesignBrief,
  PatchRoomAnalysis,
  ReportAiOutput,
  RoomPhotoCheckRequest,
  SaveMoodboardAsBoard,
  SaveAiOutputToBoard,
  ShareAiOutput,
  SwapMoodboardItem,
  UpdateAiRunOutput,
  type AiRun,
  type AiRunList,
  type AiRunOutput,
  type AiStatus,
  type Message,
  type RoomPhotoCheck,
} from '@tatva/contracts';
import type { Response } from 'express';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { DesignBriefService } from './capabilities/design-brief';
import { MoodboardService } from './capabilities/moodboard';
import { RoomAnalysisService } from './capabilities/room-analysis';
import { AiGatewayService } from './gateway.service';
import { AiIntakeService } from './intake';
import { AiRunsService } from './runs.service';

/** A malformed id answers like another member's run (prompt 09 section 10 item 10). */
const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('AI_RUN_NOT_FOUND') });

const SESSION = { realm: 'app', auth: 'session', states: ['active'], role: 'any' } as const;
/** Batch A25 (TB-2) is homeowner only (D-TB-16). */
const HOMEOWNER = { realm: 'app', auth: 'session', states: ['active'], role: 'homeowner' } as const;

/** `ai.read` and `ai.write` (prompt 09 section 10 item 15, PROPOSED; values in `limits.rate`). */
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
 * Batch A24 (MB-8 T14, prompt 09 section 8.4). `GET /ai/status` always answers (with `enabled:
 * false` while `features.ai` is off); every other route answers 503 `AI_DISABLED` while it is off.
 * Runs are created only by the capability routes below (batch A25), through
 * `AiGatewayService.createRun()`.
 *
 * Web AI helpers (branch web-ai-helpers): every route here also accepts the web member cookie
 * (DS-008 `@WebSession()`) while `features.web_member_signin` is on, so a signed-in member can use
 * the same helpers on the web. Cookie writes pass the CSRF check; bearer callers see no change.
 */
@Controller('ai')
@WebSession()
export class AiController {
  constructor(
    private readonly gateway: AiGatewayService,
    private readonly runs: AiRunsService,
    private readonly intake: AiIntakeService,
    private readonly roomAnalysis: RoomAnalysisService,
    private readonly briefs: DesignBriefService,
    private readonly moodboards: MoodboardService,
  ) {}

  @Get('status')
  @Access(SESSION)
  @RateLimit(AI_READ)
  @Header('Cache-Control', 'no-store')
  status(@CurrentUser() actor: UserActor): Promise<AiStatus> {
    return this.gateway.status(actor);
  }

  @Get('runs')
  @Access(SESSION)
  @RateLimit(AI_READ)
  @Header('Cache-Control', 'no-store')
  async list(
    @CurrentUser() actor: UserActor,
    @Query(new ZodPipe(AiRunsQuery)) query: AiRunsQuery,
  ): Promise<AiRunList> {
    await this.gateway.assertEnabled();
    return this.runs.list(actor, query);
  }

  @Get('runs/:id')
  @Access(SESSION)
  @RateLimit(AI_READ)
  @Header('Cache-Control', 'no-store')
  async get(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<AiRun> {
    await this.gateway.assertEnabled();
    return this.runs.get(actor, id);
  }

  @Post('runs/:id/cancel')
  @Access(SESSION)
  @RateLimit(AI_WRITE)
  @HttpCode(202)
  async cancel(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<void> {
    await this.gateway.assertEnabled();
    await this.runs.cancel(actor, id);
  }

  @Delete('runs/:id')
  @Access(SESSION)
  @RateLimit(AI_WRITE)
  @HttpCode(204)
  async remove(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<void> {
    await this.gateway.assertEnabled();
    await this.runs.remove(actor, id);
  }

  @Patch('runs/:id/outputs/:outputId')
  @Access(SESSION)
  @RateLimit(AI_WRITE)
  async updateOutput(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('outputId', uuid) outputId: string,
    @Body(new ZodPipe(UpdateAiRunOutput)) body: UpdateAiRunOutput,
  ): Promise<AiRunOutput> {
    await this.gateway.assertEnabled();
    return this.runs.updateOutput(actor, id, outputId, body);
  }

  @Post('runs/:id/report')
  @Access(SESSION)
  @RateLimit(AI_WRITE)
  async report(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(ReportAiOutput)) body: ReportAiOutput,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.gateway.assertEnabled();
    const result = await this.runs.report(actor, id, body, key);
    res.status(result.status);
    if (result.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return result.body;
  }

  @Post('runs/:id/save-to-board')
  @Access(SESSION)
  @RateLimit(AI_WRITE)
  @HttpCode(201)
  async saveToBoard(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(SaveAiOutputToBoard)) body: SaveAiOutputToBoard,
  ): Promise<{ board_id: string; item_id: string }> {
    await this.gateway.assertEnabled();
    return this.runs.saveToBoard(actor, id, body);
  }

  /**
   * TB-3 (D-TB-29 to D-TB-32): a homeowner's done design brief is posted into one of their
   * conversations as a `brief` card (201 with the message as this client reads it); the version sent
   * is then locked. Every other run still answers 503 `AI_DISABLED` `share_not_available`: `ai_image`
   * cards arrive with TB-5 (D-MB8-10, no 501 anywhere).
   */
  @Post('runs/:id/share')
  @Access(SESSION)
  @RateLimit(AI_WRITE)
  async share(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(ShareAiOutput)) body: ShareAiOutput,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Message> {
    await this.gateway.assertEnabled();
    const run = await this.runs.get(actor, id);
    if (run.capability !== 'design_brief') {
      throw new ApiError('AI_DISABLED', { reason: 'share_not_available' });
    }
    const result = await this.briefs.share(actor, id, body.conversation_id, key);
    res.status(result.status);
    if (result.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return result.body;
  }

  /**
   * TB-2 photo intake (D-TB-11): 200 `ok` or `warn`; 422 `AI_PHOTO_REFUSED` with the reason and the
   * photo deleted; 422 `AI_PHOTO_UNCLEAR` `still_checking` when the scan is not done in 10 s. Answers
   * 503 `AI_DISABLED` while `features.ai` or `ai.capabilities.room_analysis` is off. Not a use.
   */
  @Post('room-photos')
  @Access(HOMEOWNER)
  @RateLimit(AI_WRITE)
  @HttpCode(200)
  checkRoomPhoto(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(RoomPhotoCheckRequest)) body: RoomPhotoCheckRequest,
  ): Promise<RoomPhotoCheck> {
    return this.intake.check(actor, body.file_id);
  }

  /**
   * TB-2 room analysis (MB-9 T06): 202 with the queued run and a `Location` header. The photo must
   * have passed the intake check; a warned photo needs `accept_warnings`. A repeat within 10 minutes
   * replays the same run (gateway dedupe).
   */
  @Post('room-analysis')
  @Access(HOMEOWNER)
  @RateLimit(AI_SPEND)
  @HttpCode(202)
  async createRoomAnalysis(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(CreateRoomAnalysis)) body: CreateRoomAnalysis,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AiRun> {
    const { run, replayed } = await this.roomAnalysis.create(actor, body);
    res.setHeader('Location', `/api/v1/ai/runs/${run.id}`);
    if (replayed) res.setHeader('Idempotent-Replayed', 'true');
    return run;
  }

  /** The person's corrections to a finished analysis, kept in `output.user_edits`. */
  @Patch('room-analysis/:runId')
  @Access(HOMEOWNER)
  @RateLimit(AI_WRITE)
  async correctRoomAnalysis(
    @CurrentUser() actor: UserActor,
    @Param('runId', uuid) runId: string,
    @Body(new ZodPipe(PatchRoomAnalysis)) body: PatchRoomAnalysis,
  ): Promise<AiRun> {
    await this.gateway.assertEnabled();
    return this.roomAnalysis.correct(actor, runId, body);
  }

  /**
   * TB-3 design brief (MB-9 T08, D-TB-24): 202 with the queued run and a `Location` header. No budget
   * question while MVP-D-043 is open. A repeat within 10 minutes replays the same run.
   */
  @Post('briefs')
  @Access(HOMEOWNER)
  @RateLimit(AI_SPEND)
  @HttpCode(202)
  async createBrief(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(CreateDesignBrief)) body: CreateDesignBrief,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AiRun> {
    const { run, replayed } = await this.briefs.create(actor, body);
    res.setHeader('Location', `/api/v1/ai/runs/${run.id}`);
    if (replayed) res.setHeader('Idempotent-Replayed', 'true');
    return run;
  }

  /** The person's edit of the latest brief version; a sent version is locked (D-TB-25). */
  @Patch('briefs/:runId')
  @Access(HOMEOWNER)
  @RateLimit(AI_WRITE)
  async editBrief(
    @CurrentUser() actor: UserActor,
    @Param('runId', uuid) runId: string,
    @Body(new ZodPipe(PatchDesignBrief)) body: PatchDesignBrief,
  ): Promise<AiRun> {
    await this.gateway.preflight(actor, 'design_brief');
    return this.briefs.edit(actor, runId, body);
  }

  /** TB-3 AI moodboard (MB-9 T13, D-TB-26): from one brief or one room reading; 202 with the run. */
  @Post('moodboards')
  @Access(HOMEOWNER)
  @RateLimit(AI_SPEND)
  @HttpCode(202)
  async createMoodboard(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(CreateMoodboard)) body: CreateMoodboard,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AiRun> {
    const { run, replayed } = await this.moodboards.create(actor, body);
    res.setHeader('Location', `/api/v1/ai/runs/${run.id}`);
    if (replayed) res.setHeader('Idempotent-Replayed', 'true');
    return run;
  }

  /** One replacement in one facet: a child run that counts as a use (D-TB-27). */
  @Post('moodboards/:runId/swap')
  @Access(HOMEOWNER)
  @RateLimit(AI_SPEND)
  @HttpCode(202)
  async swapMoodboardItem(
    @CurrentUser() actor: UserActor,
    @Param('runId', uuid) runId: string,
    @Body(new ZodPipe(SwapMoodboardItem)) body: SwapMoodboardItem,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AiRun> {
    const { run, replayed } = await this.moodboards.swap(actor, runId, body);
    res.setHeader('Location', `/api/v1/ai/runs/${run.id}`);
    if (replayed) res.setHeader('Idempotent-Replayed', 'true');
    return run;
  }

  /** A private board marked "Made with Tatva AI", through the boards service (D-TB-28); 201 `{board_id}`. */
  @Post('moodboards/:runId/save-as-board')
  @Access(HOMEOWNER)
  @RateLimit(AI_WRITE)
  async saveMoodboardAsBoard(
    @CurrentUser() actor: UserActor,
    @Param('runId', uuid) runId: string,
    @Body(new ZodPipe(SaveMoodboardAsBoard)) body: SaveMoodboardAsBoard,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<{ board_id: string }> {
    const result = await this.moodboards.saveAsBoard(actor, runId, body, key);
    res.status(result.status);
    if (result.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return result.body;
  }
}
