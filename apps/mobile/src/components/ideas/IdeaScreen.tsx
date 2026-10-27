import type { IdeaDetail } from '@tatva/contracts';
import { ROOM_LABEL } from '@tatva/core';
import { router } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Image, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ApiError, NetworkError } from '@/lib/api';
import { useAppFlags } from '@/lib/boards';
import { ideasApi, tileUri } from '@/lib/ideas';
import { color, space } from '@/theme';
import { AppBar } from '../AppBar';
import { Button } from '../Button';
import { PaletteStrip } from '../canvas/PaletteStrip';
import { decodeThumbhashToDataUri } from '../canvas/placeholder';
import { useSaveToBoard } from '../canvas/SaveToBoard';
import { useMessageAction } from '../discovery/MessageAction';
import { SampleTag, Tag } from '../Display';
import { ImageViewer } from '../ImageViewer';
import { ErrorState, Skeleton, useOffline } from '../States';
import { StatusScreen } from '../StatusScreen';
import { Text } from '../Text';
import { IDEAS } from './copy';
import { RelatedRail } from './RelatedRail';
import { useScreenViewed } from '@/lib/analytics';

type Load =
  | { kind: 'loading' }
  | { kind: 'ready'; idea: IdeaDetail }
  | { kind: 'gone' }
  | { kind: 'failed'; offline: boolean };

/** Where "Find similar professionals" leads: H-31 prefilled with the category and the area. */
export function similarHref(idea: Pick<IdeaDetail, 'category' | 'locality'>) {
  return {
    pathname: '/discover/results' as const,
    params: {
      category: idea.category.id,
      ...(idea.locality ? { locality: idea.locality.id } : {}),
    },
  };
}

/**
 * C-02 Idea detail (MB-4, prompt 60 C-02): the photo large on its own aspect (thumbhash first, no
 * layout shift), tap for the full-screen viewer, "Photo n of m" among the project's photos in
 * Ideas, the maker with View profile, See the whole project, the room and style tags, the colours
 * measured from this photo, Save while boards are on, Message, and Find similar professionals.
 * The related rail is MB-5 (`RelatedRail`); Share stays hidden. Anything not eligible,
 * unknown or blocked reads the same "This idea isn't available", with no maker or project named.
 */
