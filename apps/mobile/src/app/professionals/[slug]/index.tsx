import { ProfessionalProfile, type PublicProjectSummary } from '@tatva/contracts';
import { istMonth, profilePhotoOf, ROOM_LABEL } from '@tatva/core';
import { router, useLocalSearchParams } from 'expo-router';
import { Icon, type IconName } from '@tatva/icons/native';
import { useEffect, useRef, useState } from 'react';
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
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { Button } from '@/components/Button';
import { ContactBar, type ContactState } from '@/components/discovery/ContactBar';
import { monogram, PROFILE, repliesIn, firstName as firstOf } from '@/components/discovery/copy';
import { FactsSheet } from '@/components/discovery/FactsSheet';
import { useMessageAction } from '@/components/discovery/MessageAction';
import { OrderingSheet } from '@/components/discovery/OrderingSheet';
import { VerificationRow } from '@/components/discovery/VerificationRow';
import { Avatar, SampleTag, Tag, VerifiedBadge } from '@/components/Display';
import { BottomSheet } from '@/components/Overlays';
import { Bone, Bones } from '@/components/pro/parts';
import { Banner, ErrorState, useOffline } from '@/components/States';
import { AFTER, MENU } from '@/components/safety/copy';
import { OverflowMenu } from '@/components/safety/OverflowMenu';
import { useBlockReport } from '@/components/safety/useBlockReport';
import { Text } from '@/components/Text';
import { track } from '@/lib/analytics';
import { useAuth } from '@/lib/auth';
import { formatDay, formatTime } from '@/lib/dates';
import { discoveryApi, lastOrderingText, peekOf, usePublicRead } from '@/lib/discovery';
import { siteUrl } from '@/lib/links';
import { onSafetyChange } from '@/lib/safety';
import { signInFlow } from '@/lib/sign-in-flow';
import { publicUrl, shareLink } from '@/lib/share';
import { color, elevation, radius, size, space } from '@/theme';

const SCREEN = 'H-32';
/** Areas named before "and n more" (H-32 "Long content"). */
const AREAS_SHOWN = 3;
/** Projects shown before "Show all n projects" (W4). */
const WORK_SHOWN = 6;

function RoundButton({
  icon,
  label,
  onPress,
}: {
  icon: IconName;
  label: string;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={({ pressed }) => [styles.round, pressed && styles.roundPressed]}
    >
      <Icon name={icon} size={size.iconMd} color={color.textPrimary} />
    </Pressable>
  );
}

/** "Kitchen · 8 photos": the profile's project summary carries no locality or year (D-P8-78). */
export function summaryMeta(p: Pick<PublicProjectSummary, 'room_type' | 'image_count'>): string {
  return [p.room_type ? ROOM_LABEL[p.room_type] : null, PROFILE.photos(p.image_count)]
    .filter(Boolean)
    .join(' · ');
}

function ProjectCard({
  project,
  trade,
  compact,
  onPress,
}: {
  project: PublicProjectSummary;
  trade: string;
  compact: boolean;
  onPress: () => void;
}) {
  const [failed, setFailed] = useState(false);
  const uri = !failed ? project.cover?.url : undefined;
  const meta = summaryMeta(project);
  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`${project.title}, ${meta}${project.ai_edited ? `, ${PROFILE.aiShort}` : ''}`}
      onPress={onPress}
      style={({ pressed }) => [
        styles.project,
        compact && styles.projectCompact,
        pressed && styles.pressed,
      ]}
    >
      <View style={[styles.cover43, !uri && styles.coverMark]}>
        {uri ? (
          <Image
            source={{ uri }}
            style={styles.fill}
            onError={() => setFailed(true)}
            accessibilityIgnoresInvertColors
            accessible={false}
          />
        ) : (
          <Text variant="title2" tone="secondary" accessible={false}>
            {monogram(trade)}
          </Text>
        )}
      </View>
      <Text variant={compact ? 'label' : 'title3'} numberOfLines={2}>
        {project.title}
      </Text>
      <Text variant="caption" tone="tertiary" style={styles.tabular}>
        {meta}
      </Text>
      {project.ai_edited ? (
        <Text variant="caption" tone="secondary">
          {PROFILE.aiShort}
        </Text>
      ) : null}
    </Pressable>
  );
}

