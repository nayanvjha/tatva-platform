import {
  AddBoardItemResult,
  type AppFlags,
  BoardAiPictures,
  BoardDetail,
  BoardExtras,
  BoardItem,
  BoardLikes,
  BoardLimits,
  BoardList,
  BoardProducts,
  SavedIn,
  SaveSuggestion,
  Share,
  ShareList,
  SharedBoardDetail,
  type AddBoardItem,
  type BoardCard,
  type BoardLibraryItem,
  type CreateBoard,
  type CreateShare,
  type RoomType,
  type UpdateBoard,
  type UpdateBoardItem,
} from '@tatva/contracts';
import { z } from 'zod';
import { api, ApiError, NetworkError } from './api';
import { dropCache, readCache, writeCache } from './offline-cache';
import {
  currentFeatures,
  featureOn,
  refreshFeatures,
  resetFeatures,
  useFeatures,
  type Features,
} from './features';

/**
 * The app's boards data layer (MB-3 T11): the `/boards` reads and writes, the save suggestion,
 * shares and the recipient's read-only view, plus the `GET /app/flags` switch every board surface
 * reads first. With `features.boards` off the API answers 404 to every board route and the app
 * draws nothing of boards (prompt 04 section 10).
 */

const NoContent = z.undefined();
const enc = encodeURIComponent;

export const BOARD_LIST_CACHE = 'boards:list';
export const boardCacheKey = (id: string) => `boards:detail:${id}`;

export const boardsApi = {
  list: (cursor?: string) =>
    api.request(cursor ? `/boards?limit=50&cursor=${enc(cursor)}` : '/boards?limit=50', {
      schema: BoardList,
      screenId: 'B-01',
    }),
  detail: (id: string) =>
    api.request(`/boards/${enc(id)}`, { schema: BoardDetail, screenId: 'B-02' }),
  create: (body: CreateBoard, idempotencyKey: string, screenId = 'B-03') =>
    api.request('/boards', {
      method: 'POST',
      body,
      schema: BoardDetail,
      idempotencyKey,
      screenId,
    }),
  update: (id: string, body: UpdateBoard) =>
    api.request(`/boards/${enc(id)}`, { method: 'PATCH', body, schema: BoardDetail }),
  remove: (id: string) =>
    api.request(`/boards/${enc(id)}`, { method: 'DELETE', schema: NoContent }),
  /** 201 new, 200 when the image is already there (`already_present`); both succeed. */
  addItem: (id: string, body: AddBoardItem, idempotencyKey: string, screenId = 'B-02') =>
    api.request(`/boards/${enc(id)}/items`, {
      method: 'POST',
      body,
      schema: AddBoardItemResult,
      idempotencyKey,
      screenId,
    }),
  updateItem: (id: string, itemId: string, body: UpdateBoardItem) =>
    api.request(`/boards/${enc(id)}/items/${enc(itemId)}`, {
      method: 'PATCH',
      body,
      schema: BoardItem,
    }),
  removeItem: (id: string, itemId: string) =>
    api.request(`/boards/${enc(id)}/items/${enc(itemId)}`, { method: 'DELETE', schema: NoContent }),
  suggestion: (roomType: RoomType | null) =>
    api.request(roomType ? `/boards/suggestion?room_type=${enc(roomType)}` : '/boards/suggestion', {
      schema: SaveSuggestion,
    }),
  savedIn: (portfolioImageId: string) =>
    api.request(`/boards/saved-in?portfolio_image_id=${enc(portfolioImageId)}`, {
      schema: SavedIn,
    }),
  /** TC-15 (D-EV-02): where one library design sits among the caller's boards. */
  savedInLibrary: (designId: string) =>
    api.request(`/boards/saved-in?library_design_id=${enc(designId)}`, { schema: SavedIn }),
  /** EC-019 (D-EC-1902): where one catalogue product sits among the caller's boards. */
  savedInProduct: (productId: string) =>
    api.request(`/boards/saved-in?product_id=${enc(productId)}`, { schema: SavedIn }),
  /** EC-019 (D-EC-1902): the catalogue products saved to the board (B-02). */
  products: (id: string) =>
    api.request(`/boards/${enc(id)}/products`, { schema: BoardProducts, screenId: 'B-02' }),
  /** T2-3b: the board's private AI pictures, owner only (B-02, B-04, B-07). */
  aiPictures: (id: string) =>
    api.request(`/boards/${enc(id)}/ai-pictures`, { schema: BoardAiPictures, screenId: 'B-02' }),
  /** TC-15 (D-EV-02, D-EV-04): the board's library designs and every item note (B-02). */
  extras: (id: string) =>
    api.request(`/boards/${enc(id)}/extras`, { schema: BoardExtras, screenId: 'B-02' }),
  /** Design parity P1.3: what the owner likes about each item (C-04), owner only. */
  likes: (id: string) =>
    api.request(`/boards/${enc(id)}/likes`, { schema: BoardLikes, screenId: 'C-04' }),
  /** TC-15: the same for a board shared into a conversation (B-06). */
  sharedExtras: (conversationId: string, boardId: string) =>
    api.request(`/shared-boards/by-conversation/${enc(conversationId)}/${enc(boardId)}/extras`, {
      schema: BoardExtras,
      screenId: 'B-06',
    }),
  shares: (id: string) => api.request(`/boards/${enc(id)}/shares`, { schema: ShareList }),
  share: (id: string, body: CreateShare, idempotencyKey: string) =>
    api.request(`/boards/${enc(id)}/shares`, {
      method: 'POST',
      body,
      schema: Share,
      idempotencyKey,
      screenId: 'B-05',
    }),
  stopSharing: (id: string, shareId: string) =>
    api.request(`/boards/${enc(id)}/shares/${enc(shareId)}`, {
      method: 'DELETE',
      schema: NoContent,
    }),
  /** A3 (D-A3-01): the caller's board count and the per-board limits, read before a refusal. */
  limits: () => api.request('/boards/limits', { schema: BoardLimits }),
  shared: (conversationId: string, boardId: string) =>
    api.request(`/shared-boards/by-conversation/${enc(conversationId)}/${enc(boardId)}`, {
      schema: SharedBoardDetail,
      screenId: 'B-06',
    }),
};

