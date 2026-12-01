import { AI_PICTURE_LEVEL, type CollectionItemDetail } from '@tatva/contracts';
import { OutputLevelBadge } from '../ai/OutputLevelBadge';
import { Icon } from '@tatva/icons/native';
import { router } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { track } from '@/lib/analytics';
import { ApiError } from '@/lib/api';
import { useAppFlags } from '@/lib/boards';
import { designHref, imageUri, loadItem, saveTarget, webDesignPath } from '@/lib/collections';
import { featureOn, useFeatures } from '@/lib/features';
import { useScreenOffline } from '@/lib/screen-offline';
import { useAuth } from '@/lib/auth';
import { SPINE_COPY, spineOn } from '@/lib/project-spine';
import { useSaveToProject } from '../projects/SaveToProject';
import { publicUrl, shareLink } from '@/lib/share';
import { color, space } from '@/theme';
import { Button } from '../Button';
import { ImageViewer } from '../ImageViewer';
import { MasonryGrid } from '../canvas/MasonryGrid';
import { useSaveToBoard } from '../canvas/SaveToBoard';
import { ErrorState, Skeleton } from '../States';
import { Text } from '../Text';
import { collectionItem } from './CollectionTile';
import { COLLECTIONS } from './copy';

/** Sizes read or typed are Estimated unless a site visit confirms them (07 section 8.2). */
const SIZE_KEYS = new Set(['room_size', 'size', 'carpet_area']);

/**
 * G-08 task 5: the design detail. The photo opens the pinch-to-zoom viewer; the title, the credit
 * line or "Made with Tatva AI"; Save (the board sheet, as boards save today) and Share (the system share
 * sheet with the public web address); the spec block with sizes marked Estimated (empty fields are
 * never shown); "Find similar products" while the catalogue is on (no product is linked to a
 * collection item yet); similar designs. Open in Studio is absent until G-12. An item that is no
 * longer shown says so.
 */
