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
  Put,
  Query,
  Res,
} from '@nestjs/common';
import {
  AddBoardItem,
  BoardsQuery,
  CopyBoard,
  CreateBoardExport,
  PutBoardCanvas,
  CreateBoard,
  CreateShare,
  SavedInQuery,
  SaveSuggestionQuery,
  UpdateBoard,
  UpdateBoardItem,
  type AddBoardItemResult,
  type BoardCanvasView,
  type BoardDetail,
  type BoardDetails,
  type BoardAiPictures,
  type BoardExtras,
  type BoardLikes,
  type BoardProducts,
  type BoardExport,
  type CopyBoardResult,
  type SharedBoardCanvas,
  type BoardItem,
  type BoardLimits,
  type BoardList,
  type SaveSuggestion,
  type SavedIn,
  type Share,
  type ShareList,
  type SharedBoardDetail,
} from '@tatva/contracts';
import type { Response } from 'express';
import { Access } from '../../common/access/access.decorator';
import { CurrentUser, type UserActor } from '../../common/access/current-user.decorator';
import { ApiError } from '../../common/errors/api-error';
import { RateLimit } from '../../common/rate-limit/rate-limit.decorator';
import { ZodPipe } from '../../common/validation/zod.pipe';
import { FeatureFlagsService } from '../settings/feature-flags.service';
import { BoardsService } from './boards.service';
import { CanvasService } from './canvas.service';
import { ExportsService } from './exports.service';
import { SharesService } from './shares.service';

/**
 * A malformed id answers 404 like another member's board (prompt 04 section 10): the same code as
 * an unknown id of the same kind (TC14.4, D-TC-110). An item keeps `NOT_FOUND`, as an unknown item.
 */
const uuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('NOT_FOUND') });
const boardUuid = new ParseUUIDPipe({ exceptionFactory: () => new ApiError('BOARD_NOT_FOUND') });
const exportUuid = new ParseUUIDPipe({
  exceptionFactory: () => new ApiError('BOARD_EXPORT_NOT_FOUND'),
});
const shareUuid = new ParseUUIDPipe({
  exceptionFactory: () => new ApiError('BOARD_SHARE_NOT_FOUND'),
});

/** Reads: active and suspended (MVP-D-080: a suspended member reads, never writes). */
const READ = {
  realm: 'app',
  auth: 'session',
  states: ['active', 'suspended'],
  role: 'any',
} as const;
const WRITE = { realm: 'app', auth: 'session', states: ['active'], role: 'any' } as const;

/** L-32 (MB-3): board writes per member per minute, from `limits.rate.boards_write_per_min`. */
const L32 = {
  id: 'L-32',
  limit: 60,
  windowS: 60,
  key: 'user',
  limitSetting: 'boards_write_per_min',
} as const;

/**
 * MB-3 boards (Batch A19 MVP subset, 21/08 C.2). Every route answers 404 while `features.boards`
 * is off. The fixed paths `suggestion`, `saved-in` and `limits` are declared before `:id`.
 */
@Controller('boards')
export class BoardsController {
  constructor(
    private readonly boards: BoardsService,
    private readonly shares: SharesService,
    private readonly canvas: CanvasService,
    private readonly exports: ExportsService,
    private readonly features: FeatureFlagsService,
  ) {}

  @Get()
  @Access(READ)
  list(
    @CurrentUser() actor: UserActor,
    @Query(new ZodPipe(BoardsQuery)) query: BoardsQuery,
  ): Promise<BoardList> {
    return this.boards.list(actor, query);
  }

  @Get('suggestion')
  @Access(READ)
  suggestion(
    @CurrentUser() actor: UserActor,
    @Query(new ZodPipe(SaveSuggestionQuery)) query: SaveSuggestionQuery,
  ): Promise<SaveSuggestion> {
    return this.boards.suggestion(actor, query.room_type);
  }

