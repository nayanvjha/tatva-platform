import { useMemo, type ReactElement, type ReactNode } from 'react';
import {
  FlatList,
  StyleSheet,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { color, radius, size, space } from '@/theme';
import { Button } from '../Button';
import { Text } from '../Text';
import { COPY } from './copy';
import { EmptyFeed, type EmptyFeedVariant, type EmptyReason } from './EmptyFeed';
import {
  CAPTION_RESERVE,
  MASONRY_GAP,
  MASONRY_OUTER,
  clampAspect,
  columnWidth,
  columnsFor,
  distribute,
  toColumns,
} from './masonry-layout';
import { useDelayedFlag } from './use-delayed';

export interface MasonryItem {
  id: string;
  /** Width over height; the grid clamps it to 3:4 to 4:3. Notes and swatches are square (1). */
  aspect: number;
  render: (box: { width: number; index: number }) => ReactNode;
}

export type MasonryStatus = 'loading' | 'loaded' | 'end' | 'error' | 'empty';

const BATCH = 20;
const SKELETON_ASPECTS = [3 / 4, 1, 4 / 3];

/**
 * MasonryGrid (component 69.13, prompt 60.5, resolution R8): two columns under 768 wide, three
 * from 768, never four; 16 outer gutter, 12 gap; every next item goes to the shortest column and
 * every slot is reserved at its aspect before the image loads. The list underneath is a
 * FlatList of batches of 20, placed once across all items so the bottom edge stays even; MB-2
 * can swap it for FlashList without touching a caller. Reading order is server order inside a
 * column. The next page is asked for two screens before the end. Status draws the edges: first
 * load (skeleton blocks after 300 ms, no shimmer), loading more (a row after 1 second), the
 * designed end of feed, an inline error with Try again, and the empty state (EmptyFeed).
 */
export function MasonryGrid({
  items,
  status,
  listLabel,
  width: widthProp,
  captionReserve = CAPTION_RESERVE,
  header,
  offline = false,
  onEndReached,
  onRetry,
  placeholderCount = 8,
  emptyVariant = 'empty',
  emptyReason = 'no_results',
  endRoom,
  browseLabel,
  filtered = false,
  emptyQuery,
  errorState,
  onEmptyAction,
  onEmptySecondary,
  nested = false,
  onScroll,
  onRefresh,
  refreshing = false,
}: {
  items: readonly MasonryItem[];
  status: MasonryStatus;
  /** The list's accessible name, "Ideas for Kitchen". */
  listLabel: string;
  /** Override the window width (tests, tablet previews). */
  width?: number;
  /** Fixed height under each item for its caption; notes and swatches pass 0 per item later. */
  captionReserve?: number;
  header?: ReactNode;
  /** Offline with more to load: the inline row "You're offline. Connect to see more." */
  offline?: boolean;
  onEndReached?: () => void;
  onRetry?: () => void;
  placeholderCount?: number;
  emptyVariant?: EmptyFeedVariant;
  emptyReason?: EmptyReason;
  endRoom?: string;
  browseLabel?: string;
  filtered?: boolean;
  /** A C-03 text search: the empty and error frames use its words (EmptyFeed `query`). */
  emptyQuery?: string;
  /** Drawn instead of the error frame on a failed first page (C-03 Rate limited banner). */
  errorState?: ReactElement;
  onEmptyAction?: () => void;
  onEmptySecondary?: () => void;
  /**
   * Draw every batch inline instead of in a FlatList, for a screen that already scrolls (the kit
   * gallery). A feed screen never sets it, so windowing stays on.
   */
  nested?: boolean;
  /** The list's scroll events (C-01 sticky segments and search); throttled to one per frame. */
  onScroll?: (e: NativeSyntheticEvent<NativeScrollEvent>) => void;
  /** G-08 gap: pull to refresh reloads the first page; absent, the list has no refresh control. */
  onRefresh?: () => void;
  refreshing?: boolean;
}) {
  const win = useWindowDimensions();
  const width = widthProp ?? win.width;
  const columns = columnsFor(width);
  const colWidth = columnWidth(width, columns);

  const batches = useMemo(() => {
    const { placed } = distribute(
      items.map((it) => ({ ...it, aspect: clampAspect(it.aspect, 1) })),
      columns,
      colWidth,
      captionReserve,
    );
    const out: ReturnType<typeof toColumns<(typeof placed)[number]['item']>>[] = [];
    for (let i = 0; i < placed.length; i += BATCH) {
      out.push(toColumns(placed.slice(i, i + BATCH), columns));
    }
    return out;
  }, [items, columns, colWidth, captionReserve]);

  const firstLoad = items.length === 0 && status === 'loading';
  const skeleton = useDelayedFlag(300, firstLoad);
  const slow = useDelayedFlag(1000, status === 'loading' && items.length > 0);

  // With no items the grid draws its state (skeleton, empty, error) in place of the tiles. A
  // caller with a header keeps the list mounted, so the header (C-01 hero and chips) never
  // remounts and keeps its scroll positions across a reload.
  let emptyState: ReactNode = null;
  if (items.length === 0) {
    if (status === 'loading') {
      emptyState = skeleton ? (
        <SkeletonBlocks count={placeholderCount} columns={columns} width={colWidth} />
      ) : (
        <View accessibilityState={{ busy: true }} />
      );
    } else if (status === 'error' && errorState) {
      emptyState = errorState;
    } else {
      const variant: EmptyFeedVariant =
        status === 'error' ? 'error' : status === 'end' ? 'end' : emptyVariant;
      emptyState = (
        <EmptyFeed
          variant={variant}
          reason={emptyReason}
          room={endRoom}
          browseLabel={browseLabel}
          filtered={filtered}
          query={emptyQuery}
          onAction={status === 'error' ? onRetry : onEmptyAction}
          onSecondaryAction={onEmptySecondary}
        />
      );
    }
    if (!header || nested) return emptyState;
  }

  const footer =
    items.length === 0 ? (
      emptyState
    ) : status === 'end' ? (
      <EmptyFeed
        variant="end"
        room={endRoom}
        browseLabel={browseLabel}
        filtered={filtered}
        onAction={onEmptyAction}
        onSecondaryAction={onEmptySecondary}
      />
    ) : status === 'error' ? (
      <View style={styles.inline} accessibilityRole="alert">
        <Text variant="caption" tone="secondary">
          {COPY['C01.error.more']}
        </Text>
        <Button
          label={COPY['C01.retry']}
          variant="tertiary"
          size="sm"
          fullWidth={false}
          onPress={onRetry ?? (() => undefined)}
        />
      </View>
    ) : offline ? (
      <View style={styles.inline}>
        <Text variant="caption" tone="secondary">
          {`${COPY['C01.offline.title']} ${COPY['C01.offline.body']}`}
        </Text>
      </View>
    ) : slow ? (
      <View style={styles.inline} accessibilityLiveRegion="polite">
        <Text variant="caption" tone="tertiary">
          {COPY['C01.loadingMore']}
        </Text>
      </View>
    ) : null;

  const renderBatch = (cols: (typeof batches)[number], key: string) => (
    <View key={key} style={styles.batch} testID="masonry-batch">
      {cols.map((col, c) => (
        <View key={c} style={{ width: colWidth, gap: MASONRY_GAP }} testID="masonry-column">
          {col.map(({ item, index }) => (
            <View key={item.id}>{item.render({ width: colWidth, index })}</View>
          ))}
        </View>
      ))}
    </View>
  );

  if (nested) {
    return (
      <View accessibilityRole="list" accessibilityLabel={listLabel}>
        {header ? <View>{header}</View> : null}
        {batches.map((cols, i) => renderBatch(cols, `batch-${i}`))}
        {footer}
      </View>
    );
  }

  return (
    <FlatList
      accessibilityRole="list"
      accessibilityLabel={listLabel}
      data={batches}
      keyExtractor={(_, i) => `batch-${i}`}
      ListHeaderComponent={header ? <View>{header}</View> : null}
      ListFooterComponent={footer}
      // Two screens of content before the end (resolution R8).
      onEndReachedThreshold={2}
      onEndReached={() => status === 'loaded' && !offline && onEndReached?.()}
      renderItem={({ item: cols, index }) => renderBatch(cols, `batch-${index}`)}
      onScroll={onScroll}
      scrollEventThrottle={onScroll ? 16 : undefined}
      {...(onRefresh ? { onRefresh, refreshing } : {})}
    />
  );
}

function SkeletonBlocks({
  count,
  columns,
  width,
}: {
  count: number;
  columns: number;
  width: number;
}) {
  const blocks = Array.from({ length: count }, (_, i) => ({
    aspect: SKELETON_ASPECTS[i % SKELETON_ASPECTS.length]!,
  }));
  const { placed } = distribute(blocks, columns, width, 0);
  const cols = toColumns(placed, columns);
  return (
    <View
      style={styles.batch}
      accessible
      accessibilityLabel={COPY['C01.skeleton']}
      accessibilityState={{ busy: true }}
      testID="masonry-skeleton"
    >
      {cols.map((col, c) => (
        <View key={c} style={{ width, gap: MASONRY_GAP }}>
          {col.map(({ item, index }) => (
            <View key={index} style={[styles.block, { width, height: width / item.aspect }]} />
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  batch: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: MASONRY_GAP,
    paddingHorizontal: MASONRY_OUTER,
    marginBottom: MASONRY_GAP,
  },
  block: { backgroundColor: color.bgSunken, borderRadius: radius.img },
  inline: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: space[8],
    minHeight: size.target,
    paddingVertical: space[8],
  },
});