// ---------------------------------------------------------------------------------------------
// Reads with an offline copy (B-01, B-02)

export interface Cached<T> {
  value: T;
  /** When the value was loaded; from the offline copy, when it was saved. */
  loadedAt: string;
  fromCache: boolean;
}

/** Every page of B-01 (at most `boards_per_user`). Offline with a copy, the copy. */
async function allBoards(): Promise<BoardList> {
  const first = await boardsApi.list();
  const data = [...first.data];
  let cursor = first.next_cursor;
  while (cursor) {
    const page = await boardsApi.list(cursor);
    data.push(...page.data);
    cursor = page.next_cursor;
  }
  return { data, next_cursor: null };
}

export async function loadBoardList(now = Date.now()): Promise<Cached<BoardList>> {
  try {
    const value = await allBoards();
    writeCache(BOARD_LIST_CACHE, value, new Date(now));
    return { value, loadedAt: new Date(now).toISOString(), fromCache: false };
  } catch (err) {
    if (err instanceof NetworkError) {
      const copy = await readCache(BOARD_LIST_CACHE, BoardList, now);
      if (copy) return { value: copy.value, loadedAt: copy.savedAt, fromCache: true };
    }
    throw err;
  }
}

/** One board for B-02; a 404 forgets its copy so a deleted board never comes back offline. */
export async function loadBoard(id: string, now = Date.now()): Promise<Cached<BoardDetail>> {
  try {
    const value = await boardsApi.detail(id);
    writeCache(boardCacheKey(id), value, new Date(now));
    return { value, loadedAt: new Date(now).toISOString(), fromCache: false };
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) dropCache(boardCacheKey(id));
    if (err instanceof NetworkError) {
      const copy = await readCache(boardCacheKey(id), BoardDetail, now);
      if (copy) return { value: copy.value, loadedAt: copy.savedAt, fromCache: true };
    }
    throw err;
  }
}

/**
 * C-04 unsave: the item that holds one portfolio image on one board. `saved-in` names the boards
 * but not the item ids, so the board is read once; null when the image is not (or no longer) there.
 */
export async function findIdeaItem(
  boardId: string,
  portfolioImageId: string,
): Promise<BoardItem | null> {
  const board = await boardsApi.detail(boardId);
  return (
    board.items.find((i) => i.kind === 'idea' && i.idea?.portfolio_image_id === portfolioImageId) ??
    null
  );
}

/** TC-15: the item that holds one library design on one board, read through `/extras`. */
export async function findLibraryItem(
  boardId: string,
  designId: string,
): Promise<{ id: string } | null> {
  const extras = await boardsApi.extras(boardId);
  return extras.library_items.find((i) => i.design?.id === designId) ?? null;
}

