import { PortfolioProjectPublic, type PublicProjectImage } from '@tatva/contracts';
import { ROOM_LABEL } from '@tatva/core';
import { router } from 'expo-router';
import { ChevronRight, EllipsisVertical, Flag, Info, Share2 } from 'lucide-react-native';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { track } from '@/lib/analytics';
import { useAuth } from '@/lib/auth';
import { useAppFlags } from '@/lib/boards';
import { formatDay, formatTime } from '@/lib/dates';
import { discoveryApi, usePublicRead } from '@/lib/discovery';
import { onSafetyChange } from '@/lib/safety';
import { signInFlow } from '@/lib/sign-in-flow';
import { publicUrl, shareLink } from '@/lib/share';
import { color, radius, size, space } from '@/theme';
import { AppBar } from '../AppBar';
import { Button } from '../Button';
import { Avatar, SampleTag, VerifiedBadge } from '../Display';
import { ImageViewer, type ViewerImage } from '../ImageViewer';
import { useSaveToBoard } from '../canvas/SaveToBoard';
import { Bone, Bones } from '../pro/parts';
import { AFTER, MENU } from '../safety/copy';
import { OverflowMenu } from '../safety/OverflowMenu';
import { useBlockReport, type BlockReportRequest } from '../safety/useBlockReport';
import { Banner, ErrorState, useOffline } from '../States';
import { Text } from '../Text';
import { ContactBar, type ContactState } from './ContactBar';
import { firstName as firstOf, PROFILE, PROJECT } from './copy';
import { useMessageAction } from './MessageAction';
import { PairToggle, type PairSide } from './PairToggle';

const SCREEN = 'H-34';

/** One position in the project: a photo, or a before and after pair shown as one block. */
interface Position {
  key: string;
  single?: PublicProjectImage;
  pair?: { before: PublicProjectImage; after: PublicProjectImage };
}

/** Photos in their saved order, a pair at the place of its first photo (D-P8-68: whole pairs only). */
export function positionsOf(images: readonly PublicProjectImage[]): Position[] {
  const out: Position[] = [];
  const seen = new Set<string>();
  for (const img of images) {
    if (!img.pair) {
      out.push({ key: img.id, single: img });
      continue;
    }
    if (seen.has(img.pair.key)) continue;
    const other = images.find((o) => o.id === img.pair!.with_image_id);
    if (!other) {
      out.push({ key: img.id, single: img });
      continue;
    }
    seen.add(img.pair.key);
    const before = img.pair.role === 'before' ? img : other;
    const after = img.pair.role === 'before' ? other : img;
    out.push({ key: img.pair.key, pair: { before, after } });
  }
  return out;
}

/** The saved crop's ratio, else the photo's own, else 4:3. */
function ratioOf(img: PublicProjectImage): number {
  if (img.crop) return img.crop.aspect === '1:1' ? 1 : 4 / 3;
  if (img.width && img.height) return img.width / img.height;
  return 4 / 3;
}

function Photo({
  img,
  alt,
  onOpen,
  offline,
}: {
  img: PublicProjectImage;
  alt: string;
  onOpen: () => void;
  offline: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel={failed ? (offline ? PROJECT.photoOffline : PROJECT.photoFailed) : alt}
      onPress={() => {
        if (!failed) onOpen();
        else if (!offline) {
          setFailed(false);
          setAttempt((a) => a + 1);
        }
      }}
      style={[styles.photo, { aspectRatio: ratioOf(img) }, failed && styles.photoFailed]}
    >
      {failed ? (
        <Text variant="small" tone="secondary" style={styles.failedText}>
          {offline ? PROJECT.photoOffline : PROJECT.photoFailed}
        </Text>
      ) : (
        <Image
          key={attempt}
          source={{ uri: img.url }}
          style={styles.fill}
          onError={() => setFailed(true)}
          accessibilityIgnoresInvertColors
          accessible={false}
        />
      )}
    </Pressable>
  );
}

