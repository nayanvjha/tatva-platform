import type { LibraryDesignDetail } from '@tatva/contracts';
import { ROOM_LABEL } from '@tatva/core';
import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Image, StyleSheet, useWindowDimensions, View } from 'react-native';
import { track } from '@/lib/analytics';
import { ApiError } from '@/lib/api';
import { useAppFlags } from '@/lib/boards';
import { tileUri } from '@/lib/ideas';
import { publicUrl, shareLink } from '@/lib/share';
import { studioApi, studioItemHref } from '@/lib/studio';
import { color, radius, size, space } from '@/theme';
import { Button } from '../Button';
import { clampAspect } from '../canvas/masonry-layout';
import { MasonryGrid, type MasonryItem } from '../canvas/MasonryGrid';
import { PaletteStrip } from '../canvas/PaletteStrip';
import { decodeThumbhashToDataUri } from '../canvas/placeholder';
import { useSaveToBoard } from '../canvas/SaveToBoard';
import { SampleTag } from '../Display';
import { PushedScreen } from '../PushedScreen';
import { Text } from '../Text';
import { AttributionFooter } from './AttributionFooter';
import { ContentKindLine } from './ContentKindLine';
import { STUDIO } from './copy';
import { feedItem } from './DesignTile';

type Load =
  | { kind: 'loading' }
  | { kind: 'ready'; design: LibraryDesignDetail }
  | { kind: 'gone' }
  | { kind: 'error' };

/**
 * ST-02 for a library design (TC3.3; D-TC-46 to D-TC-49), on `/studio/library/{id}`: the photo at
 * its own aspect with the thumbhash first ("Sample" on a seed design), the title, the kind line
 * (tag and source name) in place of the maker card, the summary, the category and room, the
 * colours, the licence's attribution footer verbatim, and "More in {category}" with both kinds.
 * No Save (no board item kind yet, D-TC-49); Share sends the Tatva link only. An unknown, withdrawn,
 * expired or unlicensed design reads "no longer available", never why. No external URL is loaded.
 */
export function LibraryDesignScreen({ id }: { id: string }) {
  const flags = useAppFlags();
  const { width } = useWindowDimensions();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const seq = useRef(0);
  // Related idea designs keep their bookmark, as everywhere else.
  const saver = useSaveToBoard(`/studio/library/${id}`, { toastAction: 'see_board' });

  const [attempt, setAttempt] = useState(0);
  const retry = () => {
    setLoad({ kind: 'loading' });
    setAttempt((n) => n + 1);
  };

  useEffect(() => {
    const mine = ++seq.current;
    studioApi.libraryDetail(id).then(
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
      (design?.related ?? []).map((item) => {
        const idea = item.kind === 'idea_design' ? item.design.idea : null;
        return feedItem(item, {
          onPress: () => {
            track('studio_design_opened', { design_id: item.design.id, from: 'related' }, 'ST-02');
            router.push(studioItemHref(item));
          },
          onSave:
            flags.boards && idea
              ? () =>
                  saveOpen({
                    portfolioImageId: idea.id,
                    roomType: idea.room_type,
                    imageUrl: tileUri(idea.image),
                    title: item.design.title,
                  })
              : undefined,
          saved: idea ? saved.has(idea.id) : false,
        });
      }),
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
              {STUDIO.libraryGoneBody}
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
  const img = d.image;
  const photoWidth = width - size.gutter * 2;
  const aspect = clampAspect(img.width ?? 4, img.height ?? 3);
  const blur = decodeThumbhashToDataUri(img.placeholder_hash);
  const meta = [d.category.name, d.room ? ROOM_LABEL[d.room] : null].filter((v): v is string =>
    Boolean(v),
  );
  // The Tatva link only, never the source's (D-TC-49); with no web origin there is nothing to share.
  const shareUrl = publicUrl(`/studio/library/${d.id}`);

  return (
    <PushedScreen
      title={STUDIO.title}
      footer={
        shareUrl ? (
          <View style={styles.footer}>
            <View style={styles.flex}>
              <Button
                label={STUDIO.share}
                variant="secondary"
                onPress={() => void shareLink(d.title, shareUrl).catch(() => undefined)}
              />
            </View>
          </View>
        ) : undefined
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
          {d.is_seed ? (
            <View style={styles.sample} pointerEvents="none">
              <SampleTag />
            </View>
          ) : null}
        </View>
        <View style={styles.texts}>
          <Text variant="title1" accessibilityRole="header">
            {d.title}
          </Text>
          <ContentKindLine label={d.label} source={d.source_name} />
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
        <AttributionFooter text={d.attribution.text} url={d.attribution.url} />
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
