import {
  BoardDetail,
  type BoardCard as BoardCardData,
  type BoardLimits,
  type BoardList,
} from '@tatva/contracts';
import { ROOM_LABEL } from '@tatva/core';
import { router, useFocusEffect } from 'expo-router';
import { LogIn, Pencil, Plus, Share2, Trash2 } from 'lucide-react-native';
import { useCallback, useRef, useState } from 'react';
import { Image, StyleSheet, useWindowDimensions, View } from 'react-native';
import { useAuth } from '@/lib/auth';
import { boardCacheKey, coverOf, fetchBoardLimits, loadBoardList, type Cached } from '@/lib/boards';
import { formatTime } from '@/lib/dates';
import { readCache } from '@/lib/offline-cache';
import { signInFlow } from '@/lib/sign-in-flow';
import { color, radius, size, space } from '@/theme';
import { Button } from '../Button';
import { BoardCard } from '../canvas/BoardCard';
import { COPY } from '../canvas/copy';
import { OverflowButton, OverflowMenu } from '../safety/OverflowMenu';
import { Banner, ErrorState, Skeleton, useOffline } from '../States';
import { Text } from '../Text';
import { BOARDS } from './copy';
import { SuspendedBoardsNotice } from './BoardNotices';
import { openCanvasOn } from './CanvasSegments';
import { DeleteBoardDialog } from './DeleteBoardDialog';
import { useScreenViewed } from '@/lib/analytics';
import examplePhoto from '../../../assets/boards/example-real-work.jpg';

type Load =
  | { kind: 'loading' }
  | { kind: 'ready'; list: Cached<BoardList>; refreshFailed: boolean }
  | { kind: 'failed' };

/** At 200 percent text the grid becomes one column (tatva-boards "B-01 / 200% text, one column"). */
const ONE_COLUMN_FONT_SCALE = 2;

/** True for a suspended account: boards open read-only (prompt 61.1 edge cases). */
export function useReadOnlyBoards(): boolean {
  const { state } = useAuth();
  return (
    state.kind === 'signed_in' && (state.me.status === 'suspended' || state.me.suspension !== null)
  );
}

/**
 * B-01 My boards (prompt 61.1, tatva-boards B-01): every board the person owns, last edited
 * first, two columns of covers under one header row ("Your boards", the count and a small
 * "Create a board"). Guest and first-time use the Canvas hero idiom: eyebrow, the large Spectral
 * line, one bronze button and "Browse ideas"; first-time adds three illustrative, untappable
 * example tiles (a real-work photo, a colour, a note). Loading draws six card skeletons. Error,
 * refresh failed with the last copy, offline (boards never opened here say "Not available
 * offline" and do not open) and suspended read-only. Reloads on focus. Long press, or the card's
 * "More actions", opens Rename and edit, Share and Delete board. `onBrowseIdeas` is the Canvas
 * tab's switch to its Ideas segment; without it "Browse ideas" is not drawn.
 *
 * A3 (Part 10): the board count is read from `GET /boards/limits` on every load, so at the limit
 * "Create a board" is disabled with the B-03 limit line before the server refuses (the refusal on
 * B-03 stays the fallback when the read fails). Every page of the list is loaded at once (at most
 * `boards_per_user`, one page of 50 at the seeded limit), so there is no footer row of skeletons
 * (D-A3-21). A cover that fails to load falls back to the name; 200 percent text is one column.
 */
