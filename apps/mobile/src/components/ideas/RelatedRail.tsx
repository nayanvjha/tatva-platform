import type { Idea } from '@tatva/contracts';
import { ROOM_LABEL } from '@tatva/core';
import { router } from 'expo-router';
import { Info } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { Pressable, StyleSheet, useWindowDimensions, View } from 'react-native';
import { NetworkError } from '@/lib/api';
import { useAppFlags } from '@/lib/boards';
import { ideasApi, tileUri } from '@/lib/ideas';
import { color, radius, size, space } from '@/theme';
import { Button } from '../Button';
import { IdeaTile } from '../canvas/IdeaTile';
import { MASONRY_OUTER, columnWidth, columnsFor } from '../canvas/masonry-layout';
import { MasonryGrid, type MasonryItem } from '../canvas/MasonryGrid';
import { useSaveToBoard } from '../canvas/SaveToBoard';
import { BottomSheet } from '../Overlays';
import { Text } from '../Text';
import { IDEAS } from './copy';
import { DETAIL } from './detail-copy';
import { shortName } from './IdeasFeed';
import { track } from '@/lib/analytics';

/** The grid keeps its own 16 outer gutter; this tops it up to the 20 content gutter. */
const INSET = size.gutter - MASONRY_OUTER;
const SKELETON_ASPECTS = [3 / 4, 1, 4 / 3, 1];

/**
 * C-02 related ideas (MB-5, prompt 06 section 9; tatva-canvas `related()` and `relSheet`): up to 8
 * ideas in the Canvas masonry, each with its own Save, under the heading, the one-line rule and
 * "How related ideas are chosen", which opens the full sentence in a sheet. Four blocks while
 * loading; nothing at all when there are no related ideas or the rail is switched off (empty
 * `data`). A failure says so in one line with a retry; the rest of C-02 keeps working. Tapping a
 * tile pushes C-02 for that idea, so back returns here. Drawn full width (not inside the padded
 * column), so the grid's outer gutter plus `INSET` lines up with the content above it. The push
 * carries how deep the chain of ideas is (a small integer only), so the third nested idea can
 * offer "Canvas".
 */
export function RelatedRail({ id, depth = 1 }: { id: string; depth?: number }) {
  const flags = useAppFlags();
  const saver = useSaveToBoard(`/ideas/${id}`);
  const { width: windowWidth } = useWindowDimensions();
  const [state, setState] = useState<'loading' | 'loaded' | 'error' | 'offline'>('loading');
  const [items, setItems] = useState<Idea[]>([]);
  const [how, setHow] = useState(false);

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

  const gridWidth = windowWidth - INSET * 2;
  const tiles: MasonryItem[] = items.map((idea) => ({
    id: idea.id,
    aspect: idea.image.width && idea.image.height ? idea.image.width / idea.image.height : 4 / 3,
    render: ({ width }) => (
      <IdeaTile
        image={{
          uri: tileUri(idea.image),
          width: idea.image.width ?? 4,
          height: idea.image.height ?? 3,
          placeholderHash: idea.image.placeholder_hash,
        }}
        room={idea.room_type ? ROOM_LABEL[idea.room_type] : IDEAS.room}
        professional={shortName(idea.professional.display_name)}
        sample={idea.is_sample}
        width={width}
        onPress={() => {
          track('idea_opened', { idea_id: idea.id, from: 'related' }, 'C-02');
          router.push(`/ideas/${idea.id}?depth=${depth + 1}`);
        }}
        onSave={
          flags.boards
            ? () =>
                saver.open({
                  portfolioImageId: idea.id,
                  roomType: idea.room_type,
                  imageUrl: tileUri(idea.image),
                })
            : undefined
        }
        saved={saver.saved.has(idea.id)}
      />
    ),
  }));

  if (state === 'loaded' && items.length === 0) return null;
  const colW = columnWidth(gridWidth, columnsFor(gridWidth));
  return (
    <View style={styles.wrap} testID="idea-related-rail">
      <View style={styles.head}>
        <Text variant="title2" accessibilityRole="header">
          {IDEAS.relatedTitle}
        </Text>
        {state === 'loaded' ? (
          <>
            <Text variant="small" tone="secondary">
              {IDEAS.relatedRule}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={DETAIL.relatedHow}
              onPress={() => setHow(true)}
              hitSlop={space[12]}
              style={({ pressed }) => [styles.how, pressed && styles.pressed]}
            >
              <Info
                size={size.iconSm}
                strokeWidth={size.iconStroke}
                absoluteStrokeWidth
                color={color.textLink}
              />
              <Text variant="caption" tone="link">
                {DETAIL.relatedHow}
              </Text>
            </Pressable>
          </>
        ) : null}
        {state === 'error' ? (
          <View style={styles.inline} accessibilityRole="alert">
            <Text variant="small">{IDEAS.relatedFailed}</Text>
            <Button
              label={IDEAS.retry}
              variant="tertiary"
              size="sm"
              fullWidth={false}
              onPress={retry}
            />
          </View>
        ) : null}
        {state === 'offline' ? (
          <Text variant="small" tone="secondary">
            {IDEAS.relatedOffline}
          </Text>
        ) : null}
      </View>
      {state === 'loading' ? (
        <View
          style={styles.ghosts}
          accessibilityLabel={IDEAS.relatedList}
          accessibilityState={{ busy: true }}
        >
          {SKELETON_ASPECTS.map((a, n) => (
            <View
              key={n}
              style={[styles.ghost, { width: colW, height: colW / a }]}
              testID="idea-related-skeleton"
            />
          ))}
        </View>
      ) : null}
      {state === 'loaded' ? (
        <View style={styles.grid}>
          <MasonryGrid
            items={tiles}
            status="loaded"
            listLabel={IDEAS.relatedList}
            width={gridWidth}
            nested
          />
        </View>
      ) : null}
      <BottomSheet
        visible={how}
        onClose={() => setHow(false)}
        title={DETAIL.relatedHow}
        footer={<Button label={DETAIL.done} variant="secondary" onPress={() => setHow(false)} />}
      >
        <View style={styles.sheet}>
          <Text variant="bodyLg">{DETAIL.relatedSheetBody}</Text>
          <Text variant="small" tone="secondary">
            {DETAIL.relatedSheetNote}
          </Text>
        </View>
      </BottomSheet>
      {saver.sheet}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: space[12], paddingTop: space[32] },
  head: { gap: space[8], paddingHorizontal: size.gutter, alignItems: 'flex-start' },
  how: { flexDirection: 'row', alignItems: 'center', gap: space[4], minHeight: space[24] },
  pressed: { opacity: 0.7 },
  inline: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  grid: { paddingHorizontal: INSET },
  ghosts: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: space[12],
    paddingHorizontal: size.gutter,
  },
  ghost: { borderRadius: radius.img, backgroundColor: color.bgSunken },
  sheet: { gap: space[12] },
});
