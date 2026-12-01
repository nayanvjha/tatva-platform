import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import {
  BoardBriefPatch,
  BoardPlanStartBody,
  type BoardPlanStartResult,
  BoardRoomImageStart,
  InterpretBoard,
  type BoardRoomImageList,
  type BoardRoomImageStarted,
  type BoardBrief,
  type BoardBriefList,
  type BoardBriefStarted,
} from '@tatva/contracts';
import { Access, WebSession } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { MEMBER_READ, MEMBER_WRITE } from '../../common/access/policies';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { BoardBriefService } from './board-brief.service';
import { BoardRoomImageService } from './board-room-image.service';
import { BoardToPlanService } from './board-to-plan.service';

const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
/** Targets set at build: a brief is one model call (10 a minute); reads and edits 60 a minute. */
const L_INTERPRET = { id: 'canvas.brief.interpret', limit: 10, windowS: 60, key: 'user' } as const;
const L_BRIEF = { id: 'canvas.brief', limit: 60, windowS: 60, key: 'user' } as const;

/**
 * Scenario 2 W2.02: Make a brief from a project canvas (owner or editor), read the canvas's briefs
 * (a viewer sees approved ones), and edit, approve or use one.
 */
@Controller('canvas/documents')
@WebSession()
export class BoardBriefController {
  constructor(
    private readonly briefs: BoardBriefService,
    private readonly rooms: BoardRoomImageService,
    private readonly toPlan: BoardToPlanService,
  ) {}

  /** Scenario 2 W2.04: Plan this (owner or editor): missing measurements, or a saved plan. */
  @Post(':id/to-plan')
  @Access(MEMBER_WRITE)
  @RateLimit(L_BRIEF)
  @HttpCode(200)
  planThis(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(BoardPlanStartBody)) body: BoardPlanStartBody,
  ): Promise<BoardPlanStartResult> {
    return this.toPlan.start(actor, id, body);
  }

  /** Scenario 2 W2.03: Show me this room (owner or editor; an Idempotency-Key header is required). */
  @Post(':id/room-image')
  @Access(MEMBER_WRITE)
  @RateLimit(L_INTERPRET)
  @HttpCode(200)
  roomImage(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(BoardRoomImageStart)) body: BoardRoomImageStart,
    @Headers('idempotency-key') key: string | undefined,
  ): Promise<BoardRoomImageStarted> {
    return this.rooms.start(actor, id, body, key);
  }

  @Get(':id/room-images')
  @Access(MEMBER_READ)
  @RateLimit(L_BRIEF)
  roomImages(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
  ): Promise<BoardRoomImageList> {
    return this.rooms.list(actor, id);
  }

  @Post(':id/interpret')
  @Access(MEMBER_WRITE)
  @RateLimit(L_INTERPRET)
  @HttpCode(200)
  interpret(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Body(new ZodPipe(InterpretBoard)) body: InterpretBoard,
  ): Promise<BoardBriefStarted> {
    return this.briefs.interpret(actor, id, body);
  }

  @Get(':id/briefs')
  @Access(MEMBER_READ)
  @RateLimit(L_BRIEF)
  list(@CurrentUser() actor: UserActor, @Param('id', uuid) id: string): Promise<BoardBriefList> {
    return this.briefs.list(actor, id);
  }

  @Get(':id/brief/:runId')
  @Access(MEMBER_READ)
  @RateLimit(L_BRIEF)
  get(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('runId', uuid) runId: string,
  ): Promise<BoardBrief> {
    return this.briefs.get(actor, id, runId);
  }

  @Patch(':id/brief/:runId')
  @Access(MEMBER_WRITE)
  @RateLimit(L_BRIEF)
  patch(
    @CurrentUser() actor: UserActor,
    @Param('id', uuid) id: string,
    @Param('runId', uuid) runId: string,
    @Body(new ZodPipe(BoardBriefPatch)) body: BoardBriefPatch,
  ): Promise<BoardBrief> {
    return this.briefs.patch(actor, id, runId, body);
  }
}