/** EC-019 (D-EC-1902): the item that holds one catalogue product on one board. */
export async function findProductItem(
  boardId: string,
  productId: string,
): Promise<{ id: string } | null> {
  const list = await boardsApi.products(boardId);
  return list.product_items.find((i) => i.product_id === productId) ?? null;
}

/**
 * TC-15 (D-EV-02): a library design drawn as a B-02 or B-06 tile. The tile's photo, title and
 * source line come from the design (the source's name stands where a maker's name would); a design
 * that is no longer available keeps its snapshot, as an idea does.
 */
export function libraryAsItem(li: BoardLibraryItem): BoardItem {
  const d = li.design;
  return {
    id: li.id,
    board_id: li.board_id,
    kind: 'library_design',
    state: li.state,
    sort_order: li.sort_order,
    idea: d
      ? {
          portfolio_image_id: d.id,
          project_id: d.id,
          professional: { id: d.id, slug: '', display_name: d.source_name },
          image: {
            file_id: d.image.file_id,
            url: d.image.display,
            width: d.image.width,
            height: d.image.height,
            alt: d.image.alt,
          },
        }
      : null,
    note_text: null,
    swatch: null,
    snapshot: li.snapshot,
    created_at: li.created_at,
    is_sample: d?.is_seed === true,
  };
}

/** The B-02 items with the library designs in board order (`sort_order`, then creation). */
export function mergeLibraryItems(
  items: readonly BoardItem[],
  extras: BoardExtras | null,
): BoardItem[] {
  if (!extras || extras.library_items.length === 0) return [...items];
  return [...items, ...extras.library_items.map(libraryAsItem)].sort(
    (a, b) => a.sort_order - b.sort_order || a.created_at.localeCompare(b.created_at),
  );
}

/** Forgets the offline copies after a write, so the next read is fresh. */
export function forgetBoard(id?: string): void {
  dropCache(BOARD_LIST_CACHE);
  if (id) dropCache(boardCacheKey(id));
}

// ---------------------------------------------------------------------------------------------
// Errors as the board screens draw them

export type BoardProblem =
  | { kind: 'offline' }
  | { kind: 'not_found' }
  | { kind: 'board_limit'; limit: number }
  | { kind: 'item_limit'; limit: number }
  | { kind: 'note_limit'; limit: number }
  | { kind: 'duplicate' }
  | { kind: 'source_unavailable' }
  | { kind: 'share_target'; reason: string }
  | { kind: 'rate_limited'; seconds: number }
  | { kind: 'failed' };

const limitOf = (err: ApiError) => {
  const l = err.details.limit;
  return typeof l === 'number' ? l : 0;
};

export function boardProblemOf(err: unknown): BoardProblem {
  if (err instanceof NetworkError) return err.timedOut ? { kind: 'failed' } : { kind: 'offline' };
  if (!(err instanceof ApiError)) return { kind: 'failed' };
  switch (err.code) {
    case 'NOT_FOUND':
    case 'BOARD_NOT_FOUND':
    case 'BOARD_SHARE_NOT_FOUND':
      return { kind: 'not_found' };
    case 'BOARD_LIMIT_REACHED':
      return { kind: 'board_limit', limit: limitOf(err) };
    case 'BOARD_ITEM_LIMIT_REACHED':
      return { kind: 'item_limit', limit: limitOf(err) };
    case 'BOARD_NOTE_LIMIT_REACHED':
      return { kind: 'note_limit', limit: limitOf(err) };
    case 'BOARD_ITEM_EXISTS':
      return { kind: 'duplicate' };
    case 'BOARD_ITEM_SOURCE_UNAVAILABLE':
      return { kind: 'source_unavailable' };
    case 'BOARD_SHARE_TARGET_INVALID': {
      const r = err.details.reason;
      return { kind: 'share_target', reason: typeof r === 'string' ? r : 'unknown' };
    }
    case 'RATE_LIMITED': {
      const s = err.details.retry_after_s;
      return { kind: 'rate_limited', seconds: typeof s === 'number' && s > 0 ? Math.ceil(s) : 60 };
    }
    default:
      return { kind: 'failed' };
  }
}

/** The line B-05 shows when a conversation cannot take the board (prompt 04 section 9). */
export function shareTargetLine(reason: string): string {
  switch (reason) {
    case 'awaiting_reply':
      return 'You can share boards once they have replied.';
    case 'declined':
    case 'closed':
      return 'This conversation is closed.';
    case 'blocked':
    case 'counterpart_unavailable':
      return 'You can no longer send messages here.';
    case 'account_suspended':
      return 'Your account cannot send messages right now.';
    default:
      return 'This conversation cannot take the board.';
  }
}