  @Get('saved-in')
  @Access(READ)
  savedIn(
    @CurrentUser() actor: UserActor,
    @Query(new ZodPipe(SavedInQuery)) query: SavedInQuery,
  ): Promise<SavedIn> {
    return this.boards.savedIn(actor, query);
  }

  @Get('limits')
  @Access(READ)
  limits(@CurrentUser() actor: UserActor): Promise<BoardLimits> {
    return this.boards.limitsFor(actor);
  }

  @Post()
  @Access(WRITE)
  @RateLimit(L32)
  async create(
    @CurrentUser() actor: UserActor,
    @Body(new ZodPipe(CreateBoard)) body: CreateBoard,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<BoardDetail> {
    const result = await this.boards.create(actor, body, key);
    res.status(result.status);
    if (result.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return result.body;
  }

  @Get(':id')
  @Access(READ)
  get(@CurrentUser() actor: UserActor, @Param('id', boardUuid) id: string): Promise<BoardDetail> {
    return this.boards.get(actor, id);
  }

  /** TC-15 (D-EV-02, D-EV-04): library designs and item notes; `BoardDetail` is parsed strictly. */
  @Get(':id/extras')
  @Access(READ)
  extras(
    @CurrentUser() actor: UserActor,
    @Param('id', boardUuid) id: string,
  ): Promise<BoardExtras> {
    return this.boards.extras(actor, id);
  }

  /** Design parity P1.3: liked aspects per item, owner only; `BoardExtras` is parsed strictly. */
  @Get(':id/likes')
  @Access(READ)
  likes(@CurrentUser() actor: UserActor, @Param('id', boardUuid) id: string): Promise<BoardLikes> {
    return this.boards.likes(actor, id);
  }

  /** T2-3b: the board's private AI pictures, owner only; `BoardDetail` is parsed strictly. */
  @Get(':id/ai-pictures')
  @Access(READ)
  aiPictures(
    @CurrentUser() actor: UserActor,
    @Param('id', boardUuid) id: string,
  ): Promise<BoardAiPictures> {
    return this.boards.aiPictures(actor, id);
  }

  /** EC-019 (D-EC-1902): the products saved to the board; `BoardDetail` is parsed strictly. */
  @Get(':id/products')
  @Access(READ)
  products(
    @CurrentUser() actor: UserActor,
    @Param('id', boardUuid) id: string,
  ): Promise<BoardProducts> {
    return this.boards.products(actor, id);
  }

  /** TC-6a (D-TC-92): the description on its own route; `BoardDetail` is parsed strictly. */
  @Get(':id/details')
  @Access(READ)
  details(
    @CurrentUser() actor: UserActor,
    @Param('id', boardUuid) id: string,
  ): Promise<BoardDetails> {
    return this.boards.details(actor, id);
  }

  @Patch(':id')
  @Access(WRITE)
  @RateLimit(L32)
  update(
    @CurrentUser() actor: UserActor,
    @Param('id', boardUuid) id: string,
    @Body(new ZodPipe(UpdateBoard)) body: UpdateBoard,
  ): Promise<BoardDetail> {
    return this.boards.update(actor, id, body);
  }

  @Delete(':id')
  @HttpCode(204)
  @Access(WRITE)
  @RateLimit(L32)
  remove(@CurrentUser() actor: UserActor, @Param('id', boardUuid) id: string): Promise<void> {
    return this.boards.remove(actor, id);
  }

  @Post(':id/items')
  @Access(WRITE)
  @RateLimit(L32)
  async addItem(
    @CurrentUser() actor: UserActor,
    @Param('id', boardUuid) id: string,
    @Body(new ZodPipe(AddBoardItem)) body: AddBoardItem,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<AddBoardItemResult> {
    const result = await this.boards.addItem(actor, id, body, key);
    res.status(result.status);
    if (result.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return result.body;
  }

  @Patch(':id/items/:itemId')
  @Access(WRITE)
  @RateLimit(L32)
  updateItem(
    @CurrentUser() actor: UserActor,
    @Param('id', boardUuid) id: string,
    @Param('itemId', uuid) itemId: string,
    @Body(new ZodPipe(UpdateBoardItem)) body: UpdateBoardItem,
  ): Promise<BoardItem> {
    return this.boards.updateItem(actor, id, itemId, body);
  }

  @Delete(':id/items/:itemId')
  @HttpCode(204)
  @Access(WRITE)
  @RateLimit(L32)
  removeItem(
    @CurrentUser() actor: UserActor,
    @Param('id', boardUuid) id: string,
    @Param('itemId', uuid) itemId: string,
  ): Promise<void> {
    return this.boards.removeItem(actor, id, itemId);
  }

  /** A4 B-04 (D-A4-04): the canvas, owner only; a suspended owner reads it read-only. */
  @Get(':id/canvas')
  @Access(READ)
  getCanvas(
    @CurrentUser() actor: UserActor,
    @Param('id', boardUuid) id: string,
  ): Promise<BoardCanvasView> {
    return this.canvas.get(actor, id);
  }

  @Put(':id/canvas')
  @Access(WRITE)
  @RateLimit(L32)
  putCanvas(
    @CurrentUser() actor: UserActor,
    @Param('id', boardUuid) id: string,
    @Body(new ZodPipe(PutBoardCanvas)) body: PutBoardCanvas,
  ): Promise<BoardCanvasView> {
    return this.canvas.put(actor, id, body);
  }

  /** A4 conflict "Keep both" (D-A4-17). */
  @Post(':id/copy')
  @Access(WRITE)
  @RateLimit(L32)
  async copy(
    @CurrentUser() actor: UserActor,
    @Param('id', boardUuid) id: string,
    @Body(new ZodPipe(CopyBoard)) body: CopyBoard,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<CopyBoardResult> {
    const result = await this.canvas.copy(actor, id, body, key);
    res.status(result.status);
    if (result.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return result.body;
  }

  /** A4 B-07 PDF export (D-A4-13 to D-A4-15): owner only, while `features.board_export` is on. */
  @Post(':id/exports')
  @Access(WRITE)
  @RateLimit(L32)
  async createExport(
    @CurrentUser() actor: UserActor,
    @Param('id', boardUuid) id: string,
    @Body(new ZodPipe(CreateBoardExport)) body: CreateBoardExport,
    @Res({ passthrough: true }) res: Response,
  ): Promise<BoardExport> {
    const result = await this.exports.create(actor, id, body);
    res.status(result.status);
    return result.body;
  }

  @Get(':id/exports/:exportId')
  @Access(READ)
  getExport(
    @CurrentUser() actor: UserActor,
    @Param('id', boardUuid) id: string,
    @Param('exportId', exportUuid) exportId: string,
  ): Promise<BoardExport> {
    return this.exports.get(actor, id, exportId);
  }

  @Delete(':id/exports/:exportId')
  @HttpCode(204)
  @Access(READ)
  removeExport(
    @CurrentUser() actor: UserActor,
    @Param('id', boardUuid) id: string,
    @Param('exportId', exportUuid) exportId: string,
  ): Promise<void> {
    return this.exports.remove(actor, id, exportId);
  }

  @Get(':id/shares')
  @Access(READ)
  listShares(
    @CurrentUser() actor: UserActor,
    @Param('id', boardUuid) id: string,
  ): Promise<ShareList> {
    return this.shares.list(actor, id);
  }

  @Post(':id/shares')
  @Access(WRITE)
  @RateLimit(L32)
  async share(
    @CurrentUser() actor: UserActor,
    @Param('id', boardUuid) id: string,
    @Body(new ZodPipe(CreateShare)) body: CreateShare,
    @Headers('idempotency-key') key: string | undefined,
    @Res({ passthrough: true }) res: Response,
  ): Promise<Share> {
    // EC-003 `sharing`: no new share while the sub-switch is off; existing shares can be removed.
    await this.features.assertOn('sharing');
    const result = await this.shares.create(actor, id, body, key);
    res.status(result.status);
    if (result.replayed) res.setHeader('Idempotent-Replayed', 'true');
    return result.body;
  }

  @Delete(':id/shares/:shareId')
  @HttpCode(204)
  @Access(WRITE)
  @RateLimit(L32)
  revoke(
    @CurrentUser() actor: UserActor,
    @Param('id', boardUuid) id: string,
    @Param('shareId', shareUuid) shareId: string,
  ): Promise<void> {
    return this.shares.revoke(actor, id, shareId);
  }
}

/**
 * B-06: a board shared into one of the caller's conversations. `GET /shared-boards/{token}` (link
 * shares) is reserved and deliberately not registered (OD-12).
 */
@Controller('shared-boards')
export class SharedBoardsController {
  constructor(
    private readonly shares: SharesService,
    private readonly canvas: CanvasService,
  ) {}

  /** A4 B-07 for a recipient (B-06 "View arrangement", D-A4-15): the same access as B-06. */
  @Get('by-conversation/:conversationId/:boardId/canvas')
  @Access(READ)
  getCanvas(
    @CurrentUser() actor: UserActor,
    @Param(
      'conversationId',
      new ParseUUIDPipe({ exceptionFactory: () => new ApiError('BOARD_SHARE_NOT_FOUND') }),
    )
    conversationId: string,
    @Param(
      'boardId',
      new ParseUUIDPipe({ exceptionFactory: () => new ApiError('BOARD_SHARE_NOT_FOUND') }),
    )
    boardId: string,
  ): Promise<SharedBoardCanvas> {
    return this.canvas.shared(actor, conversationId, boardId);
  }

  /** TC-15 (D-EV-02, D-EV-04): library designs and notes for B-06, under the B-06 access rule. */
  @Get('by-conversation/:conversationId/:boardId/extras')
  @Access(READ)
  extras(
    @CurrentUser() actor: UserActor,
    @Param(
      'conversationId',
      new ParseUUIDPipe({ exceptionFactory: () => new ApiError('BOARD_SHARE_NOT_FOUND') }),
    )
    conversationId: string,
    @Param(
      'boardId',
      new ParseUUIDPipe({ exceptionFactory: () => new ApiError('BOARD_SHARE_NOT_FOUND') }),
    )
    boardId: string,
  ): Promise<BoardExtras> {
    return this.shares.sharedExtras(actor, conversationId, boardId);
  }

  /** TC-6a (D-TC-92): the description for B-06, under the B-06 access rule. */
  @Get('by-conversation/:conversationId/:boardId/details')
  @Access(READ)
  details(
    @CurrentUser() actor: UserActor,
    @Param(
      'conversationId',
      new ParseUUIDPipe({ exceptionFactory: () => new ApiError('BOARD_SHARE_NOT_FOUND') }),
    )
    conversationId: string,
    @Param(
      'boardId',
      new ParseUUIDPipe({ exceptionFactory: () => new ApiError('BOARD_SHARE_NOT_FOUND') }),
    )
    boardId: string,
  ): Promise<BoardDetails> {
    return this.shares.sharedDetails(actor, conversationId, boardId);
  }

  @Get('by-conversation/:conversationId/:boardId')
  @Access(READ)
  get(
    @CurrentUser() actor: UserActor,
    @Param(
      'conversationId',
      new ParseUUIDPipe({
        exceptionFactory: () => new ApiError('BOARD_SHARE_NOT_FOUND'),
      }),
    )
    conversationId: string,
    @Param(
      'boardId',
      new ParseUUIDPipe({
        exceptionFactory: () => new ApiError('BOARD_SHARE_NOT_FOUND'),
      }),
    )
    boardId: string,
  ): Promise<SharedBoardDetail> {
    return this.shares.sharedView(actor, conversationId, boardId);
  }
}
