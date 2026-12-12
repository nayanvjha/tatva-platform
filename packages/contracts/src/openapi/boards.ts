import type { OpenAPIRegistry, ResponseConfig } from '@asteasolutions/zod-to-openapi';
import {
  AddBoardItem,
  AddBoardItemResult,
  BoardDetail,
  BoardDetails,
  BoardItem,
  BoardLikes,
  BoardLimits,
  BoardList,
  BoardsQuery,
  CreateBoard,
  CreateShare,
  SavedIn,
  SavedInQuery,
  SaveSuggestion,
  SaveSuggestionQuery,
  Share,
  ShareList,
  SharedBoardDetail,
  UpdateBoard,
  UpdateBoardItem,
} from '../boards';
import { BoardAiPictures, BoardExtras, BoardProducts } from '../board-extras';
import {
  BoardCanvasView,
  BoardExport,
  CopyBoard,
  CopyBoardResult,
  CreateBoardExport,
  PutBoardCanvas,
  SharedBoardCanvas,
} from '../canvas';
import { z } from '../zod';

interface Helpers {
  error: (description: string) => ResponseConfig;
  requestIdHeader: Record<string, { schema: { type: 'string' }; description: string }>;
}

/**
 * MB-3 boards (Batch A19 MVP subset, 21/08 C.2). Every route needs a member session and answers
 * 404 while `features.boards` is off. Another member's board, item or share is 404, never 403.
 */
