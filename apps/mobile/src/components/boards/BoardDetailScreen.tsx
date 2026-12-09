import { AITag } from '../ai/AITag';
import { OutputLevelBadge } from '../ai/OutputLevelBadge';
import { BoardMoodboardRow } from '../ai/BoardMoodboardRow';
import {
  AI_PICTURE_LEVEL,
  BoardList,
  type BoardCard as BoardCardData,
  type BoardDetail,
  type BoardExtras,
  type BoardItem,
  type BoardLimits,
  type Swatch,
} from '@tatva/contracts';
import { IdempotencyKeys, ROOM_LABEL } from '@tatva/core';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import {
  BOARD_LIST_CACHE,
  boardProblemOf,
  boardsApi,
  fetchBoardLimits,
  forgetBoard,
  isSignedOut,
  loadBoard,
  loadBoardList,
  mergeLibraryItems,
  takeSharedWith,
  useAppFlags,
  type Cached,
} from '@/lib/boards';
import { boardDetailsApi, useBoardDescription } from '@/lib/member-controls';
import { formatTime } from '@/lib/dates';
import { readCache } from '@/lib/offline-cache';
import { color, radius, size, space, typography } from '@/theme';
import { AppBar } from '../AppBar';
import { Button } from '../Button';
import { BoardCard } from '../canvas/BoardCard';
import { COPY, fmt } from '../canvas/copy';
import { ListRow } from '../Display';
import { FilterChips } from '../canvas/FilterChips';
import { MasonryGrid, type MasonryItem } from '../canvas/MasonryGrid';
import { PaletteStrip } from '../canvas/PaletteStrip';
import { BottomSheet, useToast } from '../Overlays';
import { OverflowMenu, type MenuItem } from '../safety/OverflowMenu';
import { Banner, ErrorState, Skeleton, useOffline } from '../States';
import { StatusScreen } from '../StatusScreen';
import { Text } from '../Text';
import { TextField } from '../TextField';
import { aspectOf, BoardItemTile } from './BoardItemTile';
import { SuspendedBoardsNotice, useSignedOutReturn } from './BoardNotices';
import { BoardProductsSection, useBoardProducts } from './BoardProductsSection';
import { BOARDS } from './copy';
import { useBoardToProject } from '../projects/SaveToProject';
import { useFeatures } from '@/lib/features';
import { SPINE_COPY, spineOn } from '@/lib/project-spine';
import { DeleteBoardDialog } from './DeleteBoardDialog';
import { useReadOnlyBoards } from './MyBoards';
import { track } from '@/lib/analytics';
import * as SecureStore from 'expo-secure-store';
import { useCanvasSummary } from '@/lib/editor/canvas-summary';
import { BoardCanvas } from '../editor/BoardCanvas';
import { IconButton } from '../IconButton';
import { FromThisDesignLinks } from '../ai-workspace/Plan3d';

type Filter = 'all' | 'ideas' | 'notes' | 'swatches';
const KIND_OF: Record<Exclude<Filter, 'all'>, BoardItem['kind']> = {
  ideas: 'idea',
  notes: 'note',
  swatches: 'colour_swatch',
};
const NOTE_MAX = 500;
/** TC-15 (D-EV-04): the note on any item (the server's limit). */
const ITEM_NOTE_MAX = 280;
/** The note counter appears this many characters before the limit (B-02 "Add note, keyboard open"). */
const NOTE_COUNTER_LEAD = 100;
const CHIP_SKELETONS = [56, 72, 88, 96];
/** What a tile's caption takes under it for the column balance: a title line and the source row. */
const CAPTION = space[8] + typography.label.lineHeight + space[4] + space[24];
const HEX = /^#?([0-9a-fA-F]{6})$/;

type Load =
  | { kind: 'loading' }
  | { kind: 'ready'; board: Cached<BoardDetail> }
  | { kind: 'failed' }
  | { kind: 'deleted' };

/**
 * B-02 Board detail (prompt 61.2, MB-3 subset, tatva-boards B-02): cover (16:9, or the board name
 * set in Spectral on subtle ground when there is no photo), name and "Living room · 9 items · Private",
 * the palette strip (up to 8 named colours, never labelled AI), chips All, Ideas, Notes, Swatches
 * (a zero count is hidden; products, AI designs and own photos are not built), and the masonry of
 * items. Each tile's menu: Open source, Set as cover, Move to another board, Move up, Move down
 * (the non-gesture reorder) and Remove with Undo. Add note and Add colour from the bar's menu.
 * The scroll ends in "Take this board further" on the subtle ground; MB-3 has only "Find
 * professionals for this board" there (hidden for professional owners). "Shop this board" waits
 * for products and "Arrange on canvas" for B-04, so neither is drawn, and there is no sticky bar.
 * Offline shows the last copy with every write disabled; a suspended account reads only.
 *
 * A3 (Part 10, tatva-boards B-02 frames): loading draws the header from the B-01 copy at once,
 * eight empty palette chips, chip skeletons and six masonry slots; `GET /boards/limits` turns
 * "Add note" and "Add colour" off with "This board is full." at the item cap (the refusal stays
 * the fallback); an empty board, offline or a cached copy show Share disabled; the tile menu is
 * titled with the item and an unavailable item offers Remove only; a move offers Undo; the note
 * sheet carries the privacy helper; "Shared with {name} in Messages." shows once after B-05; an
 * expired session mid-task returns here after sign-in (T-G01). "Add colour" stays in the menu
 * although the frame leaves it out: it is the only way to add a swatch (D-A3-22).
 */