export function MyBoards({ onBrowseIdeas }: { onBrowseIdeas?: () => void } = {}) {
  useScreenViewed('B-01');
  const { state } = useAuth();
  const guest = state.kind !== 'signed_in';
  const offline = useOffline();
  const readOnly = useReadOnlyBoards();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [openable, setOpenable] = useState<Set<string>>(new Set());
  const [menuFor, setMenuFor] = useState<BoardCardData | null>(null);
  const [deleting, setDeleting] = useState<BoardCardData | null>(null);
  const [limits, setLimits] = useState<BoardLimits | null>(null);
  const { fontScale } = useWindowDimensions();
  const oneColumn = fontScale >= ONE_COLUMN_FONT_SCALE;
  const seq = useRef(0);

  const reload = useCallback(() => {
    if (guest) return;
    const mine = ++seq.current;
    void fetchBoardLimits().then((l) => {
      if (mine === seq.current) setLimits(l);
    });
    loadBoardList().then(
      async (list) => {
        if (mine !== seq.current) return;
        if (list.fromCache) {
          // Offline: only boards opened before on this phone can open.
          const ok = new Set<string>();
          for (const b of list.value.data) {
            if (await readCache(boardCacheKey(b.id), BoardDetail)) ok.add(b.id);
          }
          setOpenable(ok);
        }
        setLoad({ kind: 'ready', list, refreshFailed: false });
      },
      () => {
        if (mine !== seq.current) return;
        setLoad((l) => (l.kind === 'ready' ? { ...l, refreshFailed: true } : { kind: 'failed' }));
      },
    );
  }, [guest]);

  useFocusEffect(reload);

  const browse = onBrowseIdeas ? (
    <View style={styles.start}>
      <Button
        label={COPY['B01.empty.browse']}
        variant="tertiary"
        size="md"
        fullWidth={false}
        onPress={onBrowseIdeas}
      />
    </View>
  ) : null;

  if (guest) {
    return (
      <View style={styles.hero}>
        <Text variant="eyebrow" tone="tertiary">
          {COPY['B01.empty.eyebrow']}
        </Text>
        <Text variant="title1" accessibilityRole="header">
          {COPY['B01.empty.title']}
        </Text>
        <Text variant="body" tone="secondary">
          {COPY['B01.guest.body']}
        </Text>
        <Button
          label={COPY['B01.guest.signIn']}
          icon={LogIn}
          onPress={() => {
            signInFlow.startGated(BOARDS.guestSignIn, '/canvas');
            openCanvasOn('boards');
            router.push('/sign-in');
          }}
        />
        {browse}
      </View>
    );
  }

  if (load.kind === 'loading') {
    return (
      <View style={styles.grid} accessibilityLabel={BOARDS.loading} testID="boards-loading">
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <View key={i} style={[styles.cell, oneColumn && styles.cellWide]}>
            <View style={styles.coverSkeleton} />
            <Skeleton lines={2} />
          </View>
        ))}
      </View>
    );
  }

  if (load.kind === 'failed') {
    return (
      <ErrorState title={BOARDS.loadFailedTitle} message={BOARDS.loadFailedBody} onRetry={reload} />
    );
  }

  const { list, refreshFailed } = load;
  const boards = list.value.data;
  const create = () => router.push('/boards/new');
  const atLimit = limits !== null && limits.boards.used >= limits.boards.limit;
  const createReason = offline
    ? BOARDS.createOffline
    : atLimit
      ? BOARDS.limitReached(limits.boards.limit)
      : null;
  const suspended = readOnly ? <SuspendedBoardsNotice title={BOARDS.suspended} /> : null;

  if (boards.length === 0) {
    return (
      <View style={styles.hero}>
        {suspended}
        <Text variant="eyebrow" tone="tertiary">
          {COPY['B01.empty.eyebrow']}
        </Text>
        <Text variant="title1" accessibilityRole="header">
          {COPY['B01.empty.title']}
        </Text>
        <Text variant="body" tone="secondary">
          {COPY['B01.empty.body']}
        </Text>
        {readOnly ? null : (
          <Button
            label={COPY['B01.empty.create']}
            onPress={create}
            disabled={createReason !== null}
            reason={createReason ?? undefined}
          />
        )}
        {browse}
        <ExampleTiles />
      </View>
    );
  }

  return (
    <View style={styles.block}>
      {suspended}
      {refreshFailed ? (
        <Banner
          tone="warning"
          title={BOARDS.refreshFailed}
          action={
            <Button
              label={COPY['C01.retry']}
              variant="tertiary"
              size="sm"
              fullWidth={false}
              onPress={reload}
            />
          }
        />
      ) : null}
      <View style={styles.header}>
        <Text variant="eyebrow" tone="tertiary">
          {BOARDS.yourBoards}
        </Text>
        <Text variant="caption" tone="tertiary" style={styles.flex}>
          {boards.length === 1 ? '1 board' : `${boards.length} boards`}
        </Text>
        {readOnly ? null : (
          <Button
            label={BOARDS.create}
            icon={Plus}
            variant="secondary"
            size="sm"
            fullWidth={false}
            onPress={create}
            disabled={createReason !== null}
          />
        )}
      </View>
      {createReason && !readOnly ? (
        <Text variant="caption" tone="tertiary">
          {createReason}
        </Text>
      ) : null}
      {list.fromCache ? (
        <Text variant="caption" tone="tertiary">
          {BOARDS.lastUpdated(formatTime(list.loadedAt))}
        </Text>
      ) : null}
      <View style={styles.grid}>
        {boards.map((b) => {
          const blocked = list.fromCache && !openable.has(b.id);
          return (
            <View
              key={b.id}
              style={[styles.cell, oneColumn && styles.cellWide]}
              testID="board-cell"
            >
              <BoardCard
                name={b.name}
                itemCount={b.item_count}
                roomLabel={b.room_type ? ROOM_LABEL[b.room_type] : null}
                cover={coverOf(b)}
                thumbs={b.thumbs.map((t) => t.url)}
                shared={b.tag === 'shared'}
                madeWithAi={b.tag === 'made_with_ai'}
                unavailableOffline={blocked}
                onPress={blocked ? undefined : () => router.push(`/boards/${b.id}`)}
                onLongPress={readOnly ? undefined : () => setMenuFor(b)}
              />
              {readOnly ? null : (
                <OverflowButton
                  label={`${BOARDS.moreActions}, ${b.name}`}
                  onPress={() => setMenuFor(b)}
                />
              )}
            </View>
          );
        })}
      </View>
      <OverflowMenu
        visible={menuFor !== null}
        title={menuFor?.name ?? ''}
        onClose={() => setMenuFor(null)}
        items={
          menuFor
            ? [
                {
                  label: BOARDS.renameEdit,
                  icon: Pencil,
                  onPress: () => {
                    setMenuFor(null);
                    router.push(`/boards/${menuFor.id}/edit`);
                  },
                },
                {
                  label: BOARDS.share,
                  icon: Share2,
                  onPress: () => {
                    setMenuFor(null);
                    router.push(`/boards/${menuFor.id}/share`);
                  },
                },
                {
                  label: BOARDS.deleteBoard,
                  icon: Trash2,
                  destructive: true,
                  onPress: () => {
                    setDeleting(menuFor);
                    setMenuFor(null);
                  },
                },
              ]
            : []
        }
      />
      <DeleteBoardDialog
        board={deleting ? { ...deleting, shared: deleting.tag === 'shared' } : null}
        onCancel={() => setDeleting(null)}
        onDeleted={() => {
          setDeleting(null);
          reload();
        }}
      />
    </View>
  );
}