export function registerBoards(registry: OpenAPIRegistry, { error, requestIdHeader }: Helpers) {
  const list = registry.register('BoardList', BoardList);
  const detail = registry.register('BoardDetail', BoardDetail);
  const shared = registry.register('SharedBoardDetail', SharedBoardDetail);
  const added = registry.register('AddBoardItemResult', AddBoardItemResult);
  const item = registry.register('BoardItem', BoardItem);
  const share = registry.register('Share', Share);
  const shares = registry.register('ShareList', ShareList);
  const suggestion = registry.register('SaveSuggestion', SaveSuggestion);
  const savedIn = registry.register('SavedIn', SavedIn);
  const limits = registry.register('BoardLimits', BoardLimits);

  const tags = ['Boards'];
  const session = [{ session: [] }];
  const json = (schema: z.ZodType) => ({ content: { 'application/json': { schema } } });
  const ok = (description: string, schema: z.ZodType) => ({
    description,
    headers: requestIdHeader,
    ...json(schema),
  });
  const idempotency = z.object({ 'idempotency-key': z.uuid() });
  const boardParams = z.object({ id: z.uuid() });
  const itemParams = z.object({ id: z.uuid(), itemId: z.uuid() });
  const shareParams = z.object({ id: z.uuid(), shareId: z.uuid() });
  const common = {
    401: error('Signed out'),
    404: error("Boards off, or not the caller's board"),
    429: error('RATE_LIMITED'),
  };

  registry.registerPath({
    method: 'get',
    path: '/boards',
    operationId: 'listBoards',
    summary: "The caller's boards, most recently edited first (B-01)",
    tags,
    security: session,
    request: { query: BoardsQuery },
    responses: { 200: ok('A page of boards', list), 400: error('INVALID_CURSOR'), ...common },
  });

  registry.registerPath({
    method: 'post',
    path: '/boards',
    operationId: 'createBoard',
    summary: 'Create a private board (B-03)',
    tags,
    security: session,
    request: { headers: idempotency, body: json(CreateBoard) },
    responses: {
      201: ok('Created', detail),
      400: error('VALIDATION_FAILED or IDEMPOTENCY_KEY_REQUIRED'),
      422: error('BOARD_LIMIT_REACHED'),
      ...common,
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/boards/suggestion',
    operationId: 'boardSaveSuggestion',
    summary: 'The board a one-tap save lands on (C-04)',
    tags,
    security: session,
    request: { query: SaveSuggestionQuery },
    responses: { 200: ok('The suggestion', suggestion), ...common },
  });

  registry.registerPath({
    method: 'get',
    path: '/boards/saved-in',
    operationId: 'boardsSavedIn',
    summary: "Which of the caller's boards already hold a portfolio image (C-04)",
    tags,
    security: session,
    request: { query: SavedInQuery },
    responses: { 200: ok('Board ids', savedIn), ...common },
  });

  registry.registerPath({
    method: 'get',
    path: '/boards/limits',
    operationId: 'boardLimits',
    summary: "The caller's board count and the board limits, before a refusal (B-01, C-04)",
    tags,
    security: session,
    responses: { 200: ok('Own count and limits', limits), ...common },
  });

  registry.registerPath({
    method: 'get',
    path: '/boards/{id}',
    operationId: 'getBoard',
    summary: 'One board with its items and palette, owner only (B-02)',
    tags,
    security: session,
    request: { params: boardParams },
    responses: { 200: ok('The board', detail), ...common },
  });

  registry.registerPath({
    method: 'patch',
    path: '/boards/{id}',
    operationId: 'updateBoard',
    summary: 'Rename, set the room or the cover (B-03)',
    tags,
    security: session,
    request: { params: boardParams, body: json(UpdateBoard) },
    responses: { 200: ok('Updated', detail), 400: error('VALIDATION_FAILED'), ...common },
  });

  registry.registerPath({
    method: 'delete',
    path: '/boards/{id}',
    operationId: 'deleteBoard',
    summary: 'Delete a board; every share stops (B-03)',
    tags,
    security: session,
    request: { params: boardParams },
    responses: { 204: { description: 'Deleted' }, ...common },
  });

  registry.registerPath({
    method: 'post',
    path: '/boards/{id}/items',
    operationId: 'addBoardItem',
    summary: 'Save an idea, a note or a colour to a board (C-04, B-02)',
    tags,
    security: session,
    request: { params: boardParams, headers: idempotency, body: json(AddBoardItem) },
    responses: {
      201: ok('Added', added),
      400: error('VALIDATION_FAILED or IDEMPOTENCY_KEY_REQUIRED'),
      409: error('BOARD_ITEM_EXISTS (details.item is the existing item)'),
      422: error(
        'BOARD_ITEM_KIND_UNAVAILABLE, BOARD_ITEM_LIMIT_REACHED or BOARD_NOTE_LIMIT_REACHED',
      ),
      ...common,
      404: error("Boards off, not the caller's board, or BOARD_ITEM_SOURCE_UNAVAILABLE"),
    },
  });

  registry.registerPath({
    method: 'patch',
    path: '/boards/{id}/items/{itemId}',
    operationId: 'updateBoardItem',
    summary: 'Edit a note, reorder, or move an item to another own board (B-02)',
    tags,
    security: session,
    request: { params: itemParams, body: json(UpdateBoardItem) },
    responses: {
      200: ok('Updated', item),
      400: error('VALIDATION_FAILED'),
      409: error('BOARD_ITEM_EXISTS at the target board'),
      422: error('BOARD_ITEM_LIMIT_REACHED or BOARD_NOTE_LIMIT_REACHED at the target board'),
      ...common,
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/boards/{id}/items/{itemId}',
    operationId: 'removeBoardItem',
    summary: 'Remove an item (the app offers Undo by adding it again)',
    tags,
    security: session,
    request: { params: itemParams },
    responses: { 204: { description: 'Removed' }, ...common },
  });

  registry.registerPath({
    method: 'get',
    path: '/boards/{id}/shares',
    operationId: 'listBoardShares',
    summary: "The board's active conversation shares (B-05)",
    tags,
    security: session,
    request: { params: boardParams },
    responses: { 200: ok('Active shares', shares), ...common },
  });

  registry.registerPath({
    method: 'post',
    path: '/boards/{id}/shares',
    operationId: 'shareBoard',
    summary: 'Share the board into one conversation; posts a board card (B-05)',
    tags,
    security: session,
    request: { params: boardParams, headers: idempotency, body: json(CreateShare) },
    responses: {
      200: ok('Already shared into this conversation: the existing share', share),
      201: ok('Shared', share),
      400: error('VALIDATION_FAILED or IDEMPOTENCY_KEY_REQUIRED'),
      403: error('ROLE_REQUIRED (switch to the role of this conversation)'),
      422: error('BOARD_SHARE_KIND_UNAVAILABLE (link) or BOARD_SHARE_TARGET_INVALID'),
      ...common,
    },
  });

  registry.registerPath({
    method: 'delete',
    path: '/boards/{id}/shares/{shareId}',
    operationId: 'revokeBoardShare',
    summary: 'Stop sharing; the card stays and reads "No longer shared"',
    tags,
    security: session,
    request: { params: shareParams },
    responses: { 204: { description: 'Revoked' }, ...common },
  });

  registry.registerPath({
    method: 'get',
    path: '/shared-boards/by-conversation/{conversationId}/{boardId}',
    operationId: 'getSharedBoard',
    summary: "A board shared into one of the caller's conversations, read-only (B-06)",
    tags,
    security: session,
    request: { params: z.object({ conversationId: z.uuid(), boardId: z.uuid() }) },
    responses: {
      200: ok('The shared board', shared),
      ...common,
      404: error('BOARD_SHARE_NOT_FOUND: not shared, revoked, owner blocked or unavailable'),
    },
  });

  // A4 board canvas, copy and export (Part 11, D-A4-04, D-A4-13). New paths only (D-FO-06).
  const canvasView = registry.register('BoardCanvasView', BoardCanvasView);
  const sharedCanvas = registry.register('SharedBoardCanvas', SharedBoardCanvas);
  const copied = registry.register('CopyBoardResult', CopyBoardResult);
  const exportOne = registry.register('BoardExport', BoardExport);
  const exportParams = z.object({ id: z.uuid(), exportId: z.uuid() });

  registry.registerPath({
    method: 'get',
    path: '/boards/{id}/canvas',
    operationId: 'getBoardCanvas',
    summary: 'The board canvas with its items, limits and export switch, owner only (B-04)',
    tags,
    security: session,
    request: { params: boardParams },
    responses: {
      200: ok('The canvas; version 0 and no placements before the first save', canvasView),
      ...common,
    },
  });

  registry.registerPath({
    method: 'put',
    path: '/boards/{id}/canvas',
    operationId: 'putBoardCanvas',
    summary: 'Save the whole canvas against the version it was based on (B-04 autosave)',
    tags,
    security: session,
    request: { params: boardParams, body: json(PutBoardCanvas) },
    responses: {
      200: ok('Saved', canvasView),
      400: error('VALIDATION_FAILED'),
      403: error('FORBIDDEN: the account is suspended (read-only)'),
      409: error('BOARD_CANVAS_CONFLICT: changed on another device; details carry the server copy'),
      422: error('BOARD_CANVAS_LIMIT_REACHED or BOARD_CANVAS_INVALID'),
      ...common,
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/boards/{id}/copy',
    operationId: 'copyBoard',
    summary: 'Copy the board, its items and a canvas as "{name} (copy)" (conflict "Keep both")',
    tags,
    security: session,
    request: { params: boardParams, headers: idempotency, body: json(CopyBoard) },
    responses: {
      201: ok('The new board', copied),
      422: error('BOARD_LIMIT_REACHED or BOARD_CANVAS_INVALID'),
      ...common,
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/shared-boards/by-conversation/{conversationId}/{boardId}/canvas',
    operationId: 'getSharedBoardCanvas',
    summary:
      "The arrangement of a board shared into one of the caller's conversations, read-only (B-07)",
    tags,
    security: session,
    request: { params: z.object({ conversationId: z.uuid(), boardId: z.uuid() }) },
    responses: {
      200: ok('The arrangement', sharedCanvas),
      ...common,
      404: error('BOARD_SHARE_NOT_FOUND: not shared, revoked, owner blocked or unavailable'),
    },
  });

  registry.registerPath({
    method: 'post',
    path: '/boards/{id}/exports',
    operationId: 'createBoardExport',
    summary: 'Start a PDF export of the canvas (B-07); an export already running is returned',
    tags,
    security: session,
    request: { params: boardParams, body: json(CreateBoardExport) },
    responses: {
      200: ok('An export already running for this board', exportOne),
      202: ok('Queued', exportOne),
      403: error('FORBIDDEN: the account is suspended'),
      ...common,
      404: error("Boards or export off, or not the caller's board"),
    },
  });

  registry.registerPath({
    method: 'get',
    path: '/boards/{id}/exports/{exportId}',
    operationId: 'getBoardExport',
    summary: 'Export progress; a short-lived signed URL once ready',
    tags,
    security: session,
    request: { params: exportParams },
    responses: { 200: ok('The export', exportOne), ...common },
  });

  registry.registerPath({
    method: 'delete',
    path: '/boards/{id}/exports/{exportId}',
    operationId: 'deleteBoardExport',
    summary: 'Cancel an export, or delete the ready PDF after it was handed to the phone',
    tags,
    security: session,
    request: { params: exportParams },
    responses: { 204: { description: 'Cancelled or deleted' }, ...common },
  });

  // TC-6a (D-TC-92): the board description on new paths; the shapes above are unchanged (D-FO-06).
  const details = registry.register('BoardDetails', BoardDetails);
  registry.registerPath({
    method: 'get',
    path: '/boards/{id}/details',
    operationId: 'getBoardDetails',
    summary: 'The board description, owner only (B-02, B-03); set it with PATCH /boards/{id}',
    tags,
    security: session,
    request: { params: boardParams },
    responses: { 200: ok('The description', details), ...common },
  });
  registry.registerPath({
    method: 'get',
    path: '/shared-boards/by-conversation/{conversationId}/{boardId}/details',
    operationId: 'getSharedBoardDetails',
    summary: "The description of a board shared into one of the caller's conversations (B-06)",
    tags,
    security: session,
    request: { params: z.object({ conversationId: z.uuid(), boardId: z.uuid() }) },
    responses: {
      200: ok('The description', details),
      ...common,
      404: error('BOARD_SHARE_NOT_FOUND: not shared, revoked, owner blocked or unavailable'),
    },
  });

  // TC-15 (D-EV-02, D-EV-04): library designs and item notes on new paths (D-FO-06).
  const extras = registry.register('BoardExtras', BoardExtras);
  registry.registerPath({
    method: 'get',
    path: '/boards/{id}/extras',
    operationId: 'getBoardExtras',
    summary: 'The library designs on the board and every item note, owner only (B-02)',
    tags,
    security: session,
    request: { params: boardParams },
    responses: { 200: ok('Library designs and notes', extras), ...common },
  });
  // EC-019 (D-EC-1902): products saved to a board, on their own path (D-FO-06).
  const products = registry.register('BoardProducts', BoardProducts);
  registry.registerPath({
    method: 'get',
    path: '/boards/{id}/products',
    operationId: 'getBoardProducts',
    summary: 'The catalogue products saved to the board, owner only (B-02); never a price',
    tags,
    security: session,
    request: { params: boardParams },
    responses: { 200: ok('Products on the board', products), ...common },
  });
  // Design parity P1.3: what the owner likes about each item, on its own path (D-FO-06).
  const likes = registry.register('BoardLikes', BoardLikes);
  registry.registerPath({
    method: 'get',
    path: '/boards/{id}/likes',
    operationId: 'getBoardLikes',
    summary:
      'What the owner likes about each item on the board (colour, layout and so on), owner only (C-04)',
    tags,
    security: session,
    request: { params: boardParams },
    responses: { 200: ok('Liked aspects per item', likes), ...common },
  });
  // T2-3b (0.161.0): the private AI pictures of a board, owner only, on their own path (D-FO-06).
  const aiPictures = registry.register('BoardAiPictures', BoardAiPictures);
  registry.registerPath({
    method: 'get',
    path: '/boards/{id}/ai-pictures',
    operationId: 'getBoardAiPictures',
    summary:
      "The board's Tatva AI pictures (file ids for the owner's own picture link), owner only (B-02, B-04, B-07)",
    tags,
    security: session,
    request: { params: boardParams },
    responses: { 200: ok('Tatva AI pictures on the board', aiPictures), ...common },
  });
  registry.registerPath({
    method: 'get',
    path: '/shared-boards/by-conversation/{conversationId}/{boardId}/extras',
    operationId: 'getSharedBoardExtras',
    summary:
      "Library designs and notes of a board shared into one of the caller's conversations (B-06)",
    tags,
    security: session,
    request: { params: z.object({ conversationId: z.uuid(), boardId: z.uuid() }) },
    responses: {
      200: ok('Library designs and notes', extras),
      ...common,
      404: error('BOARD_SHARE_NOT_FOUND: not shared, revoked, owner blocked or unavailable'),
    },
  });
}