export function BoardDetailScreen({ id }: { id: string }) {
  const opened = useRef(false);
  const { state } = useAuth();
  const professional = state.kind === 'signed_in' && state.me.active_role === 'professional';
  const offline = useOffline();
  const readOnly = useReadOnlyBoards();
  const flags = useAppFlags();
  const toast = useToast();
  const keys = useRef(new IdempotencyKeys());
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [filter, setFilter] = useState<Filter>('all');
  const description = useBoardDescription(id, () => boardDetailsApi.own(id, 'B-02'));
  // TC-15 (D-EV-02, D-EV-04): library designs and item notes, read beside the board; a failed
  // read leaves both out and never fails the board.
  const [extras, setExtras] = useState<BoardExtras | null>(null);
  const [noting, setNoting] = useState<BoardItem | null>(null);
  const [itemNote, setItemNote] = useState('');
  const [itemNoteError, setItemNoteError] = useState<string | null>(null);
  const [barMenu, setBarMenu] = useState(false);
  // MVP-T15: the board in a home project (behind the project spine).
  const spine = spineOn(useFeatures());
  const toProject = useBoardToProject(id);
  const [itemMenu, setItemMenu] = useState<{ title: string; items: MenuItem[] } | null>(null);
  const [moving, setMoving] = useState<BoardItem | null>(null);
  const [others, setOthers] = useState<BoardCardData[]>([]);
  const [noteOpen, setNoteOpen] = useState(false);
  const [note, setNote] = useState('');
  const [colourOpen, setColourOpen] = useState(false);
  const [hex, setHex] = useState('');
  const [colourName, setColourName] = useState('');
  const [busy, setBusy] = useState(false);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [paletteInfo, setPaletteInfo] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [limits, setLimits] = useState<BoardLimits | null>(null);
  const [preview, setPreview] = useState<BoardCardData | null>(null);
  const [sharedWith, setSharedWith] = useState<string | null>(() => takeSharedWith(id));
  const signedOut = useSignedOutReturn();
  const seq = useRef(0);
  // A4 (tatva-boards B-02 "Canvas arrangement exists", D-A4-18): whether the board has a canvas.
  const canvasSummary = useCanvasSummary(id, flags.boards);
  const hasCanvas = (canvasSummary.onPage ?? 0) > 0;
  const [coach, setCoach] = useState(false);
  useEffect(() => {
    let live = true;
    void SecureStore.getItemAsync(COACH_KEY).then((v) => {
      if (live && !v) setCoach(true);
    });
    return () => {
      live = false;
    };
  }, []);
  const dismissCoach = () => {
    setCoach(false);
    void SecureStore.setItemAsync(COACH_KEY, '1');
  };
  const openCanvas = () => router.push(`/boards/${id}/canvas`);
  // EC-019 (D-EC-1902): products saved to the board, read beside it.
  const boardProducts = useBoardProducts(id, true);
  const refreshProducts = boardProducts.refresh;

  // Loading draws the header from the B-01 copy at once (tatva-boards "B-02 / Loading").
  useEffect(() => {
    let live = true;
    void readCache(BOARD_LIST_CACHE, BoardList).then((copy) => {
      const hit = copy?.value.data.find((b) => b.id === id) ?? null;
      if (live) setPreview(hit);
    });
    return () => {
      live = false;
    };
  }, [id]);

  const reload = useCallback(() => {
    const mine = ++seq.current;
    void fetchBoardLimits().then((l) => {
      if (mine === seq.current) setLimits(l);
    });
    refreshProducts();
    boardsApi.extras(id).then(
      (x) => {
        if (mine === seq.current) setExtras(x);
      },
      () => {
        if (mine === seq.current) setExtras(null);
      },
    );
    loadBoard(id).then(
      (board) => {
        if (mine !== seq.current) return;
        setLoad({ kind: 'ready', board });
        if (!opened.current && !board.fromCache) {
          // MB-7 (21/12 M-04): once per visit; the id and the item count, never the name.
          opened.current = true;
          track('board_opened', { board_id: id, item_count: board.value.item_count }, 'B-02');
        }
      },
      (err: unknown) => {
        if (mine !== seq.current) return;
        setLoad(
          boardProblemOf(err).kind === 'not_found' ? { kind: 'deleted' } : { kind: 'failed' },
        );
      },
    );
  }, [id, refreshProducts]);
  useFocusEffect(reload);

  const board = load.kind === 'ready' ? load.board.value : null;
  const items = useMemo(() => mergeLibraryItems(board?.items ?? [], extras), [board, extras]);
  const notes = useMemo(
    () => new Map((extras?.notes ?? []).map((n) => [n.item_id, n.note])),
    [extras],
  );
  const counts = useMemo(
    () => ({
      ideas: items.filter((i) => i.kind === 'idea' || i.kind === 'library_design').length,
      notes: items.filter((i) => i.kind === 'note').length,
      swatches: items.filter((i) => i.kind === 'colour_swatch').length,
    }),
    [items],
  );
  const active: Filter = filter !== 'all' && counts[filter] === 0 ? 'all' : filter;
  const shownItems =
    active === 'all'
      ? items
      : items.filter(
          (i) => i.kind === KIND_OF[active] || (active === 'ideas' && i.kind === 'library_design'),
        );
  const noteMax = limits?.note_length ?? NOTE_MAX;
  const fromCache = load.kind === 'ready' && load.board.fromCache;
  const canWrite = !readOnly && !offline && !fromCache;
  const full = !!board && limits !== null && board.item_count >= limits.items_per_board;

  const failAction = (err: unknown) => {
    if (isSignedOut(err)) {
      signedOut(BOARDS.signedOutBoard(board?.name ?? ''), `/boards/${id}`);
      return;
    }
    const p = boardProblemOf(err);
    if (p.kind === 'item_limit') toast(BOARDS.itemLimit(p.limit));
    else if (p.kind === 'note_limit') toast(BOARDS.noteLimit(p.limit));
    else toast(BOARDS.actionFailed);
  };
  const after = (message?: string) => {
    forgetBoard(id);
    if (message) toast(message);
    reload();
  };

  const readd = (item: BoardItem) => {
    const body =
      item.kind === 'note'
        ? { kind: 'note' as const, note_text: item.note_text ?? '' }
        : item.kind === 'colour_swatch' && item.swatch
          ? { kind: 'colour_swatch' as const, swatch: item.swatch }
          : item.kind === 'library_design' && item.idea
            ? { kind: 'library_design' as const, design_id: item.idea.portfolio_image_id }
            : item.idea
              ? { kind: 'idea' as const, portfolio_image_id: item.idea.portfolio_image_id }
              : null;
    if (!body) return;
    const action = `undo:${item.id}`;
    boardsApi
      .addItem(id, body, keys.current.keyFor(action))
      .then((r) => {
        keys.current.release(action);
        return boardsApi.updateItem(id, r.item.id, { sort_order: item.sort_order });
      })
      .then(() => after(), failAction);
  };

  const remove = (item: BoardItem) => {
    boardsApi.removeItem(id, item.id).then(
      () => {
        forgetBoard(id);
        reload();
        toast(fmt.removedFrom(board?.name ?? ''), {
          label: BOARDS.undo,
          onPress: () => readd(item),
        });
      },
      (err: unknown) =>
        isSignedOut(err)
          ? signedOut(BOARDS.signedOutBoard(board?.name ?? ''), `/boards/${id}`)
          : toast(BOARDS.removeFailed),
    );
  };

  const move = (item: BoardItem, by: -1 | 1) => {
    const at = items.findIndex((i) => i.id === item.id);
    const to = at + by;
    if (to < 0 || to >= items.length) return;
    boardsApi.updateItem(id, item.id, { sort_order: to }).then(() => after(), failAction);
  };

  const openMove = (item: BoardItem) => {
    setMoving(item);
    loadBoardList().then(
      (r) => setOthers(r.value.data.filter((b) => b.id !== id)),
      () => setOthers([]),
    );
  };

  /** The tile menu's title names the item (tatva-boards "B-02 / Tile overflow"). */
  const itemTitle = (item: BoardItem): string =>
    item.kind === 'note'
      ? BOARDS.yourNote
      : item.kind === 'colour_swatch' && item.swatch
        ? item.swatch.name
        : item.snapshot.title || BOARDS.itemActions;

  const itemActions = (item: BoardItem): MenuItem[] => {
    const close = (fn: () => unknown) => () => {
      setItemMenu(null);
      void fn();
    };
    const at = items.findIndex((i) => i.id === item.id);
    const out: MenuItem[] = [];
    // tatva-boards "B-02 / Unavailable items": a gone item's overflow offers Remove only.
    if (item.state !== 'ok') {
      return canWrite
        ? [
            {
              label: BOARDS.remove,
              icon: 'delete' as const,
              destructive: true,
              onPress: close(() => remove(item)),
            },
          ]
        : [];
    }
    if (item.idea) {
      out.push({
        label: BOARDS.openSource,
        icon: 'external-link' as const,
        onPress: close(() => openItem(item)),
      });
    }
    if (!canWrite) return out;
    // TC-15 (D-EV-04): a note on any item.
    out.push({
      label: notes.has(item.id) ? BOARDS.editItemNote : BOARDS.addItemNote,
      icon: 'sticky' as const,
      onPress: close(() => {
        setItemNote(notes.get(item.id) ?? '');
        setItemNoteError(null);
        setNoting(item);
      }),
    });
    if (item.idea && item.kind === 'idea') {
      out.push({
        label: BOARDS.setCover,
        icon: 'image' as const,
        onPress: close(() =>
          boardsApi
            .update(id, { cover_item_id: item.id })
            .then(() => after(BOARDS.coverUpdated), failAction),
        ),
      });
    }
    out.push({
      label: BOARDS.moveTo,
      icon: 'arrow-right' as const,
      onPress: close(() => openMove(item)),
    });
    if (at > 0)
      out.push({
        label: BOARDS.moveUp,
        icon: 'arrow-up' as const,
        onPress: close(() => move(item, -1)),
      });
    if (at < items.length - 1)
      out.push({
        label: BOARDS.moveDown,
        icon: 'arrow-down' as const,
        onPress: close(() => move(item, 1)),
      });
    out.push({
      label: BOARDS.remove,
      icon: 'delete' as const,
      destructive: true,
      onPress: close(() => remove(item)),
    });
    return out;
  };

  /** Opens an item's source: the photo in its project, or the library design (TC-15). */
  const openItem = (item: BoardItem) => {
    const idea = item.idea;
    if (!idea) return;
    if (item.kind === 'library_design') {
      router.push(`/studio/library/${idea.portfolio_image_id}`);
      return;
    }
    router.push({
      pathname: '/projects/[id]',
      params: { id: idea.project_id, image: idea.portfolio_image_id },
    });
  };

  const saveItemNote = () => {
    const item = noting;
    if (!item) return;
    const text = itemNote.trim();
    setBusy(true);
    setItemNoteError(null);
    boardsApi.updateItem(id, item.id, { item_note: text.length > 0 ? text : null }).then(
      () => {
        setBusy(false);
        setNoting(null);
        after(text.length > 0 ? BOARDS.itemNoteSaved : BOARDS.itemNoteCleared);
      },
      (err: unknown) => {
        setBusy(false);
        if (isSignedOut(err)) {
          setNoting(null);
          signedOut(BOARDS.signedOutBoard(board?.name ?? ''), `/boards/${id}`);
          return;
        }
        setItemNoteError(
          err instanceof ApiError && err.code === 'BLOCKED_TEXT'
            ? BOARDS.itemNoteBlocked
            : BOARDS.actionFailed,
        );
      },
    );
  };

  const submitNote = () => {
    const text = note.trim();
    if (!text) return;
    setBusy(true);
    setSheetError(null);
    boardsApi
      .addItem(id, { kind: 'note', note_text: text }, keys.current.keyFor(`note:${text}`))
      .then(
        () => {
          keys.current.release(`note:${text}`);
          setBusy(false);
          setNoteOpen(false);
          setNote('');
          after(BOARDS.noteAdded);
        },
        (err: unknown) => {
          setBusy(false);
          if (isSignedOut(err)) {
            setNoteOpen(false);
            signedOut(BOARDS.signedOutBoard(board?.name ?? ''), `/boards/${id}`);
            return;
          }
          const p = boardProblemOf(err);
          setSheetError(
            err instanceof ApiError && err.code === 'BLOCKED_TEXT'
              ? BOARDS.itemNoteBlocked
              : p.kind === 'note_limit'
                ? BOARDS.noteLimit(p.limit)
                : p.kind === 'item_limit'
                  ? BOARDS.itemLimit(p.limit)
                  : BOARDS.actionFailed,
          );
        },
      );
  };

  const hexMatch = HEX.exec(hex.trim());
  const submitColour = () => {
    if (!hexMatch) {
      setSheetError(BOARDS.colourInvalid);
      return;
    }
    const value = `#${hexMatch[1]!.toLowerCase()}`;
    const swatch: Swatch = { hex: value, name: colourName.trim() || value.toUpperCase() };
    setBusy(true);
    setSheetError(null);
    boardsApi
      .addItem(id, { kind: 'colour_swatch', swatch }, keys.current.keyFor(`colour:${value}`))
      .then(
        () => {
          keys.current.release(`colour:${value}`);
          setBusy(false);
          setColourOpen(false);
          setHex('');
          setColourName('');
          after(BOARDS.colourAdded);
        },
        (err: unknown) => {
          setBusy(false);
          const p = boardProblemOf(err);
          setSheetError(p.kind === 'item_limit' ? BOARDS.itemLimit(p.limit) : BOARDS.actionFailed);
        },
      );
  };

  if (load.kind === 'deleted') {
    return (
      <StatusScreen
        title={BOARDS.deletedTitle}
        body={BOARDS.deletedBody}
        action={
          <Button
            label={BOARDS.backToBoards}
            variant="secondary"
            onPress={() => router.replace('/boards')}
          />
        }
      />
    );
  }

  // Share is drawn but off on an empty board and offline (tatva-boards "B-02 / Empty board",
  // "B-02 / Offline"); a suspended account has no Share at all.
  const shareOff = !canWrite || items.length === 0;
  const shareReason = !canWrite
    ? BOARDS.offlineAction
    : items.length === 0
      ? BOARDS.shareEmpty
      : null;
  const barActions =
    board && !readOnly
      ? [
          {
            icon: 'share' as const,
            label: shareReason ? `${BOARDS.shareBoard}. ${shareReason}` : BOARDS.shareBoard,
            disabled: shareOff,
            onPress: () => router.push(`/boards/${id}/share`),
          },
          ...(canWrite
            ? [
                {
                  icon: 'more-vertical' as const,
                  label: BOARDS.moreActions,
                  onPress: () => setBarMenu(true),
                },
              ]
            : []),
        ]
      : undefined;

  const roomLabel = board?.room_type ? ROOM_LABEL[board.room_type] : null;
  const shared = (board?.shares.conversation_count ?? 0) > 0;
  const header = board ? (
    <View style={styles.header}>
      {sharedWith ? (
        <Banner
          tone="info"
          title={BOARDS.sharedWithBanner(sharedWith)}
          onDismiss={() => setSharedWith(null)}
        />
      ) : null}
      {board.cover ? (
        <Image
          source={{ uri: board.cover.url }}
          style={styles.cover}
          accessibilityIgnoresInvertColors
          accessible={false}
        />
      ) : (
        <View style={[styles.cover, styles.typoCover]} testID="board-typographic-cover">
          <Text variant="title3" numberOfLines={3} style={styles.typoText} accessible={false}>
            {board.name}
          </Text>
        </View>
      )}
      <Text variant="title1" accessibilityRole="header">
        {board.name}
      </Text>
      {/* TC-6a (D-TC-92): the description under the name; nothing at all when there is none. */}
      {description ? (
        <Text variant="body" tone="secondary" testID="board-description">
          {description}
        </Text>
      ) : null}
      {/* TB-6 (D-TB-41): a board the AI made says so on its own screen. */}
      {board.tag === 'made_with_ai' ? <AITag /> : null}
      {board.tag === 'made_with_ai' ? (
        // W1.01: a board with a Tatva AI picture is a visual idea, level 1.
        <OutputLevelBadge level={1} reason={AI_PICTURE_LEVEL.output_level_reason} />
      ) : null}
      {/* T2-7d: the 3D rooms made from the same design as this moodboard (nothing when none). */}
      {board.tag === 'made_with_ai' && !readOnly ? (
        <FromThisDesignLinks by={{ board_id: board.id }} self={board.id} />
      ) : null}
      <Text variant="caption" tone="tertiary">
        {[fmt.boardMeta(roomLabel, board.item_count), shared ? BOARDS.shared : BOARDS.private].join(
          ' · ',
        )}
      </Text>
      {load.kind === 'ready' && load.board.fromCache ? (
        <Text variant="caption" tone="tertiary">
          {BOARDS.lastUpdated(formatTime(load.board.loadedAt))}
        </Text>
      ) : null}
      {flags.ai && !readOnly ? (
        <BoardMoodboardRow boardId={board.id} room={board.room_type} disabled={!canWrite} />
      ) : null}
      {shareReason && !readOnly ? (
        <Text variant="caption" tone="tertiary">
          {shareReason}
        </Text>
      ) : null}
      {readOnly ? <SuspendedBoardsNotice title={BOARDS.suspendedBoard} /> : null}
      <PaletteStrip
        colours={board.palette.map((s, i) => ({
          hex: s.hex,
          name: s.name,
          weight: board.palette.length - i,
        }))}
        onInfo={() => setPaletteInfo(true)}
      />
      {items.length > 0 ? (
        <FilterChips
          variant="board_type"
          hideZero
          chips={[
            { id: 'all', label: COPY['B02.filter.all'], count: items.length },
            { id: 'ideas', label: COPY['B02.filter.ideas'], count: counts.ideas },
            { id: 'notes', label: COPY['B02.filter.notes'], count: counts.notes },
            { id: 'swatches', label: COPY['B02.filter.swatches'], count: counts.swatches },
          ]}
          selected={[active]}
          onToggle={(f) => setFilter(f as Filter)}
        />
      ) : null}
    </View>
  ) : null;

  const masonry: MasonryItem[] = shownItems.map((item) => ({
    id: item.id,
    aspect: aspectOf(item),
    render: ({ width }) => (
      <BoardItemTile
        item={item}
        width={width}
        onOpen={item.idea ? () => openItem(item) : undefined}
        note={notes.get(item.id) ?? null}
        madeWithAi={board?.tag === 'made_with_ai'}
        onMenu={() => setItemMenu({ title: itemTitle(item), items: itemActions(item) })}
      />
    ),
  }));

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
      <AppBar variant="back" title={board?.name} actions={barActions} />
      {load.kind === 'loading' ? (
        <ScrollView contentContainerStyle={styles.scroll} testID="board-loading">
          <View style={[styles.pad, styles.header]}>
            {preview ? (
              <>
                {preview.cover ? (
                  <Image
                    source={{ uri: preview.cover.url }}
                    style={styles.cover}
                    accessibilityIgnoresInvertColors
                    accessible={false}
                  />
                ) : (
                  <View style={[styles.cover, styles.typoCover]}>
                    <Text variant="title3" numberOfLines={3} style={styles.typoText}>
                      {preview.name}
                    </Text>
                  </View>
                )}
                <Text variant="title1" accessibilityRole="header">
                  {preview.name}
                </Text>
                <Text variant="caption" tone="tertiary">
                  {[
                    fmt.boardMeta(
                      preview.room_type ? ROOM_LABEL[preview.room_type] : null,
                      preview.item_count,
                    ),
                    preview.tag === 'shared' ? BOARDS.shared : BOARDS.private,
                  ].join(' · ')}
                </Text>
              </>
            ) : (
              <>
                <Skeleton preset="image" />
                <Skeleton lines={2} />
              </>
            )}
            <PaletteStrip colours={[]} loading />
            <View style={styles.chipRow} testID="board-chip-skeletons">
              {CHIP_SKELETONS.map((w) => (
                <View key={w} style={[styles.chipBone, { width: w }]} />
              ))}
            </View>
          </View>
          <MasonryGrid
            items={[]}
            status="loading"
            placeholderCount={6}
            listLabel={preview?.name ?? ''}
            nested
          />
        </ScrollView>
      ) : load.kind === 'failed' ? (
        <View style={styles.pad}>
          <ErrorState
            title={BOARDS.openFailedTitle}
            message={BOARDS.openFailedBody}
            onRetry={reload}
          />
        </View>
      ) : items.length === 0 && boardProducts.items.length === 0 ? (
        <View style={styles.pad}>
          {header}
          <Text variant="title2">{COPY['B02.empty.title']}</Text>
          <Text variant="body" tone="secondary">
            {BOARDS.emptyBody}
          </Text>
          <Button
            label={COPY['B02.empty.browse']}
            onPress={() => router.push(flags.canvas ? '/canvas' : '/')}
          />
          {canWrite ? (
            <Button
              label={COPY['B02.empty.note']}
              variant="secondary"
              onPress={() => setNoteOpen(true)}
            />
          ) : null}
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.scroll}>
          <View style={styles.pad}>{header}</View>
          {masonry.length > 0 ? (
            <MasonryGrid
              items={masonry}
              status="loaded"
              listLabel={board?.name ?? ''}
              captionReserve={CAPTION}
              nested
            />
          ) : null}
          <View style={styles.pad}>
            <BoardProductsSection
              items={boardProducts.items}
              canWrite={canWrite}
              onRemove={boardProducts.remove}
            />
          </View>
          {board ? (
            <View style={styles.furtherWrap}>
              <View style={styles.further}>
                {coach && !hasCanvas ? (
                  <View style={styles.coach} testID="coach-line">
                    <Text variant="small" tone="secondary" style={styles.flex}>
                      {BOARDS.coachLine}
                    </Text>
                    <IconButton icon="close" label={BOARDS.dismissTip} onPress={dismissCoach} />
                  </View>
                ) : null}
                <Text variant="label" accessibilityRole="header">
                  {BOARDS.takeFurther}
                </Text>
                {!professional ? (
                  <ListRow
                    icon="people"
                    title={BOARDS.findPros}
                    disabled={offline}
                    disabledReason={BOARDS.offlineAction}
                    onPress={() => router.push('/discover/results')}
                  />
                ) : null}
                {hasCanvas && canvasSummary.view ? (
                  <View style={styles.thumb} testID="canvas-thumbnail">
                    <BoardCanvas
                      doc={{
                        orientation: canvasSummary.view.canvas.orientation,
                        background: canvasSummary.view.canvas.background,
                        placements: canvasSummary.view.canvas.placements,
                      }}
                      items={new Map(canvasSummary.view.items.map((i) => [i.id, i]))}
                      scale={
                        THUMB_W /
                        (canvasSummary.view.canvas.orientation === 'landscape' ? 842 : 595)
                      }
                      mode="thumb"
                    />
                  </View>
                ) : null}
                <ListRow
                  icon="dashboard"
                  title={hasCanvas ? BOARDS.openCanvas : BOARDS.arrangeOnCanvas}
                  onPress={openCanvas}
                />
              </View>
            </View>
          ) : null}
        </ScrollView>
      )}
      {board && items.length > 0 && load.kind !== 'loading' ? (
        <View style={styles.sticky} testID="canvas-sticky">
          <Button
            label={hasCanvas ? BOARDS.openCanvas : BOARDS.arrangeOnCanvas}
            onPress={openCanvas}
          />
        </View>
      ) : null}

      {toProject.sheet}
      <OverflowMenu
        visible={barMenu}
        title={board?.name ?? ''}
        onClose={() => setBarMenu(false)}
        items={[
          {
            label: BOARDS.editBoard,
            icon: 'edit' as const,
            onPress: () => {
              setBarMenu(false);
              router.push(`/boards/${id}/edit`);
            },
          },
          ...(spine
            ? [
                {
                  label: SPINE_COPY.boardToProject,
                  icon: 'project' as const,
                  onPress: () => {
                    setBarMenu(false);
                    toProject.open();
                  },
                },
              ]
            : []),
          {
            label: BOARDS.present,
            icon: 'present' as const,
            disabled: !hasCanvas,
            disabledReason: BOARDS.presentReason,
            onPress: () => {
              setBarMenu(false);
              router.push(`/boards/${id}/present`);
            },
          },
          {
            label: BOARDS.addNote,
            icon: 'sticky' as const,
            disabled: full,
            disabledReason: BOARDS.boardFull,
            onPress: () => {
              setBarMenu(false);
              setSheetError(null);
              setNoteOpen(true);
            },
          },
          {
            label: BOARDS.addColour,
            icon: 'palette' as const,
            disabled: full,
            disabledReason: BOARDS.boardFull,
            onPress: () => {
              setBarMenu(false);
              setSheetError(null);
              setColourOpen(true);
            },
          },
          {
            label: BOARDS.deleteBoard,
            icon: 'delete' as const,
            destructive: true,
            onPress: () => {
              setBarMenu(false);
              setDeleting(true);
            },
          },
        ]}
      />
      <OverflowMenu
        visible={itemMenu !== null}
        title={itemMenu?.title ?? BOARDS.itemActions}
        onClose={() => setItemMenu(null)}
        items={itemMenu?.items ?? []}
      />
      <BottomSheet
        visible={moving !== null}
        onClose={() => setMoving(null)}
        title={BOARDS.chooseBoard}
      >
        <View style={styles.sheet}>
          {others.map((b) => (
            <BoardCard
              key={b.id}
              variant="row"
              name={b.name}
              itemCount={b.item_count}
              roomLabel={b.room_type ? ROOM_LABEL[b.room_type] : null}
              thumbs={b.thumbs.map((t) => t.url)}
              onPress={() => {
                const item = moving;
                setMoving(null);
                if (!item) return;
                boardsApi.updateItem(id, item.id, { move_to_board_id: b.id }).then(() => {
                  forgetBoard(b.id);
                  forgetBoard(id);
                  reload();
                  // tatva-boards "B-02 / Moved": the item keeps its id, so Undo moves it back.
                  toast(BOARDS.moved(b.name), {
                    label: BOARDS.undo,
                    onPress: () => {
                      boardsApi
                        .updateItem(b.id, item.id, {
                          move_to_board_id: id,
                          sort_order: item.sort_order,
                        })
                        .then(() => {
                          forgetBoard(b.id);
                          after();
                        }, failAction);
                    },
                  });
                }, failAction);
              }}
            />
          ))}
        </View>
      </BottomSheet>
      <BottomSheet
        visible={noteOpen}
        onClose={() => setNoteOpen(false)}
        title={BOARDS.noteTitle}
        dismissible={!busy}
        footer={
          <Button
            label={BOARDS.save}
            loadingLabel={BOARDS.saving}
            loading={busy}
            disabled={!note.trim() || offline}
            reason={offline ? BOARDS.offlineAction : undefined}
            onPress={submitNote}
          />
        }
      >
        <View style={styles.sheet}>
          {sheetError ? <Banner tone="danger" title={sheetError} /> : null}
          <TextField
            label={COPY['B02.note.label']}
            placeholder={COPY['B02.note.placeholder']}
            helper={BOARDS.noteHelper}
            value={note}
            onChangeText={setNote}
            multiline
            autoFocus
            maxLength={noteMax}
            showCounter={note.length >= noteMax - NOTE_COUNTER_LEAD}
            counterStyle="spaced"
          />
        </View>
      </BottomSheet>
      <BottomSheet
        visible={noting !== null}
        onClose={() => setNoting(null)}
        title={BOARDS.itemNoteTitle}
        dismissible={!busy}
        footer={
          <Button
            label={BOARDS.save}
            loadingLabel={BOARDS.saving}
            loading={busy}
            disabled={offline}
            reason={offline ? BOARDS.offlineAction : undefined}
            onPress={saveItemNote}
          />
        }
      >
        <View style={styles.sheet}>
          {itemNoteError ? <Banner tone="danger" title={itemNoteError} /> : null}
          <TextField
            label={BOARDS.itemNoteLabel}
            helper={BOARDS.itemNoteHelper}
            value={itemNote}
            onChangeText={setItemNote}
            multiline
            autoFocus
            maxLength={ITEM_NOTE_MAX}
            showCounter={itemNote.length >= ITEM_NOTE_MAX - NOTE_COUNTER_LEAD}
            counterStyle="spaced"
          />
        </View>
      </BottomSheet>
      <BottomSheet
        visible={colourOpen}
        onClose={() => setColourOpen(false)}
        title={BOARDS.colourTitle}
        dismissible={!busy}
        footer={
          <Button
            label={BOARDS.save}
            loadingLabel={BOARDS.saving}
            loading={busy}
            disabled={offline}
            reason={offline ? BOARDS.offlineAction : undefined}
            onPress={submitColour}
          />
        }
      >
        <View style={styles.sheet}>
          {sheetError ? <Banner tone="danger" title={sheetError} /> : null}
          <TextField
            label={BOARDS.colourField}
            helper={BOARDS.colourHelper}
            value={hex}
            onChangeText={setHex}
            autoCapitalize="characters"
            maxLength={7}
          />
          {hexMatch ? (
            <View style={[styles.preview, { backgroundColor: `#${hexMatch[1]}` }]} />
          ) : null}
          <TextField
            label="Colour name"
            optional
            value={colourName}
            onChangeText={setColourName}
            maxLength={40}
          />
        </View>
      </BottomSheet>
      <BottomSheet
        visible={paletteInfo}
        onClose={() => setPaletteInfo(false)}
        title={BOARDS.paletteTitle}
      >
        <View style={styles.sheet}>
          {board ? (
            <PaletteStrip
              colours={board.palette.map((s, i) => ({
                hex: s.hex,
                name: s.name,
                weight: board.palette.length - i,
              }))}
            />
          ) : null}
          <Text variant="body">{COPY['B02.palette.infoBody']}</Text>
        </View>
      </BottomSheet>
      <DeleteBoardDialog
        board={deleting && board ? { ...board, shared, canvas: hasCanvas } : null}
        goToList
        onCancel={() => setDeleting(false)}
        onDeleted={() => setDeleting(false)}
      />
    </SafeAreaView>
  );
}