/**
 * The three illustrative tiles under the first-time line (tatva-boards "B-01 / First time"): what
 * a board holds, not tappable and hidden from screen readers, which already have the line.
 */
function ExampleTiles() {
  return (
    <View
      style={styles.examples}
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      testID="boards-examples"
    >
      <View style={styles.example}>
        <View style={styles.exampleTile}>
          <Image source={examplePhoto} style={styles.examplePhoto} resizeMode="cover" />
        </View>
        <Text variant="caption" tone="tertiary">
          {BOARDS.exampleWork}
        </Text>
      </View>
      <View style={styles.example}>
        <View style={[styles.exampleTile, styles.exampleSwatch]} />
        <Text variant="caption" tone="tertiary">
          {BOARDS.exampleColours}
        </Text>
      </View>
      <View style={styles.example}>
        <View style={[styles.exampleTile, styles.exampleNote]}>
          <Text variant="caption" numberOfLines={4}>
            {BOARDS.exampleNote}
          </Text>
        </View>
        <Text variant="caption" tone="tertiary">
          {BOARDS.exampleNotes}
        </Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: space[16] },
  hero: { gap: space[12], paddingTop: space[8] },
  start: { alignItems: 'flex-start' },
  header: { flexDirection: 'row', alignItems: 'center', gap: space[8], flexWrap: 'wrap' },
  coverSkeleton: {
    width: '100%',
    aspectRatio: 4 / 5,
    borderRadius: radius.img,
    backgroundColor: color.bgSunken,
  },
  examples: { flexDirection: 'row', gap: space[12], paddingTop: space[8] },
  example: { flex: 1, gap: space[8], minWidth: 0 },
  exampleTile: {
    width: '100%',
    aspectRatio: 1,
    borderRadius: radius.img,
    overflow: 'hidden',
    backgroundColor: color.bgSunken,
  },
  // A bundled image carries its pixel size, so it is pinned to the tile.
  examplePhoto: { position: 'absolute', top: 0, left: 0, width: '100%', height: '100%' },
  // The "Limewash sand" example swatch is chalk-3, the token behind bg.sunken.
  exampleSwatch: { backgroundColor: color.bgSunken },
  exampleNote: {
    padding: space[8],
    backgroundColor: color.surfaceCard,
    borderWidth: size.hairline,
    borderColor: color.borderDefault,
  },
  flex: { flex: 1 },
  grid: { flexDirection: 'row', flexWrap: 'wrap', columnGap: space[12], rowGap: space[24] },
  cell: { width: '48%', gap: space[4] },
  cellWide: { width: '100%' },
});
