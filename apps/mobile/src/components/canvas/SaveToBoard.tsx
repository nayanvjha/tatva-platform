import { RoomType, type BoardCard as BoardCardData } from '@tatva/contracts';
import { IdempotencyKeys, ROOM_LABEL } from '@tatva/core';
import { router } from 'expo-router';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import {
  boardProblemOf,
  boardsApi,
  coverOf,
  findIdeaItem,
  findLibraryItem,
  findProductItem,
  forgetBoard,
  fetchBoardLimits,
  knownBoardLimits,
  learnBoardLimit,
  loadBoardList,
} from '@/lib/boards';
import { signInFlow } from '@/lib/sign-in-flow';
import { useToast } from '../Overlays';
import { useOffline } from '../States';
import { COPY, fmt } from './copy';
import {
  SaveSheet,
  type BoardOption,
  type SaveSheetResult,
  type SuggestionReason,
} from './SaveSheet';
import { track } from '@/lib/analytics';

/**
 * What is being saved: a photo by its portfolio image id, or (TC-15, D-EV-02) a library design by
 * its design id; and the room for the suggestion.
 */
export interface SaveTarget {
  portfolioImageId?: string;
  libraryDesignId?: string;
  /** EC-019 (D-EC-1902): a catalogue product by its id. */
  productId?: string;
  roomType: RoomType | null;
  /** The photo's URL, for the sheet's head thumbnail; a save fills it in when absent. */
  imageUrl?: string | null;
  title?: string | null;
}

/** Options for the hook; both optional so every caller of `useSaveToBoard(returnTo)` still fits. */
export interface SaveToBoardOptions {
  /**
   * The action on the toast after the sheet closes: "Change" reopens the sheet (from a tile
   * bookmark, the default), "See board" opens the board (from C-02 Save). PROPOSED on the sheet.
   */
  toastAction?: 'change' | 'see_board';
}

export const ROOM_OPTIONS = RoomType.options.map((value) => ({ value, label: ROOM_LABEL[value] }));

/** The id the sheet tracks a target by: the design id for a library design, else the photo id. */
const keyOf = (t: SaveTarget): string =>
  t.productId ?? t.libraryDesignId ?? t.portfolioImageId ?? '';

/** The `POST /boards/{id}/items` body for a target. */
const itemBody = (t: SaveTarget) =>
  t.productId
    ? { kind: 'product' as const, product_id: t.productId }
    : t.libraryDesignId
      ? { kind: 'library_design' as const, design_id: t.libraryDesignId }
      : { kind: 'idea' as const, portfolio_image_id: keyOf(t) };

const without = (s: ReadonlySet<string>, id: string) => {
  const next = new Set(s);
  next.delete(id);
  return next;
};

/**
 * C-04 wired for the feed, C-02 and H-34 (MB-3 T14, OD-18, tatva-canvas C-04): one tap saves the
 * photo to the suggested board (same room, else the last used) unless it is already on a board,
 * and the sheet says where. Each board is a checkbox row: checking adds the photo there too,
 * unchecking removes it (`DELETE /boards/{id}/items/{item}`; an item saved before this visit is
 * found by reading that board). With no boards the sheet opens on the create form, prefilled from
 * the project's room. On close a Toast says where it went ("Saved to Our bedroom" with "Change",
 * 4,000 ms), or "Removed from Our bedroom" with "Undo" when the last board was unchecked. Offline
 * the sheet does not open: a Toast says "Connect to save this idea." and nothing is queued. A
 * guest is sent to sign-in and comes back to `returnTo`. The screen calls `open(target)`; the
 * sheet is `sheet`; `saved` holds the photos saved somewhere, for the filled bookmark.
 */