export function DesignScreen({ id }: { id: string }) {
  const flags = useAppFlags();
  const features = useFeatures();
  const offline = useScreenOffline();
  const saver = useSaveToBoard(designHref(id), { toastAction: 'see_board' });
  // G-10: save into a project, behind `features.project_spine`, for a signed-in member.
  const signedIn = useAuth().state.kind === 'signed_in';
  const projectSaver = useSaveToProject(id);
  const [d, setD] = useState<CollectionItemDetail | null>(null);
  const [state, setState] = useState<'loading' | 'ready' | 'gone' | 'error'>('loading');
  const [viewer, setViewer] = useState(false);
  const photo = useRef<View>(null);

  const load = useCallback(
    () =>
      loadItem(id).then(
        (r) => {
          setD(r);
          setState('ready');
          track('design_viewed', { source: r.item.source }, 'COL-05');
        },
        (err: unknown) =>
          setState(err instanceof ApiError && err.status === 404 ? 'gone' : 'error'),
      ),
    [id],
  );
  useEffect(() => {
    void load();
  }, [load]);

  const similar = useMemo(
    () =>
      (d?.similar ?? []).map((c) =>
        collectionItem(c, { onPress: () => router.push(designHref(c.id)), saved: false }),
      ),
    [d],
  );

  if (state === 'loading') return <Skeleton preset="card" />;
  if (state === 'gone')
    return (
      <View style={styles.pad}>
        <Text variant="title2">{COLLECTIONS.noLonger}</Text>
      </View>
    );
  if (state === 'error' || !d)
    return (
      <ErrorState
        title="Something went wrong"
        message="We couldn't load this design."
        onRetry={() => {
          setState('loading');
          void load();
        }}
      />
    );

  const target = saveTarget(d.item);
  const url = publicUrl(webDesignPath(d.item));
  const uri = imageUri(d.item.file_id, 'display');
  const alt = d.item.made_with_ai ? `Made with Tatva AI. ${d.item.title}` : d.item.title;

  return (
    <>
      <ScrollView contentContainerStyle={styles.body}>
        {uri ? (
          <Pressable
            ref={photo}
            accessibilityRole="imagebutton"
            accessibilityLabel={alt}
            onPress={() => setViewer(true)}
          >
            <Image source={{ uri }} style={styles.photo} accessibilityIgnoresInvertColors />
          </Pressable>
        ) : null}
        <Text variant="title1" accessibilityRole="header">
          {d.item.title}
        </Text>
        {d.item.made_with_ai ? (
          <>
            <View style={styles.row} testID="made-with-ai">
              <Icon name="ai" size={16} />
              <Text variant="small">{COLLECTIONS.madeWithAi}</Text>
            </View>
            {/* W1.01: a Tatva AI concept is level 1. */}
            <OutputLevelBadge level={1} reason={AI_PICTURE_LEVEL.output_level_reason} />
          </>
        ) : d.item.credit ? (
          <Text variant="small" tone="secondary">
            {d.item.credit}
          </Text>
        ) : null}
        {d.summary ? <Text tone="secondary">{d.summary}</Text> : null}
        {projectSaver.note ? (
          <Text
            variant="small"
            tone="secondary"
            accessibilityLiveRegion="polite"
            testID="saved-to-project"
          >
            {projectSaver.note}
          </Text>
        ) : null}
        <View style={styles.row}>
          {flags.boards && target ? (
            <Button
              label={COLLECTIONS.save}
              variant="secondary"
              size="md"
              disabled={offline}
              reason={offline ? COLLECTIONS.offlineSave : undefined}
              onPress={() => saver.open(target)}
            />
          ) : null}
          {spineOn(features) && signedIn ? (
            <Button
              label={SPINE_COPY.saveToProject}
              variant="secondary"
              size="md"
              disabled={offline}
              reason={offline ? COLLECTIONS.offlineSave : undefined}
              onPress={projectSaver.open}
            />
          ) : null}
          {url ? (
            <Button
              label={COLLECTIONS.share}
              variant="secondary"
              size="md"
              disabled={offline}
              reason={offline ? COLLECTIONS.offlineSave : undefined}
              onPress={() =>
                void shareLink(d.item.title, url).then((done) => {
                  if (done)
                    track('share_link_copied', { target: 'design', method: 'native' }, 'COL-05');
                })
              }
            />
          ) : null}
        </View>
        {d.spec.length ? (
          <View style={styles.spec} testID="spec">
            <Text variant="title3">{COLLECTIONS.details}</Text>
            {d.spec.map((s) => (
              <View key={s.key} style={styles.specRow}>
                <Text tone="secondary" style={styles.specLabel}>
                  {s.label}
                </Text>
                <Text style={styles.specValue}>
                  {s.value}
                  {SIZE_KEYS.has(s.key) ? ` · ${COLLECTIONS.estimated}` : ''}
                </Text>
              </View>
            ))}
          </View>
        ) : null}
        {featureOn(features, 'catalogue') ? (
          <View style={styles.spec}>
            <Text variant="title3">{COLLECTIONS.products}</Text>
            <Button
              label={COLLECTIONS.findSimilar}
              variant="tertiary"
              onPress={() => router.push('/products')}
            />
          </View>
        ) : null}
        {similar.length ? (
          <View style={styles.spec}>
            <Text variant="title3">{COLLECTIONS.similar}</Text>
            <MasonryGrid items={similar} status="end" listLabel={COLLECTIONS.similar} nested />
          </View>
        ) : null}
      </ScrollView>
      {uri ? (
        <ImageViewer
          visible={viewer}
          images={[{ key: d.item.id, uri, alt }]}
          index={0}
          onClose={() => setViewer(false)}
          returnFocusTo={photo}
          offline={offline}
        />
      ) : null}
      {saver.sheet}
      {projectSaver.sheet}
    </>
  );
}

const styles = StyleSheet.create({
  body: { padding: space[16], gap: space[12], backgroundColor: color.bgPage },
  pad: { padding: space[16] },
  photo: { width: '100%', aspectRatio: 3 / 2, backgroundColor: color.bgSunken },
  row: { flexDirection: 'row', alignItems: 'center', gap: space[8], flexWrap: 'wrap' },
  spec: { gap: space[8], marginTop: space[8] },
  specRow: { flexDirection: 'row', gap: space[16] },
  specLabel: { flexBasis: '40%' },
  specValue: { flex: 1 },
});
