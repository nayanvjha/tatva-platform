import type { BoardCard as BoardCardData, BoardDetail, BoardItem, Swatch } from '@tatva/contracts';
import { IdempotencyKeys, ROOM_LABEL } from '@tatva/core';
import { router, useFocusEffect } from 'expo-router';
import {
  ArrowDown,
  ArrowUp,
  EllipsisVertical,
  ExternalLink,
  Image as ImageIcon,
  MoveRight,
  Palette,
  Pencil,
  Share2,
  StickyNote,
  Trash2,
  UsersRound,
} from 'lucide-react-native';
import { useCallback, useMemo, useRef, useState } from 'react';
import { Image, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '@/lib/auth';
import {
  boardProblemOf,
  boardsApi,
  forgetBoard,
  loadBoard,
  loadBoardList,
  useAppFlags,
  type Cached,
} from '@/lib/boards';
import { formatTime } from '@/lib/dates';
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
import { Banner, ErrorState, RestrictedNotice, Skeleton, useOffline } from '../States';
import { StatusScreen } from '../StatusScreen';
import { Text } from '../Text';
import { TextField } from '../TextField';
import { aspectOf, BoardItemTile } from './BoardItemTile';
import { BOARDS } from './copy';
import { DeleteBoardDialog } from './DeleteBoardDialog';
import { useReadOnlyBoards } from './MyBoards';
import { track, useScreenViewed } from '@/lib/analytics';

type Filter = 'all' | 'ideas' | 'notes' | 'swatches';
const KIND_OF: Record<Exclude<Filter, 'all'>, BoardItem['kind']> = {
  ideas: 'idea',
  notes: 'note',
  swatches: 'colour_swatch',
};
const NOTE_MAX = 500;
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
 */
export function BoardDetailScreen({ id }: { id: string }) {
  useScreenViewed('B-02');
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
  const [barMenu, setBarMenu] = useState(false);
  const [itemMenu, setItemMenu] = useState<MenuItem[] | null>(null);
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
  const seq = useRef(0);

  const reload = useCallback(() => {
    const mine = ++seq.current;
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
  }, [id]);
  useFocusEffect(reload);

  const board = load.kind === 'ready' ? load.board.value : null;
  const items = useMemo(() => board?.items ?? [], [board]);
  const counts = useMemo(
    () => ({
      ideas: items.filter((i) => i.kind === 'idea').length,
      notes: items.filter((i) => i.kind === 'note').length,
      swatches: items.filter((i) => i.kind === 'colour_swatch').length,
    }),
    [items],
  );
  const active: Filter = filter !== 'all' && counts[filter] === 0 ? 'all' : filter;
  const shownItems = active === 'all' ? items : items.filter((i) => i.kind === KIND_OF[active]);
  const canWrite = !readOnly && !offline && !(load.kind === 'ready' && load.board.fromCache);

  const failAction = (err: unknown) => {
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
      () => toast(BOARDS.removeFailed),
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

  const itemActions = (item: BoardItem): MenuItem[] => {
    const close = (fn: () => unknown) => () => {
      setItemMenu(null);
      void fn();
    };
    const at = items.findIndex((i) => i.id === item.id);
    const out: MenuItem[] = [];
    if (item.idea) {
      const idea = item.idea;
      out.push({
        label: BOARDS.openSource,
        icon: ExternalLink,
        onPress: close(() =>
          router.push({
            pathname: '/projects/[id]',
            params: { id: idea.project_id, image: idea.portfolio_image_id },
          }),
        ),
      });
    }
    if (!canWrite) return out;
    if (item.idea) {
      out.push({
        label: BOARDS.setCover,
        icon: ImageIcon,
        onPress: close(() =>
          boardsApi
            .update(id, { cover_item_id: item.id })
            .then(() => after(BOARDS.coverUpdated), failAction),
        ),
      });
    }
    out.push({ label: BOARDS.moveTo, icon: MoveRight, onPress: close(() => openMove(item)) });
    if (at > 0)
      out.push({ label: BOARDS.moveUp, icon: ArrowUp, onPress: close(() => move(item, -1)) });
    if (at < items.length - 1)
      out.push({ label: BOARDS.moveDown, icon: ArrowDown, onPress: close(() => move(item, 1)) });
    out.push({
      label: BOARDS.remove,
      icon: Trash2,
      destructive: true,
      onPress: close(() => remove(item)),
    });
    return out;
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
          const p = boardProblemOf(err);
          setSheetError(
            p.kind === 'note_limit'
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
        action={<Button label={BOARDS.backToBoards} onPress={() => router.replace('/boards')} />}
      />
    );
  }

  const barActions =
    board && canWrite
      ? [
          {
            icon: Share2,
            label: BOARDS.shareBoard,
            onPress: () => router.push(`/boards/${id}/share`),
          },
          { icon: EllipsisVertical, label: BOARDS.moreActions, onPress: () => setBarMenu(true) },
        ]
      : undefined;

  const roomLabel = board?.room_type ? ROOM_LABEL[board.room_type] : null;
  const shared = (board?.shares.conversation_count ?? 0) > 0;
  const header = board ? (
    <View style={styles.header}>
      {readOnly ? <RestrictedNotice kind="suspended" detail={BOARDS.suspended} /> : null}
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
        onOpen={
          item.idea
            ? () =>
                router.push({
                  pathname: '/projects/[id]',
                  params: { id: item.idea!.project_id, image: item.idea!.portfolio_image_id },
                })
            : undefined
        }
        onMenu={() => setItemMenu(itemActions(item))}
      />
    ),
  }));

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
      <AppBar variant="back" title={board?.name} actions={barActions} />
      {load.kind === 'loading' ? (
        <View style={styles.pad} testID="board-loading">
          <Skeleton preset="image" />
          <Skeleton lines={3} />
        </View>
      ) : load.kind === 'failed' ? (
        <View style={styles.pad}>
          <ErrorState
            title={BOARDS.openFailedTitle}
            message={BOARDS.openFailedBody}
            onRetry={reload}
          />
        </View>
      ) : items.length === 0 ? (
        <View style={styles.pad}>
          {header}
          <Text variant="title2">{COPY['B02.empty.title']}</Text>
          <Text variant="body" tone="secondary">
            {COPY['B02.empty.body']}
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
          <MasonryGrid
            items={masonry}
            status="loaded"
            listLabel={board?.name ?? ''}
            captionReserve={CAPTION}
            nested
          />
          {board && !professional ? (
            <View style={styles.furtherWrap}>
              <View style={styles.further}>
                <Text variant="label" accessibilityRole="header">
                  {BOARDS.takeFurther}
                </Text>
                <ListRow
                  icon={UsersRound}
                  title={BOARDS.findPros}
                  disabled={offline}
                  disabledReason={BOARDS.offlineAction}
                  onPress={() => router.push('/discover/results')}
                />
              </View>
            </View>
          ) : null}
        </ScrollView>
      )}

      <OverflowMenu
        visible={barMenu}
        title={board?.name ?? ''}
        onClose={() => setBarMenu(false)}
        items={[
          {
            label: BOARDS.editBoard,
            icon: Pencil,
            onPress: () => {
              setBarMenu(false);
              router.push(`/boards/${id}/edit`);
            },
          },
          {
            label: BOARDS.addNote,
            icon: StickyNote,
            onPress: () => {
              setBarMenu(false);
              setSheetError(null);
              setNoteOpen(true);
            },
          },
          {
            label: BOARDS.addColour,
            icon: Palette,
            onPress: () => {
              setBarMenu(false);
              setSheetError(null);
              setColourOpen(true);
            },
          },
          {
            label: BOARDS.deleteBoard,
            icon: Trash2,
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
        title={BOARDS.itemActions}
        onClose={() => setItemMenu(null)}
        items={itemMenu ?? []}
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
                  after(`Moved to ${b.name}`);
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
            value={note}
            onChangeText={setNote}
            multiline
            maxLength={NOTE_MAX}
            showCounter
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
        title={COPY['B02.palette.info']}
      >
        <Text variant="body">{COPY['B02.palette.infoBody']}</Text>
      </BottomSheet>
      <DeleteBoardDialog
        board={deleting && board ? board : null}
        goToList
        onCancel={() => setDeleting(false)}
        onDeleted={() => setDeleting(false)}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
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
