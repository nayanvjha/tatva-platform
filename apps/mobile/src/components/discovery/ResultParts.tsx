import type { CategoryRef, ProfessionalCard as Card } from '@tatva/contracts';
import { router } from 'expo-router';
import { StyleSheet, View } from 'react-native';
import { peekCard } from '@/lib/discovery';
import { space } from '@/theme';
import { Button } from '../Button';
import { FilterChip } from '../Display';
import { Bones } from '../pro/parts';
import { Text } from '../Text';
import { DISCOVER } from './copy';
import { ProfessionalCard, ProfessionalCardSkeleton } from './ProfessionalCard';

/**
 * Opens H-32 by slug (D-P8-11). The card is kept so its name and cover show at once; `from` is
 * the screen id for `profile_viewed` (a screen id, never personal).
 */
export function openProfile(card: Card, from?: string): void {
  peekCard(card);
  router.push({
    pathname: '/professionals/[slug]',
    params: { slug: card.slug, ...(from ? { from } : {}) },
  });
}

/** Three skeleton cards in the final layout after 300 ms (H-30 and H-31 loading). */
export function CardSkeletons({ label }: { label: string }) {
  return (
    <Bones label={label}>
      <ProfessionalCardSkeleton />
      <ProfessionalCardSkeleton />
      <ProfessionalCardSkeleton />
    </Bones>
  );
}

/**
 * The card list with "Load more" (pages of 20 by cursor, no numbered pages, no auto-scroll
 * paging). Loading more reads "Loading" with three skeletons below; a failed page keeps the
 * button with the caption under it.
 */
export function CardList({
  items,
  more,
  hasMore,
  onLoadMore,
  disabled = false,
  from,
}: {
  items: readonly Card[];
  /** The screen the cards are on (H-30, H-31). */
  from?: string;
  more: 'idle' | 'loading' | 'failed';
  hasMore: boolean;
  onLoadMore: () => void;
  disabled?: boolean;
}) {
  return (
    <View style={styles.list}>
      {items.map((c) => (
        <ProfessionalCard key={c.id} card={c} onPress={() => openProfile(c, from)} />
      ))}
      {more === 'loading' ? <CardSkeletons label={DISCOVER.loadingMore} /> : null}
      {hasMore ? (
        <View style={styles.more}>
          <Button
            label={DISCOVER.loadMore}
            loadingLabel={DISCOVER.loadingMore}
            loading={more === 'loading'}
            variant="tertiary"
            onPress={onLoadMore}
            disabled={disabled}
          />
          {more === 'failed' ? (
            <Text variant="small" tone="secondary" accessibilityLiveRegion="polite">
              {DISCOVER.moreFailed}
            </Text>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}

/** The quiet ordering line under every list (DISCOVERY-004): no sort control near it. */
export function OrderingFooter({ line, onOrdering }: { line: string; onOrdering: () => void }) {
  return (
    <View style={styles.footer}>
      <Text variant="small" tone="secondary">
        {line}
      </Text>
      <Button
        label={DISCOVER.ordering}
        variant="tertiary"
        size="sm"
        fullWidth={false}
        onPress={onOrdering}
      />
    </View>
  );
}

/** Related trades from the server (D-P8-10); tapping one applies that trade. */
export function RelatedTrades({
  trades,
  onPick,
  label = DISCOVER.related,
}: {
  trades: readonly CategoryRef[];
  onPick: (trade: CategoryRef) => void;
  label?: string;
}) {
  if (trades.length === 0) return null;
  return (
    <View style={styles.related}>
      {label ? (
        <Text variant="small" tone="secondary">
          {label}
        </Text>
      ) : null}
      <View style={styles.chips}>
        {trades.map((t) => (
          <FilterChip key={t.id} label={t.name} selected={false} onPress={() => onPick(t)} />
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  list: { gap: space[16] },
  more: { gap: space[8], alignItems: 'center' },
  footer: { gap: space[4], alignItems: 'flex-start', paddingTop: space[8] },
  related: { gap: space[8] },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
});
