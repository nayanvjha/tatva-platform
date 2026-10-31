import type { StudioDesign, StudioDesignDetail } from '@tatva/contracts';
import { ROOM_LABEL } from '@tatva/core';
import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Image, StyleSheet, useWindowDimensions, View } from 'react-native';
import { track } from '@/lib/analytics';
import { ApiError } from '@/lib/api';
import { useAppFlags } from '@/lib/boards';
import { tileUri } from '@/lib/ideas';
import { studioApi } from '@/lib/studio';
import { color, radius, size, space } from '@/theme';
import { Button } from '../Button';
import { IdeaTile } from '../canvas/IdeaTile';
import { clampAspect } from '../canvas/masonry-layout';
import { MasonryGrid, type MasonryItem } from '../canvas/MasonryGrid';
import { PaletteStrip } from '../canvas/PaletteStrip';
import { decodeThumbhashToDataUri } from '../canvas/placeholder';
import { useSaveToBoard } from '../canvas/SaveToBoard';
import { SampleTag } from '../Display';
import { shortName } from '../ideas/IdeasFeed';
import { MakerCard } from '../ideas/MakerCard';
import { PushedScreen } from '../PushedScreen';
import { Text } from '../Text';
import { STUDIO } from './copy';

type Load =
  | { kind: 'loading' }
  | { kind: 'ready'; design: StudioDesignDetail }
  | { kind: 'gone' }
  | { kind: 'error' };

/**
 * ST-02 Design detail (28-DESIGN-STUDIO doc 08): the photo at its own aspect on stone ground with
 * the thumbhash first, the "Sample" tag for seed designs, the title, summary, category, room and
 * styles, the design's colours, the maker card, and "More in {category}". The sticky footer saves
 * the source photo to a board through C-04 (DS-04) and opens the project. An unknown, withdrawn or
 * blocked design reads "no longer available", never why.
 */