/**
 * H-32 professional profile (DISCOVERY-012, 013; P8 phase 3.7): work first, then identity, then
 * trust. One bronze action, "Message {first name}", in a sticky bar. Before P9 a guest signs in
 * and comes back here (AUTH-014), a homeowner reads that messaging opens in the next update, and
 * a professional is asked to switch to (or add) a homeowner profile (D-P8-34). The owner sees how
 * homeowners see it, with no bar. A previous slug is replaced by the current one (D-P8-18). Every
 * cause of "not available" reads the same (PROFILE-017).
 */
export default function ProfileScreen() {
  const { slug = '', from } = useLocalSearchParams<{ slug: string; from?: string }>();
  const { state } = useAuth();
  const me = state.kind === 'signed_in' ? state.me : null;
  const offline = useOffline();
  const insets = useSafeAreaInsets();
  const { width } = useWindowDimensions();
  const read = usePublicRead(
    `profile:${slug}`,
    () => discoveryApi.profile(slug, SCREEN),
    ProfessionalProfile,
  );
  const p = read.data;
  const peek = peekOf(slug);
  const [solid, setSolid] = useState(false);
  const [sheet, setSheet] = useState<
    'facts' | 'ordering' | 'areas' | 'switch' | 'add' | 'roles' | null
  >(null);
  const [allWork, setAllWork] = useState(false);
  const [bioOpen, setBioOpen] = useState(false);

  // D-P8-18: the API follows the 301 to the current slug; the route takes it over.
  useEffect(() => {
    if (p && p.slug !== slug)
      router.replace({ pathname: '/professionals/[slug]', params: { slug: p.slug } });
  }, [p, slug]);

  const own =
    !!p && (p.viewer?.is_self === true || (!!me?.professional && me.professional.id === p.id));
  // profile_viewed once, not for the owner (13 §2.2).
  const viewed = useRef<string | null>(null);
  useEffect(() => {
    if (!p || own || viewed.current === p.id || read.fromCache) return;
    viewed.current = p.id;
    track(
      'profile_viewed',
      {
        professional_id: p.id,
        source_screen_id: from && /^[A-Z]{1,3}-\d{2}$/.test(from) ? from : null,
        viewer_role: me?.active_role ?? null,
      },
      SCREEN,
    );
  }, [p, own, from, me?.active_role, read.fromCache]);

  const coverH = (width * 3) / 4;
  const onScroll = (e: NativeSyntheticEvent<NativeScrollEvent>) =>
    setSolid(e.nativeEvent.contentOffset.y > coverH - size.appBar - insets.top);

  const name = p?.display_name ?? peek?.display_name ?? '';
  const first = firstOf(name);
  const shareUrl = p ? publicUrl(p.share_url) : null;
  const { onMessage, dialogs } = useMessageAction(first, `/professionals/${p?.slug ?? slug}`, {
    slug: p?.slug ?? slug ?? null,
    viewer: p ? p.viewer : undefined,
  });
  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));

  // A-22 from the top bar's overflow (SAFETY-001, D-P8-33): a person target, by profile.
  const safety = useBlockReport('H-32');
  const [menu, setMenu] = useState(false);
  const retry = read.retry;
  useEffect(() => onSafetyChange(retry), [retry]);
  const openSafety = () => {
    if (!p) return;
    if (!me) {
      // A guest signs in first and comes back to this profile (AUTH-014, trust-safety 176).
      signInFlow.startGated(AFTER.signIn, `/professionals/${p.slug}`);
      router.push('/sign-in');
      return;
    }
    safety.open({
      target: { kind: 'user', first },
      report: { target_type: 'user', professional_id: p.id },
      block: { professional_id: p.id },
      onDone: retry,
    });
  };

  if (read.status === 'not_found') {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
        <View style={styles.bar}>
          <RoundButton icon="back" label={PROFILE.back} onPress={back} />
        </View>
        <View style={styles.center}>
          <ErrorState
            variant="not-available"
            title={PROFILE.goneTitle}
            message={PROFILE.goneBody}
            action={<Button label={PROFILE.backToDiscover} onPress={() => router.replace('/')} />}
          />
        </View>
      </SafeAreaView>
    );
  }
  if (read.status === 'failed') {
    return (
      <SafeAreaView style={styles.safe} edges={['top', 'bottom', 'left', 'right']}>
        <View style={styles.bar}>
          <RoundButton icon="back" label={PROFILE.back} onPress={back} />
        </View>
        <View style={styles.center}>
          <ErrorState
            variant="page"
            title={PROFILE.failed}
            message={PROFILE.failedBody}
            onRetry={offline ? undefined : read.retry}
          />
        </View>
      </SafeAreaView>
    );
  }

  const contact: ContactState = !p
    ? 'loading'
    : own
      ? 'own'
      : offline
        ? 'offline'
        : p.viewer?.contact_disabled_reason === 'blocked'
          ? 'blocked'
          : p.viewer?.contact_disabled_reason === 'account_restricted'
            ? 'restricted'
            : p.viewer?.contact_disabled_reason === 'declined_wait'
              ? 'waiting'
              : p.viewer?.conversation_id &&
                  (p.viewer.conversation_status === 'new' ||
                    p.viewer.conversation_status === 'active')
                ? 'open'
                : 'ready';
  const cover = p ? (p.cover ?? null) : (peek?.cover ?? null);
  const trade = p?.primary_category.name ?? peek?.primary_category.name ?? '';
  const areas = p?.localities.map((l) => l.name) ?? [];
  const projects = p?.projects ?? [];
  const shown = allWork ? projects : projects.slice(0, WORK_SHOWN);
  const openProject = (id: string) =>
    router.push({
      pathname: '/professionals/[slug]/work/[projectId]',
      params: { slug: p?.slug ?? slug, projectId: id, from: SCREEN },
    });
  const replies = p ? repliesIn(p.first_reply_median_s) : null;

  return (
    <View style={styles.safe}>
      <ScrollView
        onScroll={onScroll}
        scrollEventThrottle={16}
        contentContainerStyle={{ paddingBottom: space[48] }}
      >
        {own ? (
          <View style={[styles.ownBanner, { paddingTop: insets.top + size.appBar }]}>
            <Banner
              tone="info"
              title={PROFILE.ownTitle}
              action={
                <Button
                  label={PROFILE.editProfile}
                  variant="secondary"
                  size="sm"
                  fullWidth={false}
                  onPress={() => router.push('/pro/profile')}
                />
              }
            />
          </View>
        ) : null}
        <View style={[styles.cover, { height: coverH }, !cover && styles.coverMark]}>
          {cover ? (
            <Image
              source={{ uri: cover.url }}
              style={styles.fill}
              accessibilityLabel={cover.alt}
              accessibilityIgnoresInvertColors
            />
          ) : trade ? (
            <Text variant="display" tone="secondary" accessible={false}>
              {monogram(trade)}
            </Text>
          ) : null}
        </View>
        <View style={styles.column}>
          <View style={styles.avatar}>
            {/* MVP-T5: the professional's own approved photo, else initials. */}
            <Avatar
              name={name || ' '}
              uri={p ? (profilePhotoOf(p)?.url ?? null) : null}
              size="lg"
              loading={!name}
            />
          </View>
          {name ? (
            <Text variant="title1" accessibilityRole="header">
              {name}
            </Text>
          ) : null}
          {!p ? (
            <Bones label={PROFILE.loading}>
              <Bone width="55%" height={space[16]} />
              <Bone width="80%" height={space[40]} round />
              <Bone width="70%" height={space[16]} />
              <Bone width="60%" height={space[16]} />
              <Bone width="50%" height={space[16]} />
              <Bone height={coverH * 0.8} />
              <Bone height={coverH * 0.8} />
            </Bones>
          ) : (
            <>
              {p.is_sample ? <SampleTag /> : null}
              {p.business_name ? (
                <Text variant="body" tone="secondary">
                  {p.business_name}
                </Text>
              ) : null}
              {p.viewer?.reported_at ? (
                <Banner
                  tone="info"
                  title={AFTER.reportedProfile(formatDay(p.viewer.reported_at))}
                />
              ) : null}
              <VerificationRow
                checks={p.verification.checks}
                verifiedAt={p.verification.verified_at}
                onPress={() => {
                  track('verification_facts_opened', { professional_id: p.id }, SCREEN);
                  setSheet('facts');
                }}
              />
              <View style={styles.facts}>
                <Text variant="body">{p.categories.map((c) => c.name).join(', ')}</Text>
                {areas.length > 0 ? (
                  <Text variant="body">
                    {PROFILE.worksIn(areas.slice(0, AREAS_SHOWN).join(', '))}
                    {areas.length > AREAS_SHOWN ? (
                      <Text
                        variant="body"
                        tone="link"
                        accessibilityRole="button"
                        onPress={() => setSheet('areas')}
                      >
                        {` ${PROFILE.andMore(areas.length - AREAS_SHOWN)}`}
                      </Text>
                    ) : null}
                  </Text>
                ) : null}
                {p.years_experience !== null ? (
                  <Text variant="body">{PROFILE.years(p.years_experience)}</Text>
                ) : null}
                {p.team_size !== null ? (
                  <Text variant="body">{PROFILE.team(p.team_size)}</Text>
                ) : null}
                {replies ? (
                  <Text variant="small" tone="secondary">
                    {replies}
                  </Text>
                ) : null}
                {(offline || read.fromCache) && read.loadedAt ? (
                  <Text variant="caption" tone="tertiary">
                    {`Last updated ${formatTime(read.loadedAt)}`}
                  </Text>
                ) : null}
              </View>

              <View style={styles.section}>
                <Text variant="title2" accessibilityRole="header">
                  {PROFILE.work}
                </Text>
                {projects.length === 0 ? (
                  <View style={styles.empty}>
                    <Text variant="body" tone="secondary">
                      {PROFILE.noWork(first)}
                    </Text>
                  </View>
                ) : projects.length <= 3 ? (
                  projects.map((pr) => (
                    <ProjectCard
                      key={pr.id}
                      project={pr}
                      trade={trade}
                      compact={false}
                      onPress={() => openProject(pr.id)}
                    />
                  ))
                ) : (
                  <>
                    <ProjectCard
                      project={shown[0]!}
                      trade={trade}
                      compact={false}
                      onPress={() => openProject(shown[0]!.id)}
                    />
                    <View style={styles.grid}>
                      {shown.slice(1).map((pr) => (
                        <View key={pr.id} style={styles.cell}>
                          <ProjectCard
                            project={pr}
                            trade={trade}
                            compact
                            onPress={() => openProject(pr.id)}
                          />
                        </View>
                      ))}
                    </View>
                    {projects.length > WORK_SHOWN && !allWork ? (
                      <Button
                        label={PROFILE.showAllProjects(projects.length)}
                        accessibilityHint={`${projects.length - WORK_SHOWN} more`}
                        variant="tertiary"
                        fullWidth={false}
                        onPress={() => setAllWork(true)}
                      />
                    ) : null}
                  </>
                )}
              </View>

              {p.bio ? (
                <View style={styles.section}>
                  <Text variant="title2" accessibilityRole="header">
                    {PROFILE.about}
                  </Text>
                  <Text variant="bodyLg" numberOfLines={bioOpen ? undefined : 4}>
                    {p.bio}
                  </Text>
                  {!bioOpen && p.bio.length > 160 ? (
                    <Button
                      label={PROFILE.readMore}
                      variant="tertiary"
                      size="sm"
                      fullWidth={false}
                      onPress={() => setBioOpen(true)}
                    />
                  ) : null}
                </View>
              ) : null}
              {p.services.length > 0 ? (
                <View style={styles.section}>
                  <Text variant="title2" accessibilityRole="header">
                    {PROFILE.services}
                  </Text>
                  <View style={styles.tags}>
                    {p.services.map((s) => (
                      <Tag key={s.id} label={s.name} />
                    ))}
                  </View>
                </View>
              ) : null}
            </>
          )}
        </View>
      </ScrollView>

      <View
        style={[styles.top, { paddingTop: insets.top }, (solid || own) && styles.topSolid]}
        pointerEvents="box-none"
      >
        <View style={styles.bar}>
          <RoundButton icon="back" label={PROFILE.back} onPress={back} />
          {(solid || own) && name ? (
            <View style={styles.barTitle} accessible accessibilityLabel={`${name}, verified`}>
              <Text variant="title3" numberOfLines={1} style={styles.flexShrink}>
                {name}
              </Text>
              <VerifiedBadge compact />
            </View>
          ) : (
            <View style={styles.flex} />
          )}
          {shareUrl ? (
            <RoundButton
              icon="share"
              label={PROFILE.share}
              onPress={() => void shareLink(name, shareUrl).catch(() => undefined)}
            />
          ) : null}
          {/* H4: never on one's own profile (H5, trust-safety 175). */}
          {p && !own ? (
            <RoundButton icon="more-vertical" label={MENU.more} onPress={() => setMenu(true)} />
          ) : null}
        </View>
      </View>

      {contact !== 'own' && (p || peek) ? (
        <ContactBar
          firstName={first}
          state={contact}
          onMessage={onMessage}
          loadingReason={PROFILE.loading}
          waitDate={p?.viewer?.reenquiry_after ? formatDay(p.viewer.reenquiry_after) : undefined}
        />
      ) : null}

      {dialogs}
      <OverflowMenu
        visible={menu}
        title={MENU.more}
        onClose={() => setMenu(false)}
        items={[{ label: MENU.blockOrReport, icon: 'report', onPress: openSafety }]}
      />
      {safety.sheet}
      {p ? (
        <>
          <FactsSheet
            visible={sheet === 'facts'}
            onClose={() => setSheet(null)}
            firstName={first}
            checks={p.verification.checks}
            verifiedAt={p.verification.verified_at}
            verifiedMonth={istMonth(p.verification.verified_at)}
            onOrdering={() => setSheet('ordering')}
            onHowItWorks={() => void Linking.openURL(siteUrl('/trust')).catch(() => undefined)}
            offline={offline}
          />
          <OrderingSheet
            visible={sheet === 'ordering'}
            onClose={() => setSheet(null)}
            text={lastOrderingText()}
          />
          <BottomSheet
            visible={sheet === 'areas'}
            onClose={() => setSheet(null)}
            title={PROFILE.areasTitle}
          >
            {areas.map((a) => (
              <Text key={a} variant="body" style={styles.areaRow}>
                {a}
              </Text>
            ))}
          </BottomSheet>
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.bgPage },
  center: { flex: 1, justifyContent: 'center', paddingHorizontal: size.gutter },
  cover: {
    width: '100%',
    backgroundColor: color.bgSunken,
    alignItems: 'center',
    justifyContent: 'center',
  },
  coverMark: { backgroundColor: color.bgSubtle },
  fill: { width: '100%', height: '100%' },
  column: {
    width: '100%',
    maxWidth: size.readingMax,
    alignSelf: 'center',
    paddingHorizontal: size.gutter,
    gap: space[12],
  },
  avatar: { marginTop: -size.avatar.lg / 2 },
  ownBanner: { paddingHorizontal: size.gutter, paddingBottom: space[12] },
  facts: { gap: space[4] },
  section: { gap: space[16], paddingTop: space[40] - space[12] },
  empty: { padding: space[20], borderRadius: radius.tile, backgroundColor: color.bgSubtle },
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: space[12] },
  cell: { width: '47%', flexGrow: 1 },
  tags: { flexDirection: 'row', flexWrap: 'wrap', gap: space[8] },
  project: { gap: space[8] },
  projectCompact: { gap: space[4] },
  pressed: { transform: [{ scale: 0.98 }] },
  cover43: {
    width: '100%',
    aspectRatio: 4 / 3,
    borderRadius: radius.img,
    overflow: 'hidden',
    backgroundColor: color.bgSunken,
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabular: { fontVariant: ['tabular-nums'] },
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
  barTitle: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: space[8] },
  flex: { flex: 1 },
  flexShrink: { flexShrink: 1 },
  round: {
    width: size.target,
    height: size.target,
    borderRadius: radius.ctl,
    backgroundColor: color.surfaceRaised,
    alignItems: 'center',
    justifyContent: 'center',
    ...elevation.soft,
  },
  roundPressed: { backgroundColor: color.bgSubtle },
  areaRow: { paddingVertical: space[12] },
});