/** The tile cover a B-01 card or save-sheet row draws, from the contract's card. */
export function coverOf(card: Pick<BoardCard, 'cover'>) {
  return card.cover ? { uri: card.cover.url } : null;
}

// ---------------------------------------------------------------------------------------------
// Board limits as the server last stated them

/**
 * `boards_per_user` and `items_per_board` as last stated: read from `GET /boards/limits` (A3) and
 * also learnt from the `details.limit` of a BOARD_LIMIT_REACHED or BOARD_ITEM_LIMIT_REACHED
 * answer, so a refusal still teaches the number when the read fails (an older API, offline). The
 * API stays the judge: a stale number only changes what the sheet draws first.
 */
const learntLimits: { boards?: number; items?: number } = {};

export function learnBoardLimit(kind: 'boards' | 'items', limit: number): void {
  if (Number.isInteger(limit) && limit > 0) learntLimits[kind] = limit;
}

export function knownBoardLimits(): Readonly<{ boards?: number; items?: number }> {
  return learntLimits;
}

/**
 * A3 (D-A3-01, closes D-A2-20): `GET /boards/limits` at open, so B-01, B-02 and C-04 can draw a
 * limit before the server refuses. The numbers are also learnt for the rest of the session. Any
 * failure (an older API, offline) answers null and the screens keep the refusal path.
 */
export async function fetchBoardLimits(): Promise<BoardLimits | null> {
  try {
    const limits = await boardsApi.limits();
    if (typeof limits !== 'object' || limits === null) return null;
    learnBoardLimit('boards', limits.boards.limit);
    learnBoardLimit('items', limits.items_per_board);
    return limits;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------------------------
// One-visit notes and the signed-out return

/** B-05 to B-02 (tatva-boards "B-02 / Returned from sharing"): the name, shown once. */
const sharedWith = new Map<string, string>();

export function noteSharedWith(boardId: string, name: string): void {
  sharedWith.set(boardId, name);
}

export function takeSharedWith(boardId: string): string | null {
  const name = sharedWith.get(boardId) ?? null;
  sharedWith.delete(boardId);
  return name;
}

/** True when the API says the session is gone mid-task (matrix "Unauthorized: standard return"). */
export function isSignedOut(err: unknown): boolean {
  return (
    err instanceof ApiError &&
    (err.status === 401 || err.code === 'SESSION_EXPIRED' || err.code === 'UNAUTHENTICATED')
  );
}

/**
 * B-03 "Signed out, entries kept": what was typed on Create a board, kept in memory for this app
 * session only and given back once on the next open of the form.
 */
let draft: { name: string; room: RoomType | null } | null = null;

export function keepBoardDraft(value: { name: string; room: RoomType | null }): void {
  draft = value;
}

export function takeBoardDraft(): { name: string; room: RoomType | null } | null {
  const d = draft;
  draft = null;
  return d;
}

function forgetBoardLimits(): void {
  delete learntLimits.boards;
  delete learntLimits.items;
}

// ---------------------------------------------------------------------------------------------
// GET /app/flags, now read through GET /app/features (EC-003)

/**
 * The four Amendment A switches, derived from the central registry (`lib/features`), so every
 * surface that asks `useAppFlags()` reads the one route. Stable per answer for
 * `useSyncExternalStore`.
 */
let flagsFrom: Features | null = null;
let flags: AppFlags = { canvas: false, boards: false, canvas_prefs: false, ai: false };

function toAppFlags(f: Features): AppFlags {
  if (f === flagsFrom) return flags;
  flagsFrom = f;
  flags = {
    canvas: featureOn(f, 'inspiration_feed'),
    boards: featureOn(f, 'collections'),
    canvas_prefs: featureOn(f, 'canvas_prefs'),
    ai: featureOn(f, 'ai'),
  };
  return flags;
}

/**
 * Asks the API which areas the app may show. Any failure keeps the last answer (off until one
 * arrives): a switch that cannot be read never turns a surface on.
 */
export function refreshAppFlags(): Promise<AppFlags> {
  return refreshFeatures().then(toAppFlags);
}

export function currentAppFlags(): AppFlags {
  return toAppFlags(currentFeatures());
}

/** Tests only: forget the answer (and any board limits learnt from the server). */
export function resetAppFlags(): void {
  forgetBoardLimits();
  sharedWith.clear();
  draft = null;
  flagsFrom = null;
  resetFeatures();
}

/** The flags, read once per launch and again on every return to the foreground. */
export function useAppFlags(): AppFlags {
  return toAppFlags(useFeatures());
}