export function IdeaScreen({ id }: { id: string }) {
  useScreenViewed('C-02');
  const offline = useOffline();
  const flags = useAppFlags();
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [viewer, setViewer] = useState(false);
  const seq = useRef(0);
  const saver = useSaveToBoard(`/ideas/${id}`);
  const idea = load.kind === 'ready' ? load.idea : null;
  const first = idea?.professional.display_name.split(' ')[0] ?? '';
  const message = useMessageAction(first, `/ideas/${id}`, {
    slug: idea?.professional.slug ?? null,
  });

  const reload = useCallback(() => {
    const mine = ++seq.current;
    ideasApi.detail(id).then(
      (value) => {
        if (mine === seq.current) setLoad({ kind: 'ready', idea: value });
      },
      (err: unknown) => {
        if (mine !== seq.current) return;
        if (err instanceof ApiError && (err.code === 'IDEA_NOT_FOUND' || err.status === 404)) {
          setLoad({ kind: 'gone' });
        } else {
          setLoad({ kind: 'failed', offline: err instanceof NetworkError });
        }
      },
    );
  }, [id]);
  useEffect(reload, [reload]);

  const back = () => (router.canGoBack() ? router.back() : router.replace('/canvas'));

  if (load.kind === 'gone') {
    return (
      <StatusScreen
        title={IDEAS.unavailableTitle}
        body={IDEAS.unavailableBody}
        action={<Button label={IDEAS.back} onPress={back} />}
      />
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
      <AppBar variant="back" title={IDEAS.detailTitle} onBack={back} />
      {load.kind === 'loading' ? (
        <View style={styles.pad} testID="idea-loading">
          <Skeleton preset="image" />
          <Skeleton lines={3} />
        </View>
      ) : load.kind === 'failed' ? (
        <View style={styles.pad}>
          <ErrorState
            title={IDEAS.errorTitle}
            message={load.offline ? IDEAS.offline : IDEAS.unavailableBody}
            onRetry={
              offline
                ? undefined
                : () => {
                    setLoad({ kind: 'loading' });
                    reload();
                  }
            }
          />
        </View>
      ) : idea ? (
        <IdeaBody
          idea={idea}
          onOpenViewer={() => setViewer(true)}
          onSave={
            flags.boards
              ? () => saver.open({ portfolioImageId: idea.id, roomType: idea.room_type })
              : undefined
          }
          saved={saver.saved.has(idea.id)}
          onMessage={message.onMessage}
          first={first}
        />
      ) : null}
      {idea ? (
        <ImageViewer
          visible={viewer}
          images={[
            {
              key: idea.id,
              uri: idea.image.w800 ?? idea.image.display,
              caption: idea.caption,
              alt: idea.image.alt,
            },
          ]}
          index={0}
          offline={offline}
          onClose={() => setViewer(false)}
        />
      ) : null}
      {saver.sheet}
      {message.dialogs}
    </SafeAreaView>
  );
}

function IdeaBody({
  idea,
  onOpenViewer,
  onSave,
  saved,
  onMessage,
  first,
}: {
  idea: IdeaDetail;
  onOpenViewer: () => void;
  onSave?: () => void;
  saved: boolean;
  onMessage: () => void;
  first: string;
}) {
  const { width, height } = idea.image;
  const aspect = width && height ? width / height : 4 / 3;
  const blur = decodeThumbhashToDataUri(idea.image.placeholder_hash);
  const pro = idea.professional;
  const tags = [
    ...(idea.room_type ? [ROOM_LABEL[idea.room_type]] : []),
    ...idea.styles.map((s) => s.name),
  ];
  return (
    <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
      <Pressable
        accessibilityRole="imagebutton"
        accessibilityLabel={idea.image.alt}
        accessibilityHint="Opens the photo full screen"
        onPress={onOpenViewer}
        style={[styles.hero, { aspectRatio: aspect }]}
      >
        {blur ? (
          <Image source={{ uri: blur }} style={StyleSheet.absoluteFill} accessible={false} />
        ) : null}
        <Image
          source={{ uri: tileUri(idea.image, { tablet: true }) }}
          style={StyleSheet.absoluteFill}
          accessibilityIgnoresInvertColors
          accessible={false}
          testID="idea-hero"
        />
      </Pressable>
      <View style={styles.pad}>
        <Text variant="caption" tone="tertiary">
          {IDEAS.photoOf(idea.position.index, idea.position.count)}
        </Text>
        <Text variant="title1" accessibilityRole="header">
          {idea.project_title}
        </Text>
        {idea.caption ? (
          <Text variant="body" tone="secondary">
            {idea.caption}
          </Text>
        ) : null}
        {tags.length > 0 ? (
          <View style={styles.tags} testID="idea-tags">
            {tags.map((t) => (
              <Tag key={t} label={t} />
            ))}
          </View>
        ) : null}
        <View style={styles.pro}>
          <Text variant="label">{pro.display_name}</Text>
          {idea.is_sample ? <SampleTag /> : null}
          <Text variant="caption" tone="tertiary">
            {[idea.category.name, idea.locality?.name].filter(Boolean).join(' · ')}
          </Text>
          <View style={styles.row}>
            <Button
              label={IDEAS.viewProfile}
              variant="secondary"
              size="md"
              fullWidth={false}
              onPress={() => router.push(`/professionals/${pro.slug}`)}
            />
            <Button
              label={IDEAS.viewProject}
              variant="tertiary"
              size="md"
              fullWidth={false}
              onPress={() => router.push(`/professionals/${pro.slug}/work/${idea.project_id}`)}
            />
          </View>
        </View>
        {idea.colours.length > 0 ? (
          <View style={styles.block}>
            <Text variant="label">{IDEAS.colours}</Text>
            <PaletteStrip
              colours={idea.colours.map((c) => ({
                hex: c.hex,
                weight: c.weight,
                name: c.name ?? undefined,
              }))}
            />
          </View>
        ) : null}
        <View style={styles.block}>
          {onSave ? (
            <Button label={saved ? 'Saved' : IDEAS.save} variant="secondary" onPress={onSave} />
          ) : null}
          <Button label={IDEAS.message(first)} onPress={onMessage} />
          <Button
            label={IDEAS.findSimilar}
            variant="tertiary"
            onPress={() => router.push(similarHref(idea))}
          />
        </View>
        <RelatedRail id={idea.id} />
      </View>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.bgPage },
  scroll: { flex: 1 },
  content: { paddingBottom: space[24] },
  pad: { paddingHorizontal: space[16], paddingTop: space[16], gap: space[12] },
  hero: { width: '100%', backgroundColor: color.bgSunken, overflow: 'hidden' },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  pro: { gap: space[8], paddingTop: space[8] },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  block: { gap: space[8], paddingTop: space[8] },
});
