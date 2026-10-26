import { RoomType, type BoardCard as BoardCardData } from '@tatva/contracts';
import { IdempotencyKeys, ROOM_LABEL } from '@tatva/core';
import { router } from 'expo-router';
import { useMemo, useRef, useState, type ReactNode } from 'react';
import { useAuth } from '@/lib/auth';
import { boardProblemOf, boardsApi, coverOf, forgetBoard, loadBoardList } from '@/lib/boards';
import { signInFlow } from '@/lib/sign-in-flow';
import { useToast } from '../Overlays';
import { useOffline } from '../States';
import { COPY, fmt } from './copy';
import { SaveSheet, type BoardOption, type SaveSheetResult } from './SaveSheet';
import { track } from '@/lib/analytics';

/** The photo being saved: its portfolio image id and the project's room. */
export interface SaveTarget {
  portfolioImageId: string;
  roomType: RoomType | null;
}

export const ROOM_OPTIONS = RoomType.options.map((value) => ({ value, label: ROOM_LABEL[value] }));

const optionOf = (b: BoardCardData, savedIn: ReadonlySet<string>): BoardOption => ({
  id: b.id,
  name: b.name,
  itemCount: b.item_count,
  roomLabel: b.room_type ? ROOM_LABEL[b.room_type] : null,
  cover: coverOf(b),
  thumbs: b.thumbs.map((t) => t.url),
  hasItem: savedIn.has(b.id),
});

/**
 * C-04 wired for H-34 (MB-3 T14, OD-18): one tap saves the photo to the suggested board (same room,
 * else the last used) and the sheet says where, with Change and Undo. With no boards the sheet opens
 * on the create form, prefilled from the project's room. A guest is sent to sign-in and comes back
 * to `returnTo`. The screen calls `open(target)`; the sheet is `sheet`.
 */
export function useSaveToBoard(returnTo: string): {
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
  const [savedIn, setSavedIn] = useState<Set<string>>(new Set());
  const [suggested, setSuggested] = useState<string | null>(null);
  const [result, setResult] = useState<SaveSheetResult>(null);
  const [savedTo, setSavedTo] = useState<{ boardId: string; itemId: string } | null>(null);
  const [saveKey, setSaveKey] = useState(0);
  const [creating, setCreating] = useState(false);
  const [limit, setLimit] = useState<number | undefined>(undefined);
  const [lastAction, setLastAction] = useState<(() => void) | null>(null);
  const [saved, setSaved] = useState<Set<string>>(new Set());

  function fail(err: unknown, retry: () => void) {
    const p = boardProblemOf(err);
    if (p.kind === 'source_unavailable' || p.kind === 'not_found') setResult('gone');
    else if (p.kind === 'duplicate') setResult('duplicate');
    else if (p.kind === 'board_limit') setLimit(p.limit);
    else {
      setLastAction(() => retry);
      setResult('error');
    }
    setSaveKey((k) => k + 1);
  }

  async function saveTo(t: SaveTarget, boardId: string) {
    const action = `save:${t.portfolioImageId}:${boardId}`;
    try {
      if (savedTo && savedTo.boardId !== boardId) {
        // Change: the item moves to the chosen board.
        await boardsApi.updateItem(savedTo.boardId, savedTo.itemId, {
          move_to_board_id: boardId,
        });
        setSavedTo({ boardId, itemId: savedTo.itemId });
        setResult('saved');
      } else {
        const r = await boardsApi.addItem(
          boardId,
          { kind: 'idea', portfolio_image_id: t.portfolioImageId },
          keys.current.keyFor(action),
          'H-34',
        );
        keys.current.release(action);
        setSavedTo({ boardId, itemId: r.item.id });
        setResult(r.already_present ? 'duplicate' : 'saved');
        if (!r.already_present) {
          // MB-7 (21/12 M-03): the photo id and whether the suggested board took it; no names.
          track(
            'idea_saved',
            { idea_id: t.portfolioImageId, board_was_suggested: boardId === suggested },
            'C-04',
          );
        }
      }
      setSavedIn((s) => new Set(s).add(boardId));
      setSaved((s) => new Set(s).add(t.portfolioImageId));
      forgetBoard(boardId);
      setSaveKey((k) => k + 1);
    } catch (err) {
      fail(err, () => void saveTo(t, boardId));
    }
  }

  function open(t: SaveTarget) {
    setTarget(t);
    setResult(null);
    setSavedTo(null);
    setLimit(undefined);
    setVisible(true);
    if (guest || offline) return;
    void (async () => {
      try {
        const [list, where, suggestion] = await Promise.all([
          loadBoardList(),
          boardsApi.savedIn(t.portfolioImageId),
          boardsApi.suggestion(t.roomType),
        ]);
        setBoards(list.value.data);
        setSavedIn(new Set(where.board_ids));
        setSuggested(suggestion.board_id);
        if (suggestion.board_id) await saveTo(t, suggestion.board_id);
      } catch (err) {
        fail(err, () => open(t));
      }
    })();
  }

  async function create(name: string, roomType: string | null) {
    if (!target) return;
    const action = `create:${target.portfolioImageId}:${name}`;
    setCreating(true);
    try {
      const board = await boardsApi.create(
        { name, ...(roomType ? { room_type: roomType as RoomType } : {}) },
        keys.current.keyFor(action),
        'C-04',
      );
      keys.current.release(action);
      setBoards((bs) => [board, ...bs]);
      await saveTo(target, board.id);
    } catch (err) {
      fail(err, () => void create(name, roomType));
    } finally {
      setCreating(false);
    }
  }

  async function undo() {
    if (!savedTo || !target) return;
    const board = boards.find((b) => b.id === savedTo.boardId);
    try {
      await boardsApi.removeItem(savedTo.boardId, savedTo.itemId);
      forgetBoard(savedTo.boardId);
      setSavedIn((s) => {
        const next = new Set(s);
        next.delete(savedTo.boardId);
        return next;
      });
      setSaved((s) => {
        const next = new Set(s);
        next.delete(target.portfolioImageId);
        return next;
      });
      setSavedTo(null);
      setVisible(false);
      toast(fmt.removedFrom(board?.name ?? ''));
    } catch (err) {
      fail(err, () => void undo());
    }
  }

  const options = useMemo(() => boards.map((b) => optionOf(b, savedIn)), [boards, savedIn]);
  const byId = (id: string | null | undefined) => options.find((o) => o.id === id) ?? null;
  const room = target?.roomType
    ? { value: target.roomType, label: ROOM_LABEL[target.roomType] }
    : undefined;

  const sheet = (
    <SaveSheet
      visible={visible}
      onClose={() => setVisible(false)}
      guest={guest}
      offline={offline}
      suggestedBoard={byId(suggested)}
      savedBoard={byId(savedTo?.boardId)}
      boards={options}
      result={result}
      roomOptions={ROOM_OPTIONS}
      defaultRoom={room}
      creating={creating}
      boardLimitReached={limit}
      saveKey={saveKey}
      onSave={(id) => target && void saveTo(target, id)}
      onCreateBoard={(name, r) => void create(name, r)}
      onUndo={() => void undo()}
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
