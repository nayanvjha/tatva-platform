import type { LibraryDesignDetail } from '@tatva/contracts';
import { ROOM_LABEL } from '@tatva/core';
import { router } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Image, StyleSheet, useWindowDimensions, View } from 'react-native';
import { track } from '@/lib/analytics';
import { ApiError } from '@/lib/api';
import { useAppFlags } from '@/lib/boards';
import { tileUri } from '@/lib/ideas';
import { studioApi, studioItemHref, useStudioPart } from '@/lib/studio';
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
import { AttributionFooter, footerCredit } from './AttributionFooter';
import { ContentKindLine } from './ContentKindLine';
import { STUDIO } from './copy';
import { useDesignSafety } from './DesignSafety';
import { feedItem } from './DesignTile';
import { FactBadges } from './FactBadges';
import { KindTag } from './KindTag';
import { MoreInHeader } from './MoreInHeader';
import { ShareSheet } from './ShareSheet';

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
 * TC-15 (D-EV-02) adds Save: the library design goes to a chosen board through C-04. An unknown, withdrawn, expired or unlicensed design
 * reads "no longer available", never why. No external URL is loaded.
 *
 * TC-5b (D-TC-77 to D-TC-83): the attribution read beside the detail gives the kind ("Concept" for a
 * designer concept), the rights line and the badges; if it fails, the kind line and footer come from
 * the detail as before. The kind line is read before the title. Share sends the app link
 * (`ShareSheet`), replacing TC3.3's web-only link, which opened nothing (no web Studio page).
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

  const attr = useStudioPart(`attribution:${id}`, 'attribution', () => studioApi.attribution(id));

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

  // TC-15 (D-EV-01): Report only; a library design has no member author to block.
  const safety = useDesignSafety(
    design
      ? {
          kind: 'library',
          designId: design.id,
          title: design.title,
          thumbUri: tileUri(design.image),
        }
      : null,
    retry,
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
  const ai = attr?.content_kind === 'ai_concept';
  // The detail's kind word: the attribution's when it names a library kind, else the tile's label.
  const kindLabel =
    attr?.tag === 'concept' ||
    attr?.tag === 'licensed' ||
    attr?.tag === 'tatva_editorial' ||
    attr?.tag === 'product_photo'
      ? attr.tag
      : d.label;

  return (
    <PushedScreen
      title={STUDIO.title}
      footer={
        <View style={styles.footer}>
          {flags.boards ? (
            <View style={styles.flex}>
              <Button
                label={saved.has(d.id) ? STUDIO.saved : STUDIO.save}
                onPress={() => {
                  saveOpen({
                    libraryDesignId: d.id,
                    roomType: d.room,
                    imageUrl: tileUri(d.image),
                    title: d.title,
                  });
                }}
              />
            </View>
          ) : null}
          <ShareSheet kind="library" id={d.id} title={d.title} />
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
          {ai ? (
            <View style={styles.sample} pointerEvents="none">
              <KindTag tag="ai_concept" onImage />
            </View>
          ) : d.is_seed ? (
            <View style={styles.sample} pointerEvents="none">
              <SampleTag />
            </View>
          ) : null}
        </View>
        <View style={styles.texts}>
          {ai ? null : <ContentKindLine label={kindLabel} source={d.source_name} />}
          {attr ? <FactBadges badges={attr.badges} /> : null}
          <View style={styles.titleRow}>
            <Text variant="title1" accessibilityRole="header" style={styles.flex}>
              {d.title}
            </Text>
            {safety.button}
          </View>
          {ai ? (
            <Text variant="body" tone="secondary">
              {STUDIO.aiLine}
            </Text>
          ) : null}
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
        <AttributionFooter
          credit={
            attr
              ? footerCredit(attr.credit, (slug) => router.push(`/professionals/${slug}`))
              : { kind: 'licence', text: d.attribution.text, url: d.attribution.url }
          }
          rightsLine={attr?.rights_line ?? null}
        />
        {related.length > 0 ? (
          <View style={styles.related}>
            <MoreInHeader name={d.category.name} slug={d.category.slug} />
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
      {safety.sheets}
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
  titleRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space[8] },
  section: { gap: space[8] },
  related: { gap: space[12] },
  footer: { flexDirection: 'row', gap: space[12] },
  state: { gap: space[16], alignItems: 'center' },
  centre: { textAlign: 'center' },
});
