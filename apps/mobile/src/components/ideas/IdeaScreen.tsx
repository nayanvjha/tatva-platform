import {
  PortfolioProjectPublic,
  ProfessionalProfile,
  type IdeaDetail,
  type PublicProjectImage,
} from '@tatva/contracts';
import { istMonth, ROOM_LABEL } from '@tatva/core';
import { router } from 'expo-router';
import {
  ArrowRight,
  ChevronLeft,
  EllipsisVertical,
  Flag,
  ImageOff,
  Info,
  X,
} from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import {
  Image,
  Linking,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type TextLayoutEventData,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { ApiError, NetworkError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { boardsApi, useAppFlags } from '@/lib/boards';
import { formatDay } from '@/lib/dates';
import { discoveryApi, lastOrderingText, usePublicRead } from '@/lib/discovery';
import { ideasApi, tileUri } from '@/lib/ideas';
import { siteUrl } from '@/lib/links';
import { onSafetyChange } from '@/lib/safety';
import { signInFlow } from '@/lib/sign-in-flow';
import { color, radius, size, space } from '@/theme';
import { AppBar } from '../AppBar';
import { Button } from '../Button';
import { COPY } from '../canvas/copy';
import { clampAspect } from '../canvas/masonry-layout';
import { decodeThumbhashToDataUri } from '../canvas/placeholder';
import { useSaveToBoard } from '../canvas/SaveToBoard';
import { CONTACT } from '../discovery/copy';
import { FactsSheet } from '../discovery/FactsSheet';
import { useMessageAction } from '../discovery/MessageAction';
import { OrderingSheet } from '../discovery/OrderingSheet';
import { PairToggle, type PairSide } from '../discovery/PairToggle';
import { positionsOf } from '../discovery/ProjectScreen';
import { ListRow, StatusPill, Tag } from '../Display';
import { IconButton } from '../IconButton';
import { ImageViewer, type ViewerImage } from '../ImageViewer';
import { CONTACT_P9 } from '../messaging/copy';
import { AFTER, MENU } from '../safety/copy';
import { useBlockReport, type BlockReportRequest } from '../safety/useBlockReport';
import { BottomSheet } from '../Overlays';
import { Banner, ErrorState, Skeleton, useOffline } from '../States';
import { Text } from '../Text';
import { IDEAS } from './copy';
import { DETAIL } from './detail-copy';
import { IdeaActionBar } from './IdeaActionBar';
import { IdeaStrip, type StripItem } from './IdeaStrips';
import { MakerCard } from './MakerCard';
import { RelatedRail } from './RelatedRail';
import { AdaptToRoom } from '@/components/design/AdaptToRoom';
import { track } from '@/lib/analytics';

const SCREEN = 'C-02';
/** Photos on the "More from this project" strip before "See the whole project". */
const STRIP_MAX = 12;
/** A description that runs past five lines folds there with "Read more" (spec 60.2). */
const DESC_LINES = 5;
/** From the third nested idea the AppBar offers "Canvas" (C-02 Long title, third nested idea). */
const CANVAS_DEPTH = 3;

type Load =
  | { kind: 'loading' }
  | { kind: 'ready'; idea: IdeaDetail }
  | { kind: 'gone' }
  | { kind: 'failed'; offline: boolean };

/** Where the find link leads: H-31 prefilled with the trade and the area. */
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
 * C-02 Idea detail (MB-4, prompt 60 C-02; canvas polish against tatva-canvas C-02): the photo
 * full bleed under an on-image AppBar (back, overflow) with its "3 of 9" counter on a scrim and the
 * Before and After toggle for a pair; the bar turns solid with the project title once the photo
 * scrolls away. Tapping the photo opens the viewer on the project's photos. Then the title, the
 * fact tags (room, style, trade, area, year), the caption, the professional's description, the
 * maker card with the verified line to H-33, "Find {trade} professionals in {area}", "More from
 * this project", "More from {first}" and related ideas in the masonry (no colours, D-A2-16). Save and
 * "Message {first}" sit in a sticky bar. The project (description, year, photos, the viewer's
 * report) and the profile (business, checks, other projects, contact state) are separate public
 * reads; each block waits for its own read and is left out when it fails. Anything not eligible,
 * unknown or blocked reads the same "This idea is no longer available on Tatva.", with no reason,
 * maker or project named. `depth` counts the nested ideas opened from related ideas.
 */
export function IdeaScreen({ id, depth = 1 }: { id: string; depth?: number }) {
  const offline = useOffline();
  const flags = useAppFlags();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const { state } = useAuth();
  const me = state.kind === 'signed_in' ? state.me : null;
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [viewerAt, setViewerAt] = useState<number | null>(null);
  const [solid, setSolid] = useState(false);
  const [menu, setMenu] = useState(false);
  const [sheet, setSheet] = useState<'facts' | 'ordering' | null>(null);
  /** The pair side shown on the photo; null is the side this idea is. */
  const [side, setSide] = useState<PairSide | null>(null);
  const seq = useRef(0);
  const saver = useSaveToBoard(`/ideas/${id}`, { toastAction: 'see_board' });
  const idea = load.kind === 'ready' ? load.idea : null;
  const pro = idea?.professional ?? null;
  const first = pro?.display_name.split(' ')[0] ?? '';

  const project = usePublicRead(
    idea ? `project:${idea.project_id}` : null,
    () => discoveryApi.project(idea!.project_id, SCREEN),
    PortfolioProjectPublic,
  );
  const profile = usePublicRead(
    pro ? `profile:${pro.slug}` : null,
    () => discoveryApi.profile(pro!.slug, SCREEN),
    ProfessionalProfile,
  );
  const proj = project.data;

  // Save reads "Saved" from the start for a photo already on a board: one saved-in read for this
  // idea. Once the sheet has been opened the saver knows (it reads saved-in itself), so it wins.
  const [seeded, setSeeded] = useState(false);
  const [saveOpened, setSaveOpened] = useState(false);
  const signedIn = !!me;
  useEffect(() => {
    if (!flags.boards || !signedIn) return;
    let active = true;
    boardsApi.savedIn(id).then(
      (r) => {
        if (active) setSeeded(r.board_ids.length > 0);
      },
      () => undefined,
    );
    return () => {
      active = false;
    };
  }, [id, flags.boards, signedIn]);
  const prof = profile.data;

  const message = useMessageAction(first, `/ideas/${id}`, {
    slug: pro?.slug ?? null,
    viewer: prof ? prof.viewer : undefined,
    ideaId: id,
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

  // A report or block anywhere refreshes what this screen shows (a block makes the idea go).
  const retryProject = project.retry;
  const retryProfile = profile.retry;
  const refresh = useCallback(() => {
    reload();
    retryProject();
    retryProfile();
  }, [reload, retryProject, retryProfile]);
  useEffect(() => onSafetyChange(refresh), [refresh]);

  const own =
    !!pro &&
    (prof?.viewer?.is_self === true ||
      proj?.viewer?.is_self === true ||
      me?.professional?.id === pro.id);

  // A-22 from the overflow and the viewer (SAFETY-001): never on one's own idea.
  const safety = useBlockReport(SCREEN);
  const report = (request: BlockReportRequest) => {
    if (!me) {
      // A guest signs in first and comes back to this idea (AUTH-014, trust-safety 176).
      signInFlow.startGated(AFTER.signIn, `/ideas/${id}`);
      router.push('/sign-in');
      return;
    }
    safety.open({ ...request, onDone: refresh });
  };
  const reportImage = (img: { id: string; caption: string | null; uri: string }) => {
    if (!pro) return;
    report({
      target: { kind: 'portfolio_image', first, caption: img.caption, thumbUri: img.uri },
      report: { target_type: 'portfolio_image', target_id: img.id },
      block: { professional_id: pro.id },
    });
  };
  const reportProject = () => {
    if (!idea || !pro) return;
    report({
      target: {
        kind: 'portfolio_project',
        first,
        title: idea.project_title,
        thumbUri: tileUri(idea.image),
      },
      report: { target_type: 'portfolio_project', target_id: idea.project_id },
      block: { professional_id: pro.id },
    });
  };

  // The project's photos in order, a pair as one position (as on H-34).
  const positions = useMemo(() => (proj ? positionsOf(proj.images) : []), [proj]);
  const here = idea
    ? positions.findIndex(
        (p) =>
          p.single?.id === idea.id || p.pair?.before.id === idea.id || p.pair?.after.id === idea.id,
      )
    : -1;
  const imageAt = (i: number): PublicProjectImage | null => {
    const p = positions[i];
    return p ? (p.single ?? p.pair!.after) : null;
  };
  const altOf = (img: PublicProjectImage, n: number) =>
    img.caption ?? DETAIL.photoOf(n, positions.length, idea?.project_title ?? '');
  const viewerImages: ViewerImage[] =
    idea && here >= 0
      ? positions.map((p, i) => {
          const img = p.single ?? p.pair!.after;
          const side = (x: PublicProjectImage) => ({
            uri: x.url,
            alt: altOf(x, i + 1),
            caption: x.caption,
          });
          return {
            key: p.key,
            uri: img.url,
            alt: altOf(img, i + 1),
            caption: img.caption,
            ...(p.pair ? { pair: { before: side(p.pair.before), after: side(p.pair.after) } } : {}),
          };
        })
      : idea
        ? [
            {
              key: idea.id,
              uri: idea.image.w800 ?? idea.image.display,
              caption: idea.caption,
              alt: idea.image.alt,
            },
          ]
        : [];
  const viewerImage = (i: number) =>
    here >= 0
      ? imageAt(i)
      : idea
        ? { id: idea.id, caption: idea.caption, url: tileUri(idea.image) }
        : null;

  const back = () => (router.canGoBack() ? router.back() : router.replace('/canvas'));
  const toCanvas = () => router.navigate('/canvas');

  if (load.kind === 'gone') {
    // C-02 Not available: the reason is never shown, and no cached title, maker or photo.
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
        <AppBar variant="back" title="" onBack={back} />
        <View style={styles.gone} testID="idea-unavailable">
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            <ImageOff
              size={size.iconLg}
              strokeWidth={size.iconStroke}
              absoluteStrokeWidth
              color={color.textSecondary}
            />
          </View>
          <Text variant="title2" accessibilityRole="header" style={styles.center}>
            {DETAIL.unavailableTitle}
          </Text>
          <Button label={DETAIL.backToCanvas} fullWidth={false} onPress={toCanvas} />
        </View>
      </SafeAreaView>
    );
  }

  if (load.kind === 'failed') {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
        <AppBar variant="back" title="" onBack={back} />
        <View style={styles.pad}>
          <ErrorState
            title={DETAIL.loadFailedTitle}
            message={load.offline ? IDEAS.offline : DETAIL.loadFailedLine}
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
      </SafeAreaView>
    );
  }

  if (!idea || !pro) {
    // C-02 Loading: the photo's place, title, tags and maker as skeletons, and the action bar
    // already in place with both actions waiting (the feed hands over nothing to draw sooner).
    return (
      <View style={styles.safe}>
        <SafeAreaView edges={['top', 'left', 'right']}>
          <AppBar variant="back" title="" onBack={back} />
        </SafeAreaView>
        <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
          <View style={[styles.hero, { height: width / clampAspect(4, 3) }]} />
          <View style={styles.column} testID="idea-loading">
            <Skeleton lines={2} />
            <Skeleton preset="row" />
            <Skeleton lines={3} />
          </View>
        </ScrollView>
        <IdeaActionBar
          first={first}
          onSave={flags.boards ? () => undefined : undefined}
          saved={false}
          onMessage={() => undefined}
          own={false}
          offline={offline}
          waiting="idea"
        />
      </View>
    );
  }

  const aspect = clampAspect(idea.image.width ?? 4, idea.image.height ?? 3);
  const heroH = width / aspect;
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) =>
    setSolid(e.nativeEvent.contentOffset.y > heroH - size.appBar - insets.top);

  // A before and after pair is one position: the other side comes from the project's photos.
  const ownSide: PairSide | null = idea.pair ? idea.pair.role : null;
  const shownSide = side ?? ownSide;
  const pairWith = idea.pair
    ? (proj?.images.find((x) => x.id === idea.pair!.with_image_id) ?? null)
    : null;
  const other = pairWith && shownSide !== ownSide ? pairWith : null;
  const caption = other ? other.caption : idea.caption;

  const trade = idea.category.name;
  const area = idea.locality?.name ?? proj?.locality?.name ?? null;
  const tags = [
    ...(idea.room_type ? [ROOM_LABEL[idea.room_type]] : []),
    ...idea.styles.map((s) => s.name),
    trade,
    ...(area ? [area] : []),
    ...(proj?.year ? [String(proj.year)] : []),
  ];

  const viewer = prof?.viewer ?? null;
  const messageReason =
    viewer?.contact_disabled_reason === 'blocked'
      ? AFTER.cantContact
      : viewer?.contact_disabled_reason === 'account_restricted'
        ? CONTACT.restricted
        : viewer?.contact_disabled_reason === 'declined_wait' && viewer.reenquiry_after
          ? CONTACT_P9.waiting(first, formatDay(viewer.reenquiry_after))
          : undefined;

  const projectHref = `/professionals/${pro.slug}/work/${idea.project_id}`;
  const projectStrip: StripItem[] = positions
    .map((p, i) => ({ p, i }))
    .filter(({ i }) => i !== here)
    .slice(0, STRIP_MAX)
    .map(({ p, i }) => {
      const img = p.single ?? p.pair!.after;
      return {
        key: p.key,
        uri: img.url,
        label: altOf(img, i + 1),
        onPress: () => setViewerAt(i),
      };
    });
  const makerStrip: StripItem[] = (prof?.projects ?? [])
    .filter((p) => p.id !== idea.project_id)
    .map((p) => ({
      key: p.id,
      uri: p.cover?.url ?? null,
      label: p.title,
      title: p.title,
      onPress: () =>
        router.push({
          pathname: '/professionals/[slug]/work/[projectId]',
          params: { slug: pro.slug, projectId: p.id, from: SCREEN },
        }),
    }));

  return (
    <View style={styles.safe}>
      <ScrollView
        testID="idea-scroll"
        style={styles.scroll}
        onScroll={onScroll}
        scrollEventThrottle={16}
        contentContainerStyle={styles.content}
      >
        <Hero
          idea={idea}
          height={heroH}
          other={other}
          side={pairWith && ownSide ? (shownSide ?? ownSide) : null}
          offline={offline}
          onOpen={() => setViewerAt(here >= 0 ? here : 0)}
          pair={
            pairWith && ownSide ? (
              <PairToggle value={shownSide ?? ownSide} onChange={setSide} tone="viewer" />
            ) : null
          }
        />
        <View style={styles.column}>
          {proj?.viewer?.reported_at ? (
            <Banner tone="info" title={AFTER.reportedProject(formatDay(proj.viewer.reported_at))} />
          ) : null}
          <Text variant="title1" accessibilityRole="header">
            {idea.project_title}
          </Text>
          <View style={styles.tags} testID="idea-tags" accessibilityLabel={DETAIL.aboutProject}>
            {tags.map((t) => (
              <Tag key={t} label={t} />
            ))}
          </View>
          {proj?.ai_edited ? (
            <View style={styles.start}>
              <StatusPill tone="info" icon={Info} label={DETAIL.aiDeclared} />
            </View>
          ) : null}
          {caption ? (
            <Text variant="small" tone="tertiary">
              {caption}
            </Text>
          ) : null}
          {proj?.description ? (
            <Description key={proj.description} text={proj.description} />
          ) : null}

          <View style={styles.maker}>
            <MakerCard
              name={pro.display_name}
              business={prof?.business_name ?? null}
              trade={prof?.primary_category.name ?? trade}
              sample={idea.is_sample}
              checks={prof?.verification.checks ?? null}
              verifiedAt={prof?.verification.verified_at ?? null}
              onFacts={
                prof
                  ? () => {
                      track('verification_facts_opened', { professional_id: pro.id }, SCREEN);
                      setSheet('facts');
                    }
                  : undefined
              }
              onProfile={() => router.push(`/professionals/${pro.slug}`)}
            />
          </View>
          <Pressable
            accessibilityRole="link"
            onPress={() => router.push(similarHref(idea))}
            style={({ pressed }) => [styles.find, pressed && styles.pressed]}
          >
            <Text variant="body" tone="link" style={styles.flexShrink}>
              {DETAIL.find(trade, area)}
            </Text>
            <ArrowRight
              size={size.iconMd}
              strokeWidth={size.iconStroke}
              absoluteStrokeWidth
              color={color.textLink}
            />
          </Pressable>

          <IdeaStrip
            title={DETAIL.fromProject}
            testID="idea-project-strip"
            items={projectStrip}
            trailing={
              <Pressable
                accessibilityRole="link"
                accessibilityLabel={DETAIL.seeProject}
                onPress={() => router.push(projectHref)}
                hitSlop={space[12]}
              >
                <Text variant="caption" tone="link">
                  {DETAIL.projectMore(positions.length - 1)}
                </Text>
              </Pressable>
            }
          />
          <IdeaStrip title={DETAIL.fromMaker(first)} testID="idea-maker-strip" items={makerStrip} />
        </View>
        <AdaptToRoom ideaId={idea.id} own={own} />
        <RelatedRail id={idea.id} depth={depth} />
      </ScrollView>

      <View
        style={[styles.top, { paddingTop: insets.top }, solid && styles.topSolid]}
        pointerEvents="box-none"
      >
        <View style={styles.bar} pointerEvents="box-none">
          <IconButton
            icon={ChevronLeft}
            label={DETAIL.back}
            variant="on-image"
            iconSize={size.iconMd}
            onPress={back}
          />
          {depth >= CANVAS_DEPTH ? (
            <Button
              label={DETAIL.canvas}
              variant="tertiary"
              size="sm"
              fullWidth={false}
              onPress={toCanvas}
            />
          ) : null}
          <View style={styles.flex}>
            {solid ? (
              <Text variant="title3" numberOfLines={1}>
                {idea.project_title}
              </Text>
            ) : null}
          </View>
          {/* No report items on one's own idea (C-02 P3), so no overflow at all. */}
          {own ? null : (
            <IconButton
              icon={EllipsisVertical}
              label={MENU.more}
              variant="on-image"
              iconSize={size.iconMd}
              onPress={() => setMenu(true)}
            />
          )}
        </View>
      </View>

      <IdeaActionBar
        first={first}
        onSave={
          flags.boards
            ? () => {
                setSaveOpened(true);
                saver.open({
                  portfolioImageId: idea.id,
                  roomType: idea.room_type,
                  imageUrl: tileUri(idea.image),
                });
              }
            : undefined
        }
        saved={saver.saved.has(idea.id) || (!saveOpened && seeded)}
        onMessage={message.onMessage}
        own={own}
        offline={offline}
        messageReason={messageReason}
        // Message needs the maker block (identity and thread state) before it can be used.
        waiting={!prof && profile.status === 'loading' ? 'maker' : undefined}
      />

      <ImageViewer
        visible={viewerAt !== null}
        images={viewerImages}
        index={viewerAt ?? 0}
        offline={offline}
        onClose={() => setViewerAt(null)}
        onSave={
          flags.boards
            ? (i) => {
                const img = viewerImage(i);
                setViewerAt(null);
                if (img) saver.open({ portfolioImageId: img.id, roomType: idea.room_type });
              }
            : undefined
        }
        isSaved={(i) => saver.saved.has(viewerImage(i)?.id ?? '')}
        onReport={
          own
            ? undefined
            : (i) => {
                const img = viewerImage(i);
                setViewerAt(null);
                if (img) reportImage({ id: img.id, caption: img.caption, uri: img.url });
              }
        }
      />
      {/* C-02 Overflow menu: the two report items with no visible title (the frame's menu has
          none); "More options" stays the sheet's accessible name. */}
      <BottomSheet
        visible={menu}
        title={MENU.more}
        onClose={() => setMenu(false)}
        header={
          <View style={styles.menuHead}>
            <IconButton icon={X} label="Close" onPress={() => setMenu(false)} />
          </View>
        }
      >
        <View>
          <ListRow
            title={MENU.reportPhoto}
            icon={Flag}
            onPress={() => {
              setMenu(false);
              reportImage({ id: idea.id, caption: idea.caption, uri: tileUri(idea.image) });
            }}
          />
          <ListRow
            title={MENU.reportProject}
            icon={Flag}
            onPress={() => {
              setMenu(false);
              reportProject();
            }}
          />
        </View>
      </BottomSheet>
      {prof ? (
        <>
          <FactsSheet
            visible={sheet === 'facts'}
            onClose={() => setSheet(null)}
            firstName={first}
            checks={prof.verification.checks}
            verifiedAt={prof.verification.verified_at}
            verifiedMonth={istMonth(prof.verification.verified_at)}
            onOrdering={() => setSheet('ordering')}
            onHowItWorks={() => void Linking.openURL(siteUrl('/trust')).catch(() => undefined)}
            offline={offline}
          />
          <OrderingSheet
            visible={sheet === 'ordering'}
            onClose={() => setSheet(null)}
            text={lastOrderingText()}
          />
        </>
      ) : null}
      {safety.sheet}
      {saver.sheet}
      {message.dialogs}
    </View>
  );
}

/**
 * The photo full bleed at its aspect clamped to 3:4 to 4:3 (thumbhash first, no layout shift),
 * the counter bottom right on a scrim and, for a before and after pair, the toggle bottom left.
 * A failed photo reads "Tap to try again" on sunken ground while the facts and actions keep
 * working.
 */
function Hero({
  idea,
  height,
  other,
  pair,
  side,
  onOpen,
  offline,
}: {
  idea: IdeaDetail;
  height: number;
  /** The other side of a pair while it is shown; null shows this idea's own photo. */
  other: PublicProjectImage | null;
  /** The pair side on the photo, spoken first ("After: ..."); null when it is not a pair. */
  side: PairSide | null;
  pair: ReactNode;
  onOpen: () => void;
  offline: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const blur = useMemo(
    () => decodeThumbhashToDataUri(idea.image.placeholder_hash),
    [idea.image.placeholder_hash],
  );
  const uri = other ? other.url : tileUri(idea.image, { tablet: true });
  const base = other
    ? (other.caption ?? other.alt)
    : side
      ? (idea.caption ?? idea.image.alt)
      : idea.image.alt;
  const alt = side ? DETAIL.pairAlt(side, base) : base;
  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel={failed ? COPY['C01.imageFailed'] : alt}
      accessibilityHint={failed ? undefined : DETAIL.openPhoto}
      onPress={() => {
        if (!failed) onOpen();
        else if (!offline) {
          setFailed(false);
          setAttempt((a) => a + 1);
        }
      }}
      style={[styles.hero, { height }]}
    >
      {failed ? (
        <View style={styles.failed}>
          <ImageOff
            size={size.iconLg}
            strokeWidth={size.iconStroke}
            absoluteStrokeWidth
            color={color.textTertiary}
          />
          <Text variant="small" tone="secondary">
            {COPY['C01.imageFailed']}
          </Text>
        </View>
      ) : (
        <>
          {blur && !other ? (
            <Image source={{ uri: blur }} style={StyleSheet.absoluteFill} accessible={false} />
          ) : null}
          <Image
            key={`${uri}#${attempt}`}
            source={{ uri }}
            style={StyleSheet.absoluteFill}
            onError={() => setFailed(true)}
            accessibilityIgnoresInvertColors
            accessible={false}
            testID="idea-hero"
          />
        </>
      )}
      {pair ? <View style={styles.pair}>{pair}</View> : null}
      <View
        style={styles.counter}
        accessible
        accessibilityLabel={DETAIL.counterLabel(idea.position.index, idea.position.count)}
      >
        <Text variant="caption" style={styles.counterText} numberOfLines={1}>
          {DETAIL.counter(idea.position.index, idea.position.count)}
        </Text>
      </View>
    </Pressable>
  );
}

/**
 * The professional's description in body-lg. It is laid out in full first; when it runs past five
 * lines it folds there with "Read more" (spec 60.2). A short one shows in full with no link.
 */
function Description({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const [long, setLong] = useState(false);
  const onLayout = (e: NativeSyntheticEvent<TextLayoutEventData>) => {
    if (!long && e.nativeEvent.lines.length > DESC_LINES) setLong(true);
  };
  return (
    <View style={styles.desc}>
      <Text
        variant="bodyLg"
        tone="secondary"
        testID="idea-description"
        numberOfLines={long && !open ? DESC_LINES : undefined}
        onTextLayout={long ? undefined : onLayout}
      >
        {text}
      </Text>
      {long && !open ? (
        <Button
          label={DETAIL.readMore}
          variant="tertiary"
          size="sm"
          fullWidth={false}
          onPress={() => setOpen(true)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.bgPage },
  scroll: { flex: 1 },
  content: { paddingBottom: space[32] },
  pad: { paddingHorizontal: size.gutter, paddingTop: space[16], gap: space[12] },
  hero: { width: '100%', backgroundColor: color.bgSunken, overflow: 'hidden' },
  failed: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: space[8] },
  counter: {
    position: 'absolute',
    right: space[12],
    bottom: space[12],
    backgroundColor: color.scrim,
    borderRadius: radius.ctl,
    paddingHorizontal: space[12],
    paddingVertical: space[4],
  },
  counterText: { color: color.viewerText, fontVariant: ['tabular-nums'] },
  // The toggle sits bottom left on the photo (C-02 Pair).
  pair: { position: 'absolute', left: space[12], bottom: space[12] },
  column: {
    width: '100%',
    maxWidth: size.readingMax,
    alignSelf: 'center',
    paddingHorizontal: size.gutter,
    paddingTop: space[20],
    gap: space[12],
  },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8], marginBottom: space[4] },
  start: { alignItems: 'flex-start' },
  desc: { gap: space[4], alignItems: 'flex-start' },
  maker: { paddingTop: space[12] },
  find: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[8],
    minHeight: size.target,
  },
  pressed: { opacity: 0.7 },
  flex: { flex: 1 },
  flexShrink: { flexShrink: 1 },
  gone: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: space[16],
    paddingHorizontal: size.gutter,
  },
  center: { textAlign: 'center' },
  menuHead: { flexDirection: 'row', justifyContent: 'flex-end', paddingHorizontal: space[8] },
  top: { position: 'absolute', top: 0, left: 0, right: 0 },
  topSolid: {
    backgroundColor: color.bgPage,
    borderBottomWidth: size.hairline,
    borderBottomColor: color.borderSubtle,
  },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[8],
    minHeight: size.appBar,
    paddingHorizontal: space[12],
  },
});
