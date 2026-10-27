import type { Idea } from '@tatva/contracts';
import { ROOM_LABEL } from '@tatva/core';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { NetworkError } from '@/lib/api';
import { useAppFlags } from '@/lib/boards';
import { ideasApi, tileUri } from '@/lib/ideas';
import { color, radius, space } from '@/theme';
import { Button } from '../Button';
import { IdeaTile } from '../canvas/IdeaTile';
import { useSaveToBoard } from '../canvas/SaveToBoard';
import { Text } from '../Text';
import { IDEAS } from './copy';
import { shortName } from './IdeasFeed';
import { track } from '@/lib/analytics';

const TILE = 160;

/**
 * C-02 related rail (MB-5, prompt 06 section 9): up to 8 tiles in a horizontal rail, each with its
 * own Save; a skeleton of 4 while loading; nothing at all when there are no related ideas or the
 * rail is switched off (empty `data`). A failure says so in one line with a retry; the rest of C-02
 * keeps working. Tapping a tile pushes C-02 for that idea, so back returns here.
 */
export function RelatedRail({ id }: { id: string }) {
  const flags = useAppFlags();
  const saver = useSaveToBoard(`/ideas/${id}`);
  const [state, setState] = useState<'loading' | 'loaded' | 'error' | 'offline'>('loading');
  const [items, setItems] = useState<Idea[]>([]);

  const fetchRelated = useCallback(() => {
    ideasApi.related(id).then(
      (r) => {
        setItems(r.data);
        setState('loaded');
      },
      (err: unknown) => setState(err instanceof NetworkError ? 'offline' : 'error'),
    );
  }, [id]);

  useEffect(() => {
    fetchRelated();
  }, [fetchRelated]);

  const retry = () => {
    setState('loading');
    fetchRelated();
  };

  if (state === 'loaded' && items.length === 0) return null;
  return (
    <View style={styles.wrap} testID="idea-related-rail">
      <Text variant="title2" accessibilityRole="header">
        {IDEAS.relatedTitle}
      </Text>
      <Text variant="small" tone="secondary">
        {IDEAS.relatedRule}
      </Text>
      {state === 'loading' ? (
        <View style={styles.row} accessibilityLabel={IDEAS.relatedList}>
          {[0, 1, 2, 3].map((n) => (
            <View key={n} style={styles.ghost} testID="idea-related-skeleton" />
          ))}
        </View>
      ) : null}
      {state === 'error' ? (
        <View style={styles.inline}>
          <Text variant="small">{IDEAS.relatedFailed}</Text>
          <Button label={IDEAS.retry} variant="tertiary" onPress={retry} />
        </View>
      ) : null}
      {state === 'offline' ? <Text variant="small">{IDEAS.relatedOffline}</Text> : null}
      {state === 'loaded' ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          accessibilityLabel={IDEAS.relatedList}
        >
          <View style={styles.row}>
            {items.map((idea) => (
              <IdeaTile
                key={idea.id}
                image={{
                  uri: tileUri(idea.image),
                  width: idea.image.width ?? 4,
                  height: idea.image.height ?? 3,
                  placeholderHash: idea.image.placeholder_hash,
                }}
                room={idea.room_type ? ROOM_LABEL[idea.room_type] : IDEAS.room}
                professional={shortName(idea.professional.display_name)}
                sample={idea.is_sample}
                width={TILE}
                onPress={() => {
                  track('idea_opened', { idea_id: idea.id, from: 'related' }, 'C-02');
                  router.push(`/ideas/${idea.id}`);
                }}
                onSave={
                  flags.boards
                    ? () => saver.open({ portfolioImageId: idea.id, roomType: idea.room_type })
                    : undefined
                }
                saved={saver.saved.has(idea.id)}
              />
            ))}
          </View>
        </ScrollView>
      ) : null}
      {saver.sheet}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space[8], paddingHorizontal: space[16], paddingTop: space[24] },
  row: { flexDirection: 'row', gap: space[12] },
  inline: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  ghost: { width: TILE, height: TILE, borderRadius: radius.tile, backgroundColor: color.bgSunken },
});
