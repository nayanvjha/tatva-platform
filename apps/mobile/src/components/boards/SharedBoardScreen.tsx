import { AITag } from '../ai/AITag';
import { OutputLevelBadge } from '../ai/OutputLevelBadge';
import {
  AI_PICTURE_LEVEL,
  BoardList,
  SharedBoardDetail,
  type BoardDetail,
  type BoardExtras,
  type BoardItem,
} from '@tatva/contracts';
import { ROOM_LABEL, shortPersonName } from '@tatva/core';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Image, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '@/lib/auth';
import {
  BOARD_LIST_CACHE,
  boardProblemOf,
  boardsApi,
  loadBoard,
  mergeLibraryItems,
} from '@/lib/boards';
import { formatDay, formatTime } from '@/lib/dates';
import { dropCache, readCache, writeCache } from '@/lib/offline-cache';
import { color, radius, size, space } from '@/theme';
import { AppBar } from '../AppBar';
import { Button } from '../Button';
import { COPY, fmt } from '../canvas/copy';
import { FilterChips } from '../canvas/FilterChips';
import { MasonryGrid, type MasonryItem } from '../canvas/MasonryGrid';
import { NoteCard } from '../canvas/NoteCard';
import { PaletteStrip } from '../canvas/PaletteStrip';
import { EmptyState } from '../EmptyState';
import { requestComposerFocus } from '../messaging/Composer';
import { OverflowMenu } from '../safety/OverflowMenu';
import { useBlockReport } from '../safety/useBlockReport';
import { Banner, ErrorState, Skeleton, useOffline } from '../States';
import { StatusScreen } from '../StatusScreen';
import { Text } from '../Text';
import { aspectOf, BoardItemTile } from './BoardItemTile';
import { SuspendedBoardsNotice } from './BoardNotices';
import { BOARDS } from './copy';
import { useReadOnlyBoards } from './MyBoards';
import { ListRow } from '../Display';
import { useSharedCanvasSummary } from '@/lib/editor/canvas-summary';
import { boardDetailsApi, useBoardDescription } from '@/lib/member-controls';

const cacheKey = (conversationId: string, boardId: string) =>
  `boards:shared:${conversationId}:${boardId}`;
/** "Notes from Priya" shows three, then "Show all {n} notes" (tatva-boards "B-06 / Long notes"). */
const NOTES_SHOWN = 3;

type Filter = 'all' | 'ideas' | 'swatches';
const KIND_OF: Record<Exclude<Filter, 'all'>, BoardItem['kind']> = {
  ideas: 'idea',
  swatches: 'colour_swatch',
};

type Load =
  | { kind: 'loading' }
  | { kind: 'ready'; board: SharedBoardDetail; loadedAt: string; fromCache: boolean }
  | { kind: 'gone' }
  | { kind: 'failed' }
  | { kind: 'not_offline' };

/** The owner's own board drawn as a recipient sees it, for the preview (no new read path). */
function asShared(board: BoardDetail, ownerName: string | null): SharedBoardDetail {
  const { shares: _shares, ...card } = board;
  return { ...card, read_only: true, owner_name: ownerName, conversation_id: '' };
}

/**
 * B-06 Shared board view (prompt 61.5, tatva-boards B-06 frames): read-only, the owner as "Priya
 * M." (or the professional's display name), the meta line with the count of what the viewer can
 * see, the palette, "Notes from {first}" (three, then "Show all {n} notes"), chips over the items
 * still available and the masonry (anything gone is left out for recipients, and the counts
 * follow). No longer shared, a blocked or suspended owner and a deleted board all read the same
 * "This board is no longer shared", with no owner or board name. "Message {owner}" returns to the
 * conversation with the composer focused; a suspended viewer reads with no Message and the
 * notice. The overflow holds "Report board" for a recipient (A3-D2, closes D-MB3-11), never for
 * the owner. `preview` is the owner's "Preview what they'll see" from B-05: the same layout from
 * `GET /boards/{id}`, with gone items marked "Not shown to others" and no Message or Report.
 */