export function useSaveToBoard(
  returnTo: string,
  options: SaveToBoardOptions = {},
): {
  open: (target: SaveTarget) => void;
  sheet: ReactNode;
  saved: ReadonlySet<string>;
} {
  const { state } = useAuth();
  const guest = state.kind !== 'signed_in';
  const offline = useOffline();
  const toast = useToast();
  const keys = useRef(new IdempotencyKeys());
  const [visible, setVisible] = useState(false);
  const [target, setTarget] = useState<SaveTarget | null>(null);
  const [boards, setBoards] = useState<BoardCardData[]>([]);
  const [loading, setLoading] = useState(false);
  const [savedIn, setSavedInState] = useState<Set<string>>(new Set());
  // Mirror of `savedIn` for writes that finish out of order (two quick unsaves): each one reads
  // the latest set, not the one its render captured.
  const savedInRef = useRef<Set<string>>(new Set());
  const setSavedIn = (next: Set<string>) => {
    savedInRef.current = next;
    setSavedInState(next);
  };
  // Item ids of this photo per board, learnt from saves or looked up for an unsave.
  const itemIds = useRef(new Map<string, string>());
  const [pending, setPending] = useState<Set<string>>(new Set());
  const [suggested, setSuggested] = useState<string | null>(null);
  const [reason, setReason] = useState<SuggestionReason>(null);
  const [result, setResult] = useState<SaveSheetResult>(null);
  const [lastBoard, setLastBoard] = useState<string | null>(null);
  const [removedFrom, setRemovedFrom] = useState<string | null>(null);
  const [created, setCreated] = useState<{ id: string; name: string } | null>(null);
  const [changed, setChanged] = useState(false);
  const [saveKey, setSaveKey] = useState(0);
  const [creating, setCreating] = useState(false);
  const [limit, setLimit] = useState<number | undefined>(undefined);
  const [lastAction, setLastAction] = useState<(() => void) | null>(null);
  const [saved, setSaved] = useState<Set<string>>(new Set());
  // Boards that refused this photo with BOARD_ITEM_LIMIT_REACHED, with the limit they stated.
  const [fullAt, setFullAt] = useState<ReadonlyMap<string, number>>(new Map());

  const bump = (boardId: string, by: 1 | -1) =>
    setBoards((bs) =>
      bs.map((b) => (b.id === boardId ? { ...b, item_count: Math.max(0, b.item_count + by) } : b)),
    );

  function fail(err: unknown, retry: () => void, boardId?: string) {
    const p = boardProblemOf(err);
    if (p.kind === 'source_unavailable' || p.kind === 'not_found') setResult('gone');
    else if (p.kind === 'duplicate') setResult('duplicate');
    else if (p.kind === 'board_limit') {
      learnBoardLimit('boards', p.limit);
      setLimit(p.limit || knownBoardLimits().boards || boards.length);
    } else if (p.kind === 'item_limit' && boardId) {
      // C-04 "Board full": the row turns into "Full ({n} items)", disabled; not a failed save.
      learnBoardLimit('items', p.limit);
      const n =
        p.limit ||
        knownBoardLimits().items ||
        boards.find((b) => b.id === boardId)?.item_count ||
        0;
      setFullAt((m) => new Map(m).set(boardId, n));
    } else {
      setLastAction(() => retry);
      setResult('error');
    }
  }

  const busy = (boardId: string, on: boolean) =>
    setPending((s) => (on ? new Set(s).add(boardId) : without(s, boardId)));

  async function saveTo(t: SaveTarget, boardId: string) {
    const action = `save:${keyOf(t)}:${boardId}`;
    busy(boardId, true);
    try {
      const r = await boardsApi.addItem(
        boardId,
        itemBody(t),
        keys.current.keyFor(action),
        t.productId ? 'EC-P-04' : 'H-34',
      );
      keys.current.release(action);
      itemIds.current.set(boardId, r.item.id);
      const url = r.item.idea?.image.url;
      if (url && !t.imageUrl) setTarget((cur) => (cur ? { ...cur, imageUrl: url } : cur));
      setResult(r.already_present ? 'duplicate' : 'saved');
      // C-04 "Created inline": the row's count follows the save ("Bedroom, 1 item").
      if (!r.already_present && !savedInRef.current.has(boardId)) bump(boardId, 1);
      if (!r.already_present && !t.libraryDesignId && !t.productId) {
        // MB-7 (21/12 M-03): the photo id and whether the suggested board took it; no names. A
        // library design is counted by the server's `board_item_added` (TC-15).
        track(
          'idea_saved',
          { idea_id: keyOf(t), board_was_suggested: boardId === suggested },
          'C-04',
        );
      }
      setLastBoard(boardId);
      setChanged(true);
      setSavedIn(new Set(savedInRef.current).add(boardId));
      setSaved((s) => new Set(s).add(keyOf(t)));
      forgetBoard(boardId);
      setSaveKey((k) => k + 1);
    } catch (err) {
      fail(err, () => void saveTo(t, boardId), boardId);
    } finally {
      busy(boardId, false);
    }
  }

  async function unsaveFrom(t: SaveTarget, boardId: string) {
    busy(boardId, true);
    try {
      let itemId = itemIds.current.get(boardId);
      if (!itemId) {
        itemId = t.productId
          ? (await findProductItem(boardId, t.productId))?.id
          : t.libraryDesignId
            ? (await findLibraryItem(boardId, t.libraryDesignId))?.id
            : (await findIdeaItem(boardId, keyOf(t)))?.id;
      }
      // Already gone from that board (another device): only the row needs to follow.
      if (itemId) {
        try {
          await boardsApi.removeItem(boardId, itemId);
        } catch (err) {
          // A 404 means it was already removed (another device): the unsave stands.
          if (!(err instanceof ApiError && err.status === 404)) throw err;
        }
      }
      itemIds.current.delete(boardId);
      if (itemId && savedInRef.current.has(boardId)) bump(boardId, -1);
      forgetBoard(boardId);
      setChanged(true);
      setRemovedFrom(boardId);
      const next = without(savedInRef.current, boardId);
      setSavedIn(next);
      setResult(next.size === 0 ? 'removed' : 'saved');
      if (next.size === 0) setSaved((p) => without(p, keyOf(t)));
    } catch (err) {
      fail(err, () => void unsaveFrom(t, boardId));
    } finally {
      busy(boardId, false);
    }
  }

  function open(t: SaveTarget) {
    if (!guest && offline) {
      // C-04 "Offline, tap on bookmark": the sheet does not open and nothing is queued.
      toast(COPY['C04.connectToSave']);
      return;
    }
    setTarget(t);
    setResult(null);
    setLastBoard(null);
    setRemovedFrom(null);
    setCreated(null);
    setChanged(false);
    setLimit(undefined);
    setFullAt(new Map());
    setPending(new Set());
    setSavedIn(new Set());
    itemIds.current = new Map();
    setVisible(true);
    if (guest) return;
    setLoading(true);
    void (async () => {
      try {
        // A3 (closes D-A2-20): `GET /boards/limits` is read at open, so "Full ({n} items)" and
        // the board limit show before the first refusal; it never fails the open (null), and the
        // numbers a refusal taught this session stay the fallback.
        const [list, where, suggestion, limits] = await Promise.all([
          loadBoardList(),
          t.productId
            ? boardsApi.savedInProduct(t.productId)
            : t.libraryDesignId
              ? boardsApi.savedInLibrary(t.libraryDesignId)
              : boardsApi.savedIn(keyOf(t)),
          boardsApi.suggestion(t.roomType),
          fetchBoardLimits(),
        ]);
        setBoards(list.value.data);
        // C-04 "Board limit": at the limit the sheet opens with the banner and "New board" off.
        const known = knownBoardLimits();
        if (limits) {
          if (limits.boards.used >= limits.boards.limit) setLimit(limits.boards.limit);
        } else if (known.boards && list.value.data.length >= known.boards) {
          setLimit(known.boards);
        }
        setSavedIn(new Set(where.board_ids));
        if (where.board_ids.length > 0) setSaved((p) => new Set(p).add(keyOf(t)));
        setSuggested(suggestion.board_id);
        setReason(suggestion.reason);
        setLoading(false);
        // One tap saves only a photo that is on no board yet; otherwise the sheet shows where.
        const pick = list.value.data.find((b) => b.id === suggestion.board_id);
        const pickFull = !!known.items && !!pick && pick.item_count >= known.items;
        if (suggestion.board_id && where.board_ids.length === 0 && !pickFull) {
          await saveTo(t, suggestion.board_id);
        }
      } catch (err) {
        setLoading(false);
        fail(err, () => open(t));
      }
    })();
  }

  async function create(name: string, roomType: string | null) {
    if (!target) return;
    const action = `create:${keyOf(target)}:${name}`;
    setCreating(true);
    try {
      const board = await boardsApi.create(
        { name, ...(roomType ? { room_type: roomType as RoomType } : {}) },
        keys.current.keyFor(action),
        'C-04',
      );
      keys.current.release(action);
      setBoards((bs) => [board, ...bs]);
      setCreated({ id: board.id, name: board.name });
      await saveTo(target, board.id);
    } catch (err) {
      fail(err, () => void create(name, roomType));
    } finally {
      setCreating(false);
    }
  }

  const nameOf = (id: string | null | undefined) => boards.find((b) => b.id === id)?.name ?? '';

  function close() {
    setVisible(false);
    const t = target;
    if (!t || !changed || guest) return;
    if (savedIn.size > 0) {
      // As the sheet's rows read: the suggested board first, then list order.
      const ordered = boards
        .map((b) => b.id)
        .filter((id) => savedIn.has(id))
        .sort((a, b) => Number(b === suggested) - Number(a === suggested));
      if (ordered.length === 0) return;
      const names = fmt.boardNames(ordered.map(nameOf).filter(Boolean));
      // C-04 "Created inline": the new board is named even when another board holds it too.
      if (created && savedIn.has(created.id)) {
        toast(fmt.createdAndSaved(created.name));
        return;
      }
      const first = ordered[0]!;
      toast(
        fmt.savedTo(names),
        options.toastAction === 'see_board'
          ? { label: COPY['C04.seeBoard'], onPress: () => router.push(`/boards/${first}`) }
          : { label: COPY['C04.change'], onPress: () => open(t) },
      );
    } else if (removedFrom) {
      const board = removedFrom;
      toast(fmt.removedFrom(nameOf(board)), {
        label: COPY['C04.undo'],
        onPress: () => void saveTo(t, board),
      });
    }
  }

  const itemLimit = knownBoardLimits().items;
  const boardOptions = useMemo(
    () =>
      boards.map((b): BoardOption => {
        const hasItem = savedIn.has(b.id);
        // A board holding this photo stays a checkbox so it can be unchecked.
        const full = hasItem
          ? undefined
          : (fullAt.get(b.id) ??
            (itemLimit !== undefined && b.item_count >= itemLimit ? itemLimit : undefined));
        return {
          id: b.id,
          name: b.name,
          itemCount: b.item_count,
          roomLabel: b.room_type ? ROOM_LABEL[b.room_type] : null,
          cover: coverOf(b),
          thumbs: b.thumbs.map((th) => th.url),
          full,
          hasItem,
          pending: pending.has(b.id),
        };
      }),
    [boards, savedIn, pending, fullAt, itemLimit],
  );
  const byId = (id: string | null | undefined) => boardOptions.find((o) => o.id === id) ?? null;
  const room = target?.roomType
    ? { value: target.roomType, label: ROOM_LABEL[target.roomType] }
    : undefined;

  const sheet = (
    <SaveSheet
      visible={visible}
      onClose={close}
      guest={guest}
      offline={offline}
      loading={loading}
      item={{ imageUrl: target?.imageUrl, title: target?.title }}
      suggestedBoard={byId(suggested)}
      suggestionReason={reason}
      savedBoard={byId(lastBoard)}
      boards={boardOptions}
      result={result}
      roomOptions={ROOM_OPTIONS}
      defaultRoom={room}
      creating={creating}
      boardLimitReached={limit}
      saveKey={saveKey}
      onSave={(id) => target && void saveTo(target, id)}
      onUnsave={(id) => target && void unsaveFrom(target, id)}
      onCreateBoard={(name, r) => void create(name, r)}
      onRetry={() => lastAction?.()}
      onSignIn={() => {
        setVisible(false);
        signInFlow.startGated(COPY['C04.guest'], returnTo);
        router.push('/sign-in');
      }}
      onOpenBoards={() => {
        setVisible(false);
        router.push('/boards');
      }}
    />
  );
  return { open, sheet, saved };
}