const COACH_KEY = 'tatva.a4.coach_dismissed';
const THUMB_W = 280;

const styles = StyleSheet.create({
  flex: { flex: 1 },
  coach: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[8],
    paddingLeft: space[12],
    borderLeftWidth: 2,
    borderLeftColor: color.actionPrimary,
  },
  thumb: { alignItems: 'center', paddingVertical: space[8] },
  sticky: {
    paddingHorizontal: size.gutter,
    paddingVertical: space[8],
    backgroundColor: color.surfaceRaised,
    borderTopWidth: size.hairline,
    borderTopColor: color.borderSubtle,
  },
  safe: { flex: 1, backgroundColor: color.bgPage },
  pad: { paddingHorizontal: size.gutter, gap: space[16], paddingBottom: space[16] },
  header: { gap: space[12] },
  scroll: { paddingBottom: space[32] },
  cover: {
    width: '100%',
    aspectRatio: 16 / 9,
    borderRadius: radius.img,
    backgroundColor: color.bgSunken,
  },
  // No photo yet: the board name in Spectral on the subtle ground (sheet x-cover--typo).
  typoCover: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: space[16],
    backgroundColor: color.bgSubtle,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
  },
  typoText: { textAlign: 'center', color: color.textPrimary },
  chipRow: { flexDirection: 'row', gap: space[8] },
  chipBone: { height: size.target, borderRadius: radius.ctl, backgroundColor: color.bgSunken },
  furtherWrap: { paddingHorizontal: size.gutter, paddingTop: space[16] },
  // "Take this board further" on the subtle ground (sheet x-further).
  further: {
    gap: space[4],
    padding: space[20],
    borderRadius: radius.card,
    backgroundColor: color.bgSubtle,
  },
  sheet: { gap: space[12] },
  preview: {
    height: space[32],
    borderRadius: radius.tile,
    borderWidth: size.hairline,
    borderColor: color.borderDefault,
  },
});
