import { SharedBoardDetail } from '@tatva/contracts';
import { ROOM_LABEL } from '@tatva/core';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Image, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { boardProblemOf, boardsApi } from '@/lib/boards';
import { formatDay, formatTime } from '@/lib/dates';
import { dropCache, readCache, writeCache } from '@/lib/offline-cache';
import { color, radius, size, space } from '@/theme';
import { AppBar } from '../AppBar';
import { Button } from '../Button';
import { COPY, fmt } from '../canvas/copy';
import { MasonryGrid, type MasonryItem } from '../canvas/MasonryGrid';
import { NoteCard } from '../canvas/NoteCard';
import { PaletteStrip } from '../canvas/PaletteStrip';
import { ErrorState, Skeleton, useOffline } from '../States';
import { StatusScreen } from '../StatusScreen';
import { Text } from '../Text';
import { aspectOf, BoardItemTile } from './BoardItemTile';
import { BOARDS } from './copy';
import { useScreenViewed } from '@/lib/analytics';

const cacheKey = (conversationId: string, boardId: string) =>
  `boards:shared:${conversationId}:${boardId}`;

type Load =
  | { kind: 'loading' }
  | { kind: 'ready'; board: SharedBoardDetail; loadedAt: string; fromCache: boolean }
  | { kind: 'gone' }
  | { kind: 'failed' }
  | { kind: 'not_offline' };

/**
 * B-06 Shared board view (prompt 61.5): read-only, the owner as "Priya M." (or the professional's
 * display name), the palette, the owner's notes, and the items still available (anything gone is
 * left out for recipients). No longer shared, a blocked or suspended owner and a deleted board all
 * read the same "This board is no longer shared", with no owner or board name. "Message {owner}"
 * returns to the conversation it came from. Report board waits for the P10 target (follow-up).
 */
export function SharedBoardScreen({
  boardId,
  conversationId,
}: {
  boardId: string;
  conversationId: string;
}) {
  useScreenViewed('B-06');
  const offline = useOffline();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const seq = useRef(0);

  const reload = useCallback(() => {
    const mine = ++seq.current;
    const key = cacheKey(conversationId, boardId);
    boardsApi.shared(conversationId, boardId).then(
      (board) => {
        if (mine !== seq.current) return;
        writeCache(key, board);
        setLoad({ kind: 'ready', board, loadedAt: new Date().toISOString(), fromCache: false });
      },
      async (err: unknown) => {
        const p = boardProblemOf(err);
        if (p.kind === 'not_found') {
          dropCache(key);
          if (mine === seq.current) setLoad({ kind: 'gone' });
          return;
        }
        if (p.kind === 'offline') {
          const copy = await readCache(key, SharedBoardDetail);
          if (mine !== seq.current) return;
          setLoad(
            copy
              ? { kind: 'ready', board: copy.value, loadedAt: copy.savedAt, fromCache: true }
              : { kind: 'not_offline' },
          );
          return;
        }
        if (mine === seq.current) setLoad({ kind: 'failed' });
      },
    );
  }, [boardId, conversationId]);
  useEffect(reload, [reload]);

  if (load.kind === 'gone') {
    return (
      <StatusScreen
        title={BOARDS.noLongerTitle}
        body={BOARDS.noLongerBody}
        action={<Button label={BOARDS.discoverPros} onPress={() => router.replace('/')} />}
      />
    );
  }

  const board = load.kind === 'ready' ? load.board : null;
  const ownerName = board?.owner_name ?? '';
  const ownerFirst = ownerName.split(' ')[0] ?? '';
  const notes = board?.items.filter((i) => i.kind === 'note') ?? [];
  const tiles = board?.items.filter((i) => i.kind !== 'note' && i.state === 'ok') ?? [];
  const backToThread = () =>
    router.canGoBack() ? router.back() : router.replace(`/messages/${conversationId}`);

  const header = board ? (
    <View style={styles.header}>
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
      {ownerName ? (
        <Text variant="small" tone="secondary">
          {BOARDS.sharedBy(ownerName)}
        </Text>
      ) : null}
      <Text variant="caption" tone="tertiary">
        {[
          fmt.itemCount(board.item_count),
          board.room_type ? ROOM_LABEL[board.room_type] : null,
          `Updated ${formatDay(board.last_edited_at)}`,
        ]
          .filter(Boolean)
          .join(' · ')}
      </Text>
      {load.kind === 'ready' && load.fromCache ? (
        <Text variant="caption" tone="tertiary">
          {BOARDS.lastUpdated(formatTime(load.loadedAt))}
        </Text>
      ) : null}
      <Text variant="small" tone="secondary">
        {BOARDS.readOnly}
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
          {notes.map((n) => (
            <NoteCard key={n.id} text={n.note_text ?? ''} />
          ))}
        </View>
      ) : null}
    </View>
  ) : null;

  const masonry: MasonryItem[] = tiles.map((item) => ({
    id: item.id,
    aspect: aspectOf(item),
    render: ({ width }) => (
      <BoardItemTile
        item={item}
        width={width}
        noteCaption={ownerName ? BOARDS.ownerNote(ownerName) : COPY['B02.note.label']}
        onOpen={
          item.idea
            ? () =>
                router.push({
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
      <AppBar variant="back" title={board?.name} />
      {load.kind === 'loading' ? (
        <View style={styles.pad} testID="shared-loading">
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
      ) : load.kind === 'not_offline' ? (
        <View style={styles.pad}>
          <ErrorState
            title={BOARDS.notOffline}
            message={COPY['C01.offline.body']}
            onRetry={offline ? undefined : reload}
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
      {board && ownerFirst ? (
        <View style={styles.bar}>
          <Button label={BOARDS.messageOwner(ownerFirst)} onPress={backToThread} />
        </View>
      ) : null}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.bgPage },
  pad: { paddingHorizontal: size.gutter, gap: space[16], paddingBottom: space[16] },
  header: { gap: space[12] },
  notes: { gap: space[8] },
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