export function StudioDesignScreen({ id }: { id: string }) {
  const flags = useAppFlags();
  const { width } = useWindowDimensions();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const seq = useRef(0);
  const saver = useSaveToBoard(`/studio/${id}`, { toastAction: 'see_board' });

  /** Bumped by "Try again"; the loading state is set in that event, not in the effect. */
  const [attempt, setAttempt] = useState(0);
  const retry = () => {
    setLoad({ kind: 'loading' });
    setAttempt((n) => n + 1);
  };

  useEffect(() => {
    const mine = ++seq.current;
    studioApi.detail(id).then(
      (design) => {
        if (mine === seq.current) setLoad({ kind: 'ready', design });
      },
      (err: unknown) => {
        if (mine !== seq.current) return;
        const gone =
          err instanceof ApiError &&
          (err.code === 'STUDIO_DESIGN_NOT_FOUND' || err.code === 'NOT_FOUND');
        setLoad({ kind: gone ? 'gone' : 'error' });
      },
    );
  }, [id, attempt]);

  const design = load.kind === 'ready' ? load.design : null;
  const saveOpen = saver.open;
  const saved = saver.saved;
  const related: MasonryItem[] = useMemo(
    () =>
      (design?.related ?? []).map((r: StudioDesign) => ({
        id: r.id,
        aspect:
          r.idea.image.width && r.idea.image.height ? r.idea.image.width / r.idea.image.height : 1,
        render: ({ width: w }) => (
          <IdeaTile
            image={{
              uri: tileUri(r.idea.image),
              width: r.idea.image.width ?? 4,
              height: r.idea.image.height ?? 3,
              placeholderHash: r.idea.image.placeholder_hash,
            }}
            room={r.title}
            professional={shortName(r.idea.professional.display_name)}
            sample={r.is_seed || r.idea.is_sample}
            width={w}
            onPress={() => {
              track('studio_design_opened', { design_id: r.id, from: 'related' }, 'ST-02');
              router.push(`/studio/${r.id}`);
            }}
            onSave={
              flags.boards
                ? () =>
                    saveOpen({
                      portfolioImageId: r.idea.id,
                      roomType: r.idea.room_type,
                      imageUrl: tileUri(r.idea.image),
                      title: r.title,
                    })
                : undefined
            }
            saved={saved.has(r.idea.id)}
          />
        ),
      })),
    [design, flags.boards, saveOpen, saved],
  );

  if (load.kind === 'loading') {
    return (
      <PushedScreen title={STUDIO.title}>
        <View
          style={[styles.photo, { width: width - size.gutter * 2, height: width * 0.75 }]}
          testID="studio-design-loading"
        />
      </PushedScreen>
    );
  }
  if (load.kind === 'gone' || load.kind === 'error') {
    const gone = load.kind === 'gone';
    return (
      <PushedScreen title={STUDIO.title} center>
        <View style={styles.state}>
          <Text variant="title2" style={styles.centre}>
            {gone ? STUDIO.gone : STUDIO.loadError}
          </Text>
          {gone ? (
            <Text variant="body" tone="secondary" style={styles.centre}>
              {STUDIO.goneBody}
            </Text>
          ) : null}
          <Button
            label={gone ? STUDIO.backToStudio : STUDIO.tryAgain}
            variant="secondary"
            onPress={gone ? () => router.replace('/studio') : retry}
          />
        </View>
      </PushedScreen>
    );
  }

  const d = load.design;
  const img = d.idea.image;
  const photoWidth = width - size.gutter * 2;
  const aspect = clampAspect(img.width ?? 4, img.height ?? 3);
  const blur = decodeThumbhashToDataUri(img.placeholder_hash);
  const meta = [
    d.category.name,
    d.idea.room_type ? ROOM_LABEL[d.idea.room_type] : null,
    ...d.idea.styles.map((st) => st.name),
  ].filter((v): v is string => Boolean(v));
  const isSaved = saved.has(d.idea.id);
  const seed = d.is_seed || d.idea.is_sample;

  return (
    <PushedScreen
      title={STUDIO.title}
      footer={
        <View style={styles.footer}>
          {flags.boards ? (
            <View style={styles.flex}>
              <Button
                label={isSaved ? STUDIO.saved : STUDIO.save}
                onPress={() =>
                  saveOpen({
                    portfolioImageId: d.idea.id,
                    roomType: d.idea.room_type,
                    imageUrl: tileUri(d.idea.image),
                    title: d.title,
                  })
                }
              />
            </View>
          ) : null}
          <View style={styles.flex}>
            <Button
              label={STUDIO.seeProject}
              variant="secondary"
              onPress={() =>
                router.push(
                  `/professionals/${d.idea.professional.slug}/work/${d.idea.project_id}`,
                )
              }
            />
          </View>
        </View>
      }
    >
      <View style={styles.body}>
        <View
          style={[styles.photo, { width: photoWidth, height: photoWidth / aspect }]}
          testID="studio-design-photo"
        >
          {blur ? <Image source={{ uri: blur }} style={styles.fill} resizeMode="cover" /> : null}
          <Image
            source={{ uri: tileUri(img, { tablet: true }) }}
            style={styles.fill}
            resizeMode="cover"
            accessibilityLabel={img.alt}
            accessibilityIgnoresInvertColors
          />
          {seed ? (
            <View style={styles.sample} pointerEvents="none">
              <SampleTag />
            </View>
          ) : null}
        </View>
        <View style={styles.texts}>
          <Text variant="title1" accessibilityRole="header">
            {d.title}
          </Text>
          {d.summary ? <Text variant="bodyLg">{d.summary}</Text> : null}
          <Text variant="small" tone="secondary">
            {meta.join(' · ')}
          </Text>
          {d.is_seed ? (
            <Text variant="small" tone="tertiary">
              {STUDIO.seedNote}
            </Text>
          ) : null}
        </View>
        {d.colours.length > 0 ? (
          <View style={styles.section} accessibilityLabel={STUDIO.colours}>
            <PaletteStrip
              colours={d.colours.map((c) => ({
                hex: c.hex,
                weight: c.weight,
                name: c.name ?? undefined,
              }))}
            />
          </View>
        ) : null}
        <MakerCard
          name={d.idea.professional.display_name}
          business={null}
          trade={d.category.name}
          sample={d.idea.is_sample}
          checks={null}
          verifiedAt={null}
          onProfile={() => router.push(`/professionals/${d.idea.professional.slug}`)}
        />
        {related.length > 0 ? (
          <View style={styles.related}>
            <Text variant="title3" accessibilityRole="header">
              {STUDIO.moreIn(d.category.name)}
            </Text>
            <MasonryGrid
              items={related}
              status="end"
              nested
              width={width - size.gutter * 2}
              listLabel={STUDIO.moreIn(d.category.name)}
            />
          </View>
        ) : null}
      </View>
      {saver.sheet}
    </PushedScreen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  body: { gap: space[20], paddingBottom: space[24] },
  photo: {
    alignSelf: 'center',
    backgroundColor: color.bgSunken,
    borderRadius: radius.card,
    overflow: 'hidden',
  },
  fill: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
  sample: { position: 'absolute', top: space[8], left: space[8] },
  texts: { gap: space[8] },
  section: { gap: space[8] },
  related: { gap: space[12] },
  footer: { flexDirection: 'row', gap: space[12] },
  state: { gap: space[16], alignItems: 'center' },
  centre: { textAlign: 'center' },
});
