import { TaxonomyKind, type TaxonomyNode } from '@tatva/contracts';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet } from 'react-native';
import { CollectionsGate } from '@/components/collections/CollectionsGate';
import { ErrorState, Skeleton } from '@/components/States';
import { Text } from '@/components/Text';
import { track } from '@/lib/analytics';
import { FAMILY_TITLES, loadTree } from '@/lib/collections';
import { color, space } from '@/theme';

/** G-08 COL-02: a family's live nodes; deep link `tatva://collections/{family}`. */
export default function FamilyRoute() {
  const { family = '' } = useLocalSearchParams<{ family: string }>();
  const kind = TaxonomyKind.safeParse(family);
  const [nodes, setNodes] = useState<TaxonomyNode[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!kind.success) return;
    loadTree().then(
      (t) => {
        setNodes(t.data.filter((n) => n.kind === kind.data));
        track('collection_viewed', { kind: 'family' }, 'COL-02');
      },
      () => setFailed(true),
    );
  }, [family]); // eslint-disable-line react-hooks/exhaustive-deps
  const title = kind.success ? FAMILY_TITLES[kind.data] : '';
  return (
    <CollectionsGate title={title}>
      <ScrollView contentContainerStyle={styles.body}>
        {failed ? (
          <ErrorState title="Something went wrong" message="We couldn't load this." />
        ) : null}
        {!failed && !nodes ? <Skeleton preset="row" /> : null}
        {(nodes ?? []).map((n) => (
          <Pressable
            key={n.id}
            accessibilityRole="link"
            style={styles.row}
            onPress={() => router.push(`/collections/${n.path}`)}
          >
            <Text variant="title3">{n.title}</Text>
            {n.description ? <Text tone="secondary">{n.description}</Text> : null}
          </Pressable>
        ))}
      </ScrollView>
    </CollectionsGate>
  );
}

const styles = StyleSheet.create({
  body: { padding: space[16], gap: space[12] },
  row: {
    minHeight: 56,
    padding: space[16],
    borderWidth: 1,
    borderColor: color.borderDefault,
    gap: space[4],
  },
});
