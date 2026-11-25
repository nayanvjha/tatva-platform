import type { CollectionsHome as Home, TaxonomyKind } from '@tatva/contracts';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { track } from '@/lib/analytics';
import { designHref, FAMILY_TITLES, loadHome, loadTree } from '@/lib/collections';
import { color, radius, space } from '@/theme';
import { MasonryGrid } from '../canvas/MasonryGrid';
import { ErrorState, Skeleton } from '../States';
import { Text } from '../Text';
import { collectionItem } from './CollectionTile';
import { COLLECTIONS } from './copy';

/**
 * G-08 tasks 1 and 2: the collections home, as the Ideas tab segment and as `/collections`. Family
 * rows (only families with a live node), then the sections the server returns, each already at its
 * minimum (07 section 4): nothing is padded, and an empty home says so plainly.
 */
export function CollectionsHomeView({ header }: { header?: React.ReactNode }) {
  const [home, setHome] = useState<Home | null>(null);
  const [families, setFamilies] = useState<TaxonomyKind[]>([]);
  const [state, setState] = useState<'loading' | 'ready' | 'error'>('loading');
  const load = useCallback(
    () =>
      Promise.all([loadHome(), loadTree()]).then(
        ([h, t]) => {
          setHome(h);
          setFamilies([...new Set(t.data.map((n) => n.kind))]);
          setState('ready');
          track('collection_viewed', { kind: 'home' }, 'COL-01');
        },
        () => setState('error'),
      ),
    [],
  );
  useEffect(() => {
    void load();
  }, [load]);
  const sections = useMemo(
    () =>
      (home?.sections ?? []).map((s) => ({
        ...s,
        grid: s.items.map((c) =>
          collectionItem(c, { onPress: () => router.push(designHref(c.id)), saved: false }),
        ),
      })),
    [home],
  );
  if (state === 'loading') return <Skeleton preset="card" />;
  if (state === 'error')
    return (
      <ErrorState
        title="Something went wrong"
        message="We couldn't load collections."
        onRetry={() => {
          setState('loading');
          void load();
        }}
      />
    );
  return (
    <View style={styles.body}>
      {header}
      {families.map((k) => (
        <Pressable
          key={k}
          accessibilityRole="link"
          onPress={() => router.push(`/collections/${k}`)}
          style={styles.family}
          testID={`family-${k}`}
        >
          <Text variant="title3">{FAMILY_TITLES[k]}</Text>
        </Pressable>
      ))}
      {sections.map((s) => (
        <View key={s.key} style={styles.section} testID={`section-${s.key}`}>
          <Text variant="title2" accessibilityRole="header">
            {s.title}
          </Text>
          {s.grid.length ? (
            <MasonryGrid items={s.grid} status="end" listLabel={s.title} nested />
          ) : null}
          {s.tiles.map((t) => (
            <Pressable
              key={t.path}
              accessibilityRole="link"
              style={styles.family}
              onPress={() => router.push(`/collections/${t.path}`)}
            >
              <Text variant="title3">{t.title}</Text>
              <Text variant="small" tone="secondary">
                {COLLECTIONS.designs(t.item_count)}
              </Text>
            </Pressable>
          ))}
        </View>
      ))}
      {families.length === 0 && sections.length === 0 ? (
        <Text tone="secondary" testID="collections-empty">
          {COLLECTIONS.emptyHome}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { gap: space[12] },
  section: { gap: space[8], marginTop: space[12] },
  family: {
    minHeight: 56,
    justifyContent: 'center',
    paddingHorizontal: space[16],
    paddingVertical: space[12],
    borderWidth: 1,
    borderColor: color.borderDefault,
    borderRadius: radius.card,
  },
});