export function SharedBoardScreen({
  boardId,
  conversationId = '',
  preview = false,
}: {
  boardId: string;
  conversationId?: string;
  preview?: boolean;
}) {
  const { state } = useAuth();
  const me = state.kind === 'signed_in' ? state.me : null;
  const offline = useOffline();
  const suspended = useReadOnlyBoards();
  const report = useBlockReport('B-06');
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [filter, setFilter] = useState<Filter>('all');
  const [allNotes, setAllNotes] = useState(false);
  const [menu, setMenu] = useState(false);
  const [mine, setMine] = useState(false);
  // TC-15 (D-EV-02, D-EV-04): library designs and item notes; a failed read leaves both out.
  const [extras, setExtras] = useState<BoardExtras | null>(null);
  const seq = useRef(0);

  // A4 (tatva-boards "B-06 / From conversation", D-A4-15): "View arrangement" when the board has one.
  const arrangement = useSharedCanvasSummary(conversationId, boardId, !preview);
  // TC-6a (D-TC-92): the owner's preview reads its own description; a recipient the B-06 one.
  const description = useBoardDescription(`${conversationId}:${boardId}:${preview}`, () =>
    preview
      ? boardDetailsApi.own(boardId, 'B-02')
      : boardDetailsApi.shared(conversationId, boardId),
  );

  // A board in the viewer's own list is theirs: no Report board and no Message.
  useEffect(() => {
    let live = true;
    void readCache(BOARD_LIST_CACHE, BoardList).then((copy) => {
      if (live && copy?.value.data.some((b) => b.id === boardId)) setMine(true);
    });
    return () => {
      live = false;
    };
  }, [boardId]);

  // The preview names the owner as a recipient would see a homeowner (D-A3-25).
  const ownerLabel = me ? shortPersonName(me.name) : null;
  const reload = useCallback(() => {
    const now = ++seq.current;
    (preview ? boardsApi.extras(boardId) : boardsApi.sharedExtras(conversationId, boardId)).then(
      (x) => {
        if (now === seq.current) setExtras(x);
      },
      () => {
        if (now === seq.current) setExtras(null);
      },
    );
    if (preview) {
      loadBoard(boardId).then(
        (r) => {
          if (now !== seq.current) return;
          setLoad({
            kind: 'ready',
            board: asShared(r.value, ownerLabel),
            loadedAt: r.loadedAt,
            fromCache: r.fromCache,
          });
        },
        () => {
          if (now === seq.current) setLoad({ kind: 'failed' });
        },
      );
      return;
    }
    const key = cacheKey(conversationId, boardId);
    boardsApi.shared(conversationId, boardId).then(
      (board) => {
        if (now !== seq.current) return;
        writeCache(key, board);
        setLoad({ kind: 'ready', board, loadedAt: new Date().toISOString(), fromCache: false });
      },
      async (err: unknown) => {
        const p = boardProblemOf(err);
        if (p.kind === 'not_found') {
          dropCache(key);
          if (now === seq.current) setLoad({ kind: 'gone' });
          return;
        }
        if (p.kind === 'offline') {
          const copy = await readCache(key, SharedBoardDetail);
          if (now !== seq.current) return;
          setLoad(
            copy
              ? { kind: 'ready', board: copy.value, loadedAt: copy.savedAt, fromCache: true }
              : { kind: 'not_offline' },
          );
          return;
        }
        if (now === seq.current) setLoad({ kind: 'failed' });
      },
    );
  }, [boardId, conversationId, preview, ownerLabel]);
  useEffect(reload, [reload]);

  if (load.kind === 'gone') {
    return (
      <StatusScreen
        title={BOARDS.noLongerTitle}
        body={BOARDS.noLongerBody}
        action={
          <View style={styles.actions}>
            <Button label={BOARDS.discoverPros} onPress={() => router.replace('/')} />
            <Button
              label={BOARDS.goHome}
              variant="tertiary"
              onPress={() => router.replace('/home')}
            />
          </View>
        }
      />
    );
  }

  const board = load.kind === 'ready' ? load.board : null;
  const ownerName = board?.owner_name ?? '';
  const ownerFirst = ownerName.split(' ')[0] ?? '';
  const all = mergeLibraryItems(board?.items ?? [], extras);
  const itemNotes = new Map((extras?.notes ?? []).map((n) => [n.item_id, n.note]));
  const visible = all.filter((i) => i.state === 'ok');
  const notes = visible.filter((i) => i.kind === 'note');
  // The preview keeps gone items, marked "Not shown to others"; recipients never see them.
  const tiles = all.filter((i) => i.kind !== 'note' && (preview || i.state === 'ok'));
  const counts = {
    ideas: tiles.filter(
      (i) => (i.kind === 'idea' || i.kind === 'library_design') && i.state === 'ok',
    ).length,
    swatches: tiles.filter((i) => i.kind === 'colour_swatch').length,
  };
  const okTiles = tiles.filter((i) => i.state === 'ok').length;
  const active: Filter = filter !== 'all' && counts[filter] === 0 ? 'all' : filter;
  const shownTiles =
    active === 'all'
      ? tiles
      : tiles.filter(
          (i) => i.kind === KIND_OF[active] || (active === 'ideas' && i.kind === 'library_design'),
        );
  const recipient = !preview && !mine;

  const canMessage = recipient && !suspended && !!ownerName;
  const canReport = recipient && !suspended && !!board;
  const backToThread = () => {
    requestComposerFocus(conversationId);
    if (router.canGoBack()) router.back();
    else router.replace(`/messages/${conversationId}`);
  };
  const openReport = () => {
    if (!board) return;
    report.open({
      target: {
        kind: 'board',
        first: ownerFirst,
        title: board.name,
        thumbUri: board.cover?.url ?? null,
      },
      report: { target_type: 'board', target_id: board.id },
      thanks: BOARDS.reportedBoard,
    });
  };

  const header = board ? (
    <View style={styles.header}>
      {preview ? (
        <Banner tone="info" title={BOARDS.previewBanner} />
      ) : suspended ? (
        <SuspendedBoardsNotice title={BOARDS.viewerSuspended} />
      ) : null}
      {board.cover ? (
        <Image
          source={{ uri: board.cover.url }}
          style={styles.cover}
          accessibilityIgnoresInvertColors
          accessible={false}
        />
      ) : null}
      <Text variant="eyebrow" tone="tertiary">
        {BOARDS.sharedBoard}
      </Text>
      <Text variant="title1" accessibilityRole="header">
        {board.name}
      </Text>
      {/* TC-6a (D-TC-92): the owner's description; nothing when there is none. */}
      {description ? (
        <Text variant="body" tone="secondary" testID="board-description">
          {description}
        </Text>
      ) : null}
      {/* TB-6 (D-TB-41): the person it was shared with sees that the AI made it. */}
      {board.tag === 'made_with_ai' ? <AITag /> : null}
      {board.tag === 'made_with_ai' ? (
        // W1.01: a board with a Tatva AI picture is a visual idea, level 1.
        <OutputLevelBadge level={1} reason={AI_PICTURE_LEVEL.output_level_reason} />
      ) : null}
      {ownerName ? (
        <Text variant="small" tone="secondary">
          {BOARDS.sharedBy(ownerName)}
        </Text>
      ) : null}
      {arrangement.onPage ? (
        <ListRow
          icon="present"
          title={BOARDS.viewArrangement}
          onPress={() =>
            router.push({
              pathname: '/boards/shared/[id]/present',
              params: { id: boardId, conversationId },
            })
          }
        />
      ) : null}
      <Text variant="caption" tone="tertiary">
        {[
          fmt.itemCount(visible.length),
          board.room_type ? ROOM_LABEL[board.room_type] : null,
          load.kind === 'ready' && load.fromCache
            ? BOARDS.lastUpdated(formatTime(load.loadedAt))
            : `Updated ${formatDay(board.last_edited_at)}`,
        ]
          .filter(Boolean)
          .join(' · ')}
      </Text>
      <PaletteStrip
        colours={board.palette.map((s, i) => ({
          hex: s.hex,
          name: s.name,
          weight: board.palette.length - i,
        }))}
      />
      {notes.length > 0 ? (
        <View style={styles.notes}>
          <Text variant="label">{BOARDS.notesFrom(ownerFirst)}</Text>
          {(allNotes ? notes : notes.slice(0, NOTES_SHOWN)).map((n) => (
            <NoteCard key={n.id} text={n.note_text ?? ''} />
          ))}
          {!allNotes && notes.length > NOTES_SHOWN ? (
            <Button
              label={BOARDS.showAllNotes(notes.length)}
              variant="tertiary"
              size="sm"
              fullWidth={false}
              onPress={() => setAllNotes(true)}
            />
          ) : null}
        </View>
      ) : null}
      {okTiles > 0 ? (
        <FilterChips
          variant="board_type"
          hideZero
          chips={[
            { id: 'all', label: COPY['B02.filter.all'], count: okTiles },
            { id: 'ideas', label: COPY['B02.filter.ideas'], count: counts.ideas },
            { id: 'swatches', label: COPY['B02.filter.swatches'], count: counts.swatches },
          ]}
          selected={[active]}
          onToggle={(f) => setFilter(f as Filter)}
        />
      ) : null}
    </View>
  ) : null;

  const masonry: MasonryItem[] = shownTiles.map((item) => ({
    id: item.id,
    aspect: aspectOf(item),
    render: ({ width }) => (
      <BoardItemTile
        item={item}
        width={width}
        noteCaption={ownerName ? BOARDS.ownerNote(ownerName) : COPY['B02.note.label']}
        goneCaption={BOARDS.notShown}
        note={itemNotes.get(item.id) ?? null}
        onOpen={
          item.idea
            ? () =>
                item.kind === 'library_design'
                  ? router.push(`/studio/library/${item.idea!.portfolio_image_id}`)
                  : router.push({
                      pathname: '/projects/[id]',
                      params: { id: item.idea!.project_id, image: item.idea!.portfolio_image_id },
                    })
            : undefined
        }
      />
    ),
  }));

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
      {preview ? (
        <AppBar variant="modal" title={BOARDS.preview} onClose={() => router.back()} />
      ) : (
        <AppBar
          variant="back"
          title={board?.name}
          actions={
            canReport
              ? [{ icon: 'more-vertical', label: BOARDS.moreReport, onPress: () => setMenu(true) }]
              : undefined
          }
        />
      )}
      {load.kind === 'loading' ? (
        <ScrollView contentContainerStyle={styles.scroll} testID="shared-loading">
          <View style={styles.pad}>
            <Skeleton preset="image" />
            <Skeleton lines={3} />
          </View>
          <MasonryGrid items={[]} status="loading" placeholderCount={6} listLabel="" nested />
        </ScrollView>
      ) : load.kind === 'failed' ? (
        <View style={styles.pad}>
          <ErrorState
            title={BOARDS.openFailedTitle}
            message={BOARDS.openFailedBody}
            onRetry={reload}
          />
        </View>
      ) : load.kind === 'not_offline' ? (
        <View style={styles.pad}>
          <EmptyState
            icon="offline"
            title={BOARDS.notOffline}
            body={BOARDS.offlineAgain}
            action={
              offline ? undefined : (
                <Button label={BOARDS.tryAgain} variant="secondary" onPress={reload} />
              )
            }
          />
        </View>
      ) : tiles.length === 0 && notes.length === 0 ? (
        <View style={styles.pad}>
          {header}
          <Text variant="body">{BOARDS.nothingHere}</Text>
        </View>
      ) : (
        <MasonryGrid
          items={masonry}
          status="loaded"
          listLabel={board?.name ?? ''}
          header={<View style={styles.pad}>{header}</View>}
        />
      )}
      {board && canMessage ? (
        <View style={styles.bar}>
          <Button label={BOARDS.messageOwner(ownerName)} onPress={backToThread} />
        </View>
      ) : null}
      <OverflowMenu
        visible={menu}
        title={board?.name ?? ''}
        onClose={() => setMenu(false)}
        items={[{ label: BOARDS.reportBoard, icon: 'report', onPress: openReport }]}
      />
      {report.sheet}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.bgPage },
  pad: { paddingHorizontal: size.gutter, gap: space[16], paddingBottom: space[16] },
  scroll: { paddingBottom: space[32] },
  header: { gap: space[12] },
  notes: { gap: space[8] },
  actions: { gap: space[8], alignSelf: 'stretch' },
  cover: {
    width: '100%',
    aspectRatio: 16 / 9,
    borderRadius: radius.img,
    backgroundColor: color.bgSunken,
  },
  bar: {
    paddingHorizontal: size.gutter,
    paddingVertical: space[8],
    borderTopWidth: size.hairline,
    borderTopColor: color.borderDefault,
  },
});