/**
 * H-34 project (DISCOVERY-015; P8 phase 3.7): one project top to bottom under one title, each
 * photo at its saved crop with its caption, a before and after pair as one block with its own
 * toggle, the AI declaration in words, and the professional strip. A tap opens the viewer at that
 * photo; `image` opens it at a given photo (A2 C-02). The owner sees no Message action. Every
 * cause of "not available" reads the same; the reason is never shown.
 */
export function ProjectScreen({
  id,
  slug,
  image,
  from,
}: {
  id: string;
  /** Known when opened at the web path `/professionals/{slug}/work/{id}`. */
  slug?: string;
  image?: string;
  from?: string;
}) {
  const { state } = useAuth();
  const me = state.kind === 'signed_in' ? state.me : null;
  const offline = useOffline();
  const read = usePublicRead(
    `project:${id}`,
    () => discoveryApi.project(id, SCREEN),
    PortfolioProjectPublic,
  );
  const p = read.data;
  const [titleInBar, setTitleInBar] = useState(false);
  const [sides, setSides] = useState<Record<string, PairSide>>({});
  const [viewer, setViewer] = useState<number | null>(null);
  const [profileName, setProfileName] = useState<string | null | undefined>(undefined);

  const own = !!p && !!me?.professional && me.professional.id === p.professional.id;
  const name = p?.professional.display_name ?? '';
  const first = firstOf(name);
  const profilePath = `/professionals/${p?.professional.slug ?? slug ?? ''}`;
  const { onMessage, dialogs } = useMessageAction(
    first,
    slug ? `${profilePath}/work/${id}` : `/projects/${id}`,
    { slug: p?.professional.slug ?? slug ?? null },
  );

  // C-04 from the viewer while `features.boards` is on (MB-3, OD-18); a guest signs in first.
  const flags = useAppFlags();
  const saver = useSaveToBoard(slug ? `${profilePath}/work/${id}` : `/projects/${id}`);

  // A-22 from the bar's overflow and the viewer (SAFETY-001): never on one's own project.
  const safety = useBlockReport('H-34');
  const [menu, setMenu] = useState(false);
  const retry = read.retry;
  useEffect(() => onSafetyChange(retry), [retry]);
  const report = (request: BlockReportRequest) => {
    if (!me) {
      // A guest signs in first and comes back here (AUTH-014, trust-safety 176).
      signInFlow.startGated(AFTER.signIn, slug ? `${profilePath}/work/${id}` : `/projects/${id}`);
      router.push('/sign-in');
      return;
    }
    safety.open({ ...request, onDone: retry });
  };
  const reportProject = () => {
    if (!p) return;
    report({
      target: {
        kind: 'portfolio_project',
        first,
        title: p.title,
        thumbUri: p.images[0]?.url ?? null,
      },
      report: { target_type: 'portfolio_project', target_id: p.id },
      block: { professional_id: p.professional.id },
    });
  };

  const cover = p ? (p.images.find((i) => i.id === p.cover_image_id) ?? p.images[0] ?? null) : null;
  const positions = useMemo(() => (p ? positionsOf(p.images) : []), [p]);
  const total = p?.images.length ?? 0;
  const imageAt = (i: number) => {
    const pos = positions[i];
    return pos ? (pos.single ?? pos.pair!.after) : null;
  };
  const altOf = (img: PublicProjectImage, n: number) =>
    img.caption ?? (p ? PROJECT.photoAlt(n, total, p.title) : '');
  const viewerImages: ViewerImage[] = positions.map((pos, i) => {
    const img = pos.single ?? pos.pair!.after;
    const side = (x: PublicProjectImage) => ({
      uri: x.url,
      alt: altOf(x, i + 1),
      caption: x.caption,
    });
    return {
      key: pos.key,
      uri: img.url,
      alt: altOf(img, i + 1),
      caption: img.caption,
      ...(pos.pair ? { pair: { before: side(pos.pair.before), after: side(pos.pair.after) } } : {}),
    };
  });

  // `image` opens the viewer at that photo once the project is here (state adjusted in render).
  const [openedAt, setOpenedAt] = useState<string | null>(null);
  if (p && image && openedAt !== image) {
    setOpenedAt(image);
    const at = positions.findIndex(
      (pos) =>
        pos.single?.id === image || pos.pair?.before.id === image || pos.pair?.after.id === image,
    );
    if (at >= 0) setViewer(at);
  }

  // portfolio_project_viewed once, not for the owner (13 §2.2).
  const viewed = useRef<string | null>(null);
  useEffect(() => {
    if (!p || own || viewed.current === p.id || read.fromCache) return;
    viewed.current = p.id;
    track(
      'portfolio_project_viewed',
      {
        professional_id: p.professional.id,
        project_id: p.id,
        image_count: p.images.length,
        source_screen_id: from && /^[A-Z]{1,3}-\d{2}$/.test(from) ? from : null,
      },
      SCREEN,
    );
  }, [p, own, from, read.fromCache]);

  // Not available: offer the profile only when it is still there.
  useEffect(() => {
    if (read.status !== 'not_found' || !slug) return;
    let active = true;
    discoveryApi
      .profile(slug)
      .then((pr) => active && setProfileName(pr.display_name))
      .catch(() => active && setProfileName(null));
    return () => {
      active = false;
    };
  }, [read.status, slug]);

  if (read.status === 'not_found') {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
        <AppBar variant="back" />
        <View style={styles.center}>
          <ErrorState
            variant="not-available"
            title={PROJECT.goneTitle}
            message={PROJECT.goneBody}
            action={
              slug && profileName ? (
                <Button
                  label={PROJECT.seeProfile(firstOf(profileName))}
                  onPress={() =>
                    router.replace({ pathname: '/professionals/[slug]', params: { slug } })
                  }
                />
              ) : (
                <Button label={PROFILE.backToDiscover} onPress={() => router.replace('/')} />
              )
            }
          />
        </View>
      </SafeAreaView>
    );
  }
  if (read.status === 'failed') {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
        <AppBar variant="back" />
        <View style={styles.center}>
          <ErrorState
            variant="page"
            title={PROJECT.failed}
            message={PROJECT.failedBody}
            onRetry={offline ? undefined : read.retry}
          />
        </View>
      </SafeAreaView>
    );
  }

  const shareUrl = p ? publicUrl(`/professionals/${p.professional.slug}/work/${p.id}`) : null;
  const contact: ContactState = !p
    ? 'loading'
    : own
      ? 'own'
      : offline
        ? 'offline'
        : p.viewer?.contact_disabled_reason === 'blocked'
          ? 'blocked'
          : 'ready';
  const facts = p
    ? [
        p.room_type ? ROOM_LABEL[p.room_type] : null,
        p.locality?.name ?? null,
        p.year ? String(p.year) : null,
        PROFILE.photos(p.images.length),
      ].filter((x): x is string => !!x)
    : [];
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) =>
    setTitleInBar(e.nativeEvent.contentOffset.y > space[80] * 3);
  const coverAt = cover ? positions.findIndex((pos) => pos.single?.id === cover.id) : -1;

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <AppBar
        variant="back"
        title={titleInBar && p ? p.title : undefined}
        actions={[
          ...(shareUrl && p
            ? [
                {
                  icon: Share2,
                  label: PROJECT.share,
                  onPress: () => void shareLink(p.title, shareUrl).catch(() => undefined),
                },
              ]
            : []),
          ...(p && !own
            ? [{ icon: EllipsisVertical, label: MENU.more, onPress: () => setMenu(true) }]
            : []),
        ]}
      />
      <ScrollView
        onScroll={onScroll}
        scrollEventThrottle={16}
        contentContainerStyle={styles.scroll}
      >
        {!p ? (
          <Bones label={PROJECT.loading}>
            <Bone height={space[80] * 3} />
            <View style={styles.column}>
              <Bone width="70%" height={space[24]} />
              <Bone width="50%" height={space[16]} />
              <Bone height={space[80] * 2} />
            </View>
          </Bones>
        ) : (
          <>
            {cover ? (
              <Pressable
                accessibilityRole="imagebutton"
                accessibilityLabel={altOf(cover, 1)}
                onPress={() => setViewer(Math.max(0, coverAt))}
                style={[styles.cover, { aspectRatio: ratioOf(cover) }]}
              >
                <Image
                  source={{ uri: cover.url }}
                  style={styles.fill}
                  accessibilityIgnoresInvertColors
                  accessible={false}
                />
              </Pressable>
            ) : null}
            <View style={styles.column}>
              <Text variant="title1" accessibilityRole="header">
                {p.title}
              </Text>
              {p.viewer?.reported_at ? (
                <Banner
                  tone="info"
                  title={AFTER.reportedProject(formatDay(p.viewer.reported_at))}
                />
              ) : null}
              <View style={styles.facts}>
                {facts.map((f, i) => (
                  <View key={f} style={styles.factItem}>
                    {i > 0 ? <View style={styles.rule} /> : null}
                    <Text variant="small" tone="secondary" style={styles.tabular}>
                      {f}
                    </Text>
                  </View>
                ))}
              </View>
              {p.ai_edited ? (
                <View style={styles.ai}>
                  <Info
                    size={size.iconSm}
                    strokeWidth={size.iconStroke}
                    absoluteStrokeWidth
                    color={color.infoText}
                  />
                  <Text variant="small" style={styles.aiText}>
                    {PROJECT.aiLong}
                  </Text>
                </View>
              ) : null}
              {p.description ? <Text variant="bodyLg">{p.description}</Text> : null}
              {(offline || read.fromCache) && read.loadedAt ? (
                <Text variant="caption" tone="tertiary">
                  {`Last updated ${formatTime(read.loadedAt)}`}
                </Text>
              ) : null}
              {positions.map((pos, i) => {
                if (pos.single && pos.single.id === cover?.id) return null;
                if (pos.single)
                  return (
                    <View key={pos.key} style={styles.block}>
                      <Photo
                        img={pos.single}
                        alt={altOf(pos.single, i + 1)}
                        onOpen={() => setViewer(i)}
                        offline={offline}
                      />
                      {pos.single.caption ? (
                        <Text variant="small" tone="secondary">
                          {pos.single.caption}
                        </Text>
                      ) : null}
                    </View>
                  );
                const side = sides[pos.key] ?? 'after';
                const shown = pos.pair![side];
                return (
                  <View key={pos.key} style={styles.block}>
                    <PairToggle
                      value={side}
                      onChange={(v) => setSides((s) => ({ ...s, [pos.key]: v }))}
                    />
                    <Photo
                      key={shown.id}
                      img={shown}
                      alt={altOf(shown, i + 1)}
                      onOpen={() => setViewer(i)}
                      offline={offline}
                    />
                    {shown.caption ? (
                      <Text variant="small" tone="secondary">
                        {shown.caption}
                      </Text>
                    ) : null}
                  </View>
                );
              })}
              <Pressable
                accessibilityRole="link"
                accessibilityLabel={PROJECT.strip(name, p.professional.primary_category.name)}
                onPress={() =>
                  router.push({
                    pathname: '/professionals/[slug]',
                    params: { slug: p.professional.slug, from: SCREEN },
                  })
                }
                style={({ pressed }) => [styles.strip, pressed && styles.stripPressed]}
              >
                <Avatar name={name} size="md" />
                <View style={styles.stripText}>
                  <View style={styles.stripName}>
                    <Text variant="label" numberOfLines={2} style={styles.flexShrink}>
                      {name}
                    </Text>
                    <VerifiedBadge compact />
                    {p.is_sample ? <SampleTag /> : null}
                  </View>
                  <Text variant="small" tone="secondary">
                    {p.professional.primary_category.name}
                  </Text>
                </View>
                <Text variant="label" tone="link">
                  {PROJECT.viewProfile}
                </Text>
                <ChevronRight
                  size={size.iconSm}
                  strokeWidth={size.iconStroke}
                  absoluteStrokeWidth
                  color={color.textTertiary}
                />
              </Pressable>
            </View>
          </>
        )}
      </ScrollView>
      {contact !== 'own' ? (
        <ContactBar
          firstName={first || ' '}
          state={contact}
          onMessage={onMessage}
          loadingReason={PROJECT.loading}
        />
      ) : null}
      {dialogs}
      <ImageViewer
        visible={viewer !== null}
        images={viewerImages}
        index={viewer ?? 0}
        onClose={() => setViewer(null)}
        offline={offline}
        onSave={
          p && flags.boards
            ? (i) => {
                const img = imageAt(i);
                setViewer(null);
                if (img) saver.open({ portfolioImageId: img.id, roomType: p.room_type });
              }
            : undefined
        }
        isSaved={(i) => saver.saved.has(imageAt(i)?.id ?? '')}
        onReport={
          p && !own
            ? (i) => {
                const pos = positions[i];
                const img = pos ? (pos.single ?? pos.pair!.after) : null;
                setViewer(null);
                if (!img) return;
                report({
                  target: {
                    kind: 'portfolio_image',
                    first,
                    caption: img.caption,
                    thumbUri: img.url,
                  },
                  report: { target_type: 'portfolio_image', target_id: img.id },
                  block: { professional_id: p.professional.id },
                });
              }
            : undefined
        }
      />
      <OverflowMenu
        visible={menu}
        title={MENU.more}
        onClose={() => setMenu(false)}
        items={[{ label: MENU.reportProject, icon: Flag, onPress: reportProject }]}
      />
      {safety.sheet}
      {saver.sheet}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.bgPage },
  center: { flex: 1, justifyContent: 'center', paddingHorizontal: size.gutter },
  scroll: { paddingBottom: space[48] },
  column: {
    width: '100%',
    maxWidth: size.readingMax,
    alignSelf: 'center',
    paddingHorizontal: size.gutter,
    paddingTop: space[20],
    gap: space[16],
  },
  cover: { width: '100%', backgroundColor: color.bgSunken },
  fill: { width: '100%', height: '100%' },
  facts: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', rowGap: space[4] },
  factItem: { flexDirection: 'row', alignItems: 'center' },
  rule: {
    width: size.hairline,
    height: space[16],
    backgroundColor: color.borderDefault,
    marginHorizontal: space[8],
  },
  tabular: { fontVariant: ['tabular-nums'] },
  ai: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: space[8],
    paddingVertical: space[4],
    paddingHorizontal: space[12],
    borderRadius: radius.ctl,
    backgroundColor: color.infoBg,
  },
  aiText: { color: color.infoText, flexShrink: 1 },
  block: { gap: space[8], paddingBottom: space[12] },
  photo: {
    width: '100%',
    borderRadius: radius.img,
    overflow: 'hidden',
    backgroundColor: color.bgSunken,
    alignItems: 'center',
    justifyContent: 'center',
  },
  photoFailed: { backgroundColor: color.bgSubtle, padding: space[16] },
  failedText: { textAlign: 'center' },
  strip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[12],
    minHeight: size.row,
    marginTop: space[16],
    paddingVertical: space[12],
    borderTopWidth: size.hairline,
    borderTopColor: color.borderSubtle,
  },
  stripPressed: { backgroundColor: color.bgSubtle },
  stripText: { flex: 1, gap: space[2] },
  stripName: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
  flexShrink: { flexShrink: 1 },
});
