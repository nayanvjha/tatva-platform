import {
  BoardCanvasConflictDetails,
  BoardCanvasView,
  BoardExport,
  CopyBoardResult,
  SharedBoardCanvas,
  type CopyBoard,
  type CreateBoardExport,
  type PutBoardCanvas,
} from '@tatva/contracts';
import { z } from 'zod';
import { api, ApiError } from '../api';

const enc = encodeURIComponent;
const NoContent = z.undefined();

/** A4 routes (contracts 0.38.0, D-A4-04, D-A4-35): the canvas, Keep both, the recipient view, exports. */
export const canvasApi = {
  get: (boardId: string) =>
    api.request(`/boards/${enc(boardId)}/canvas`, { schema: BoardCanvasView, screenId: 'B-04' }),
  put: (boardId: string, body: PutBoardCanvas) =>
    api.request(`/boards/${enc(boardId)}/canvas`, {
      method: 'PUT',
      body,
      schema: BoardCanvasView,
      screenId: 'B-04',
    }),
  copy: (boardId: string, body: CopyBoard, idempotencyKey: string) =>
    api.request(`/boards/${enc(boardId)}/copy`, {
      method: 'POST',
      body,
      schema: CopyBoardResult,
      idempotencyKey,
      screenId: 'B-04',
    }),
  shared: (conversationId: string, boardId: string) =>
    api.request(`/shared-boards/by-conversation/${enc(conversationId)}/${enc(boardId)}/canvas`, {
      schema: SharedBoardCanvas,
      screenId: 'B-07',
    }),
  createExport: (boardId: string, body: CreateBoardExport) =>
    api.request(`/boards/${enc(boardId)}/exports`, {
      method: 'POST',
      body,
      schema: BoardExport,
      screenId: 'B-07',
    }),
  getExport: (boardId: string, exportId: string) =>
    api.request(`/boards/${enc(boardId)}/exports/${enc(exportId)}`, { schema: BoardExport }),
  deleteExport: (boardId: string, exportId: string) =>
    api.request(`/boards/${enc(boardId)}/exports/${enc(exportId)}`, {
      method: 'DELETE',
      schema: NoContent,
    }),
};

/** The server copy carried by a 409 BOARD_CANVAS_CONFLICT, or null for any other error. */
export function conflictOf(err: unknown): BoardCanvasConflictDetails | null {
  if (!(err instanceof ApiError) || err.code !== 'BOARD_CANVAS_CONFLICT') return null;
  const parsed = BoardCanvasConflictDetails.safeParse(err.details);
  return parsed.success ? parsed.data : null;
}
