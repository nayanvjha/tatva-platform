import {
  Me,
  ProfessionalUpdateResult,
  type ProfessionalSelf,
  type PublicVerification,
} from '@tatva/contracts';
import { istMonth } from '@tatva/core';
import type { Href } from 'expo-router';
import { router, useFocusEffect } from 'expo-router';
import {
  Ban,
  CircleAlert,
  CircleX,
  Clock,
  EyeOff,
  Image as ImageIcon,
  Info,
  MapPin,
  Share2,
  ShieldCheck,
} from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { Linking, StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Avatar, Tag, VerifiedBadge } from '@/components/Display';
import { FactsSheet, type FactsState } from '@/components/discovery/FactsSheet';
import { OrderingSheet } from '@/components/discovery/OrderingSheet';
import { Row, Stack } from '@/components/Layout';
import { Dialog, useToast } from '@/components/Overlays';
import { PublicPortfolioCard } from '@/components/PortfolioCard';
import { Bone, Bones, DashedBox, FinishList, LinkAction } from '@/components/pro/parts';
import { ProScreen } from '@/components/pro/ProScreen';
import { ProgressSteps } from '@/components/ProgressSteps';
import { Banner, ErrorState, useOffline } from '@/components/States';
import { Text } from '@/components/Text';
import { DOC_LABEL } from '@/components/verification/copy';
import { VerificationChip } from '@/components/verification/VerificationChip';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useCopyLink } from '@/lib/copy-link';
import { formatDay } from '@/lib/dates';
import { discoveryApi, lastOrderingText } from '@/lib/discovery';
import { messageFor } from '@/lib/errors';
import { siteUrl } from '@/lib/links';
import { projectMeta } from '@/lib/portfolio';
import { shortDate, shownCategories, useProfessionalRole } from '@/lib/pro-onboarding';
import {
  cachedProfessional,
  MISSING_LABEL,
  MISSING_LATER,
  MISSING_ORDER,
  useProfessional,
} from '@/lib/professional';
import { publicUrl, shareLink } from '@/lib/share';
import { ownerReasonText, reasonClause, useVerificationDashboard } from '@/lib/verification';
import { trackProStep } from '@/lib/onboarding-events';
import { color, radius, size, space } from '@/theme';

/** Total seeded Gurugram localities; holding them all reads "All of Gurugram" (P-07 long content). */
const ALL_LOCALITIES = 26;

const P07_ROUTE: Partial<Record<string, Href>> = {
  business_name: '/pro/profile',
  bio: '/pro/profile',
  primary_category: '/onboarding/pro/category?from=preview',
  services: '/onboarding/pro/services?from=preview',
  localities: '/onboarding/pro/area?from=preview',
};

/** "Open portfolio": P-05 while onboarding, the Portfolio tab (P-13) after (addendum C1). */
export const portfolioHref = (onboarding: boolean): Href =>
  onboarding ? '/onboarding/pro/portfolio' : '/portfolio';

/** The pro-profile sheet's Work section words. */
export const P07_WORK = {
  empty: 'Your first project will appear here once it is published',
  publishFirst: 'Publish your first project',
  drafts: (n: number) =>
    n === 1
      ? '1 draft is not shown. Homeowners see published projects only.'
      : `${n} drafts are not shown. Homeowners see published projects only.`,
  held: (n: number) =>
    n === 1 ? '1 project is held for review.' : `${n} projects are held for review.`,
} as const;

/** Published projects that homeowners would see, newest first as the API orders them. */
export const workProjects = (pro: Pick<ProfessionalSelf, 'own_projects'>) =>
  pro.own_projects.filter((p) => p.status === 'published' && !p.moderation_hidden);

const timeOf = (at: number) =>
  new Intl.DateTimeFormat('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  })
    .format(new Date(at))
    .toLowerCase();

/**
 * P-07 Profile preview (pro-profile sheet): the profile as H-32 renders it for a homeowner, under
 * a pinned frame that says who can see it today. Onboarding chrome ("Step 7 of 7: Preview", no
 * tab bar) until onboarding is complete. The frame follows the verification state (pro-profile
 * P-07 frames): not started, in review, needs more, not approved, verified ("This is your public
 * profile", the VerifiedBadge, and "View public page" to H-32) and suspended, each with its one
 * way to P-06 or P-11. Verified and past onboarding, the one primary is "Share profile" (the
 * system share sheet, with "Copy link" and its Toasts as the fallback) beside "Edit profile", the
 * AppBar carries the same share, and the VerifiedBadge opens H-33 as a homeowner sees it.
 */
export default function PreviewStep() {
  const toast = useToast();
  const offline = useOffline();
  const role = useProfessionalRole();
  const { setMe } = useAuth();
  const { pro: live, error, errorCode, reload, refresh, loading } = useProfessional();
  const { dash, refresh: refreshDash } = useVerificationDashboard();
  const [finishing, setFinishing] = useState(false);
  const copyLink = useCopyLink();
  const [sheet, setSheet] = useState<'facts' | 'ordering' | null>(null);
  const [facts, setFacts] = useState<{ state: FactsState; data: PublicVerification | null }>({
    state: 'loading',
    data: null,
  });
  useFocusEffect(
    useCallback(() => {
      refresh();
      refreshDash();
    }, [refresh, refreshDash]),
  );

  // Only a connection failure falls back to this session's last read; a server error never shows
  // older data (pro-profile "Load failed").
  const cache = error && !errorCode ? cachedProfessional() : null;
  const pro = live ?? cache?.pro ?? null;
  const stale = !live && !!cache;
  const onboarding = pro ? pro.onboarding_completed_at === null : true;
  const editOff = stale || offline;

  async function done() {
    if (pro && onboarding && !stale) {
      setFinishing(true);
      try {
        await api.request('/professionals/me', {
          method: 'PATCH',
          body: { onboarding_completed: true },
          schema: ProfessionalUpdateResult,
        });
        trackProStep('preview');
        // Home reads `onboarding.professional_done` from the signed-in member: read it again so
        // Home opens P-10 rather than the set-up card (found in the 2.8 walk, D-P7-127).
        await api
          .request('/me', { schema: Me })
          .then(setMe)
          .catch(() => undefined);
      } catch (err) {
        setFinishing(false);
        toast(messageFor(err));
        return;
      }
      setFinishing(false);
    }
    router.replace('/home');
  }

  const deletion = role.me?.deletion?.execute_after ?? null;
  const vstate = pro?.verification_status ?? null;
  const toStatus = () => router.push('/pro/verification');
  const toDocuments = () =>
    router.push(onboarding ? '/onboarding/pro/verification' : '/pro/verification/documents');
  const frameAction = (label: string, onPress: () => void) => (
    <View style={styles.start}>
      <Button
        label={label}
        variant="tertiary"
        size="sm"
        fullWidth={false}
        disabled={editOff}
        onPress={onPress}
      />
    </View>
  );
  const firstItem = dash?.banner.state === 'needs_more' ? dash.banner.items[0] : undefined;
  const changing = !!pro && Object.keys(pro.pending_changes ?? {}).length > 0;
  const frame = !pro ? (
    loading ? (
      <Bones label="Loading your preview">
        <View style={styles.frameSkeleton}>
          <Bone width={size.iconMd} height={size.iconMd} round />
          <View style={styles.flex}>
            <Bone width={168} height={space[12] + space[2]} />
            <Bone width="92%" height={space[12]} />
          </View>
        </View>
      </Bones>
    ) : null
  ) : pro.public_reason === 'deletion_pending' || role.me?.status === 'deletion_pending' ? (
    <Banner
      global
      tone="neutral"
      icon={EyeOff}
      title={
        deletion
          ? `Your profile is hidden until ${shortDate(deletion)}, when your account is deleted`
          : 'Your profile is hidden until your account is deleted'
      }
    />
  ) : vstate === 'pending' ? (
    <Banner
      global
      tone="info"
      icon={Clock}
      title="Only you can see this"
      message="We're checking your documents. We usually review within 24 hours."
      action={frameAction('View status', toStatus)}
    />
  ) : vstate === 'needs_more' ? (
    <Banner
      global
      tone="warning"
      icon={CircleAlert}
      title="Not public yet"
      message={
        firstItem?.kind === 'document' && firstItem.doc_type
          ? `We need another copy of your ${DOC_LABEL[firstItem.doc_type]}.`
          : firstItem?.kind === 'reference'
            ? 'We need another reference.'
            : 'We need more from you.'
      }
      action={frameAction('Upload again', toStatus)}
    />
  ) : vstate === 'rejected' ? (
    <Banner
      global
      tone="danger"
      icon={CircleX}
      title="Not public"
      message={`Verification not approved: ${reasonClause(
        ownerReasonText(dash?.banner.state === 'rejected' ? dash.banner.reason_code : null, null),
      )}.`}
      action={frameAction('See what to do', toStatus)}
    />
  ) : vstate === 'suspended' ? (
    <Banner
      global
      tone="danger"
      icon={Ban}
      title="Your profile is hidden from homeowners"
      message={`${
        dash?.banner.suspended_at
          ? `Your verification was paused on ${formatDay(dash.banner.suspended_at)}.`
          : 'Your verification was paused.'
      } Your existing conversations stay open. Your shared link shows 'not available' until this is resolved.`}
      action={frameAction('See why', toStatus)}
    />
  ) : vstate === 'verified' ? (
    <View>
      <Banner
        global
        tone="success"
        icon={ShieldCheck}
        title="This is your public profile"
        message="Homeowners in Gurugram can find you and send enquiries."
        action={
          <View style={styles.start}>
            <Button
              label="View public page"
              variant="tertiary"
              size="sm"
              fullWidth={false}
              onPress={() =>
                router.push({ pathname: '/professionals/[slug]', params: { slug: pro.slug } })
              }
            />
          </View>
        }
      />
      {changing ? (
        <Banner
          global
          tone="info"
          icon={Info}
          title={
            pro.pending_changes.business_name !== undefined
              ? 'Your new business name shows after we review it. The earlier name stays public until then.'
              : 'Your change shows after we review it. The earlier details stay public until then.'
          }
        />
      ) : null}
    </View>
  ) : (
    <Banner
      global
      tone="neutral"
      icon={EyeOff}
      title="Only you can see this"
      message="Homeowners see only verified professionals. Submit your documents to start the check."
      action={onboarding ? undefined : frameAction('Submit documents', toDocuments)}
    />
  );

  const verified = vstate === 'verified';
  // Share is the canonical /professionals/[slug] with no query string, and only once verified
  // (pro-profile "Share exists only in the verified state"); no web origin, no share (D-P8-35).
  const shareUrl = pro && verified && !onboarding ? publicUrl(`/professionals/${pro.slug}`) : null;
  const shareTitle = pro
    ? pro.business_name
      ? `${pro.display_name}, ${pro.business_name}`
      : pro.display_name
    : '';
  function share() {
    if (!shareUrl) return;
    // The system sheet owns the targets and its own "Copy"; when it cannot open, the link is
    // copied instead with the "Link copied" or "Couldn't copy" Toast (pro-profile fallback path).
    shareLink(shareTitle, shareUrl).catch(() => void copyLink(shareUrl));
  }
  // H-33 reads the checks from the public profile, exactly as a homeowner's phone does (D-NG-41).
  function openFacts() {
    if (!pro) return;
    setSheet('facts');
    if (facts.data) return;
    setFacts({ state: 'loading', data: null });
    discoveryApi
      .profile(pro.slug, 'P-07')
      .then((p) => setFacts({ state: 'ready', data: p.verification }))
      .catch(() => setFacts({ state: 'failed', data: null }));
  }
  const factsAt = facts.data?.verified_at ?? pro?.verified_at ?? null;
  const work = portfolioHref(onboarding);
  const route = (m: string) =>
    m === 'portfolio_images'
      ? work
      : m === 'verification_documents'
        ? onboarding
          ? '/onboarding/pro/verification'
          : '/pro/verification/documents'
        : P07_ROUTE[m];
  const missing = pro
    ? MISSING_ORDER.filter((m) => pro.profile_missing_items.includes(m)).map((m) => {
        const href = route(m);
        return {
          label: MISSING_LABEL[m],
          later: MISSING_LATER[m],
          onPress: href && !editOff ? () => router.push(href) : undefined,
        };
      })
    : [];
  // "Still to add" names the first project while none is published (pro-profile P-07 frames).
  if (pro && workProjects(pro).length === 0)
    missing.push({
      label: P07_WORK.publishFirst,
      later: undefined,
      onPress: editOff ? undefined : () => router.push(work),
    });

  return (
    <ProScreen
      appBarTitle={verified ? 'My profile' : 'Preview'}
      // The AppBar has no disabled icon, so offline the share icon is left out and the bar's
      // disabled "Share profile" carries the reason (D-NG-42).
      appBarActions={
        shareUrl && !editOff
          ? [{ icon: Share2, label: 'Share profile', onPress: share }]
          : undefined
      }
      trailing={
        !onboarding && vstate && !verified ? (
          <View style={styles.pill}>
            <VerificationChip state={vstate} onPress={toStatus} />
          </View>
        ) : undefined
      }
      belowBar={
        onboarding ? (
          <View style={styles.steps}>
            <ProgressSteps step={7} total={7} label="Preview" />
          </View>
        ) : undefined
      }
      banner={frame}
      footer={
        onboarding && vstate === 'not_started' ? (
          // After "Finish later" on P-06 the one thing left is the primary (decision PROPOSED).
          <>
            <Button label="Submit documents" size="md" disabled={editOff} onPress={toDocuments} />
            <Button
              label="Done"
              variant="secondary"
              size="md"
              loading={finishing}
              loadingLabel="Saving"
              onPress={() => void done()}
            />
          </>
        ) : shareUrl ? (
          <>
            {editOff ? (
              <Text variant="caption" tone="secondary">
                Connect to the internet to share
              </Text>
            ) : null}
            <Button
              label="Share profile"
              size="md"
              icon={Share2}
              disabled={editOff}
              onPress={share}
            />
            <Button
              label="Edit profile"
              variant="secondary"
              size="md"
              disabled={editOff}
              onPress={() => router.push('/pro/profile')}
            />
          </>
        ) : (
          <Button
            label="Done"
            size="md"
            loading={finishing}
            loadingLabel="Saving"
            onPress={() => void done()}
          />
        )
      }
    >
      {stale && cache ? (
        <Text variant="caption" tone="tertiary">
          Last updated {timeOf(cache.at)}. Connect to the internet to continue.
        </Text>
      ) : null}
      {error && !pro && errorCode !== 'ROLE_REQUIRED' ? (
        <ErrorState
          title="We couldn't load your preview. Your details are saved."
          message="Check your connection and try again."
          onRetry={reload}
        />
      ) : !pro ? (
        loading ? (
          <PreviewSkeleton />
        ) : null
      ) : (
        <>
          {missing.length ? <FinishList title="Still to add" eyebrow card items={missing} /> : null}
          <Profile
            pro={pro}
            editOff={editOff}
            onboarding={onboarding}
            verified={verified}
            onBadge={openFacts}
          />
        </>
      )}
      <Dialog
        visible={role.mismatch || errorCode === 'ROLE_REQUIRED'}
        title="You're using Tatva as a homeowner"
        body="Switch to your professional side to preview this profile."
        confirmLabel="Switch to Professional"
        submittingLabel="Switching"
        submitting={role.switching}
        error={role.error}
        cancelLabel="Not now"
        onConfirm={() => void role.switchToProfessional().then((ok) => ok && reload())}
        onCancel={() => router.back()}
      />
      {pro && verified ? (
        <>
          <FactsSheet
            visible={sheet === 'facts'}
            onClose={() => setSheet(null)}
            firstName={pro.display_name.split(/\s+/)[0] ?? pro.display_name}
            checks={facts.data?.checks ?? []}
            verifiedAt={factsAt}
            verifiedMonth={factsAt ? istMonth(factsAt) : ''}
            state={facts.state}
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
    </ProScreen>
  );
}

/**
 * The H-32 body in preview: every part with its Edit link, the contact action inert. The
 * VerifiedBadge shows only when verified and opens H-33 (`onBadge`).
 */
function Profile({
  pro,
  editOff,
  onboarding,
  verified,
  onBadge,
}: {
  pro: ProfessionalSelf;
  editOff: boolean;
  onboarding: boolean;
  verified: boolean;
  onBadge: () => void;
}) {
  const go = (href: Href) => () => router.push(href);
  const work = portfolioHref(onboarding);
  const published = workProjects(pro);
  const drafts = pro.own_projects.filter((p) => p.status === 'draft').length;
  const held = pro.own_projects.filter(
    (p) => p.status === 'held_for_review' && !p.moderation_hidden,
  ).length;
  const first = pro.display_name.split(/\s+/)[0] ?? pro.display_name;
  const area =
    pro.localities.length >= ALL_LOCALITIES
      ? 'All of Gurugram'
      : pro.localities.map((l) => l.name).join(', ');
  const years =
    pro.years_experience != null
      ? `${pro.years_experience} ${pro.years_experience === 1 ? 'year' : 'years'}`
      : null;
  return (
    <View style={styles.body}>
      <View accessibilityRole="image" accessibilityLabel="No cover photo yet" style={styles.cover}>
        <ImageIcon size={size.iconLg} strokeWidth={size.iconStroke} color={color.textTertiary} />
      </View>
      <Stack gap={12} style={styles.section}>
        <Row justify="space-between" align="flex-end" style={styles.over}>
          <View style={styles.ring}>
            <Avatar name={pro.display_name} uri={pro.cover_image_url} size="lg" />
          </View>
          <LinkAction
            label="Edit"
            accessibilityLabel="Edit name and business"
            disabled={editOff}
            onPress={go('/pro/profile')}
          />
        </Row>
        <Stack gap={4}>
          <Text variant="title1" accessibilityRole="header">
            {pro.display_name}
          </Text>
          {pro.business_name ? (
            <Text variant="body" tone="secondary">
              {pro.business_name}
            </Text>
          ) : null}
          {verified ? (
            <View style={styles.start}>
              <VerifiedBadge onPress={onBadge} />
            </View>
          ) : null}
        </Stack>
        <Row gap={8} wrap>
          {shownCategories(pro).map((c) => (
            <Tag key={c.id} label={c.name} />
          ))}
        </Row>
        <Row justify="space-between" align="flex-start">
          <View style={styles.loc}>
            <MapPin size={size.iconSm} strokeWidth={size.iconStroke} color={color.textTertiary} />
            <Text variant="small" tone="secondary" style={styles.flex}>
              {area || 'No areas yet'}
            </Text>
          </View>
          <LinkAction
            label="Edit"
            accessibilityLabel="Edit service area"
            disabled={editOff}
            onPress={go('/onboarding/pro/area?from=preview')}
          />
        </Row>
        <Row gap={16}>
          {years ? <Text variant="small">{years}</Text> : null}
          {pro.team_size != null ? <Text variant="small">Team of {pro.team_size}</Text> : null}
        </Row>
        <View style={styles.gap} />
        <Heading title="Work" what="portfolio" editOff={editOff} onEdit={go(work)} />
        {published.length ? (
          <Stack gap={16}>
            {published.map((p) => (
              <PublicPortfolioCard
                key={p.id}
                title={p.title}
                meta={projectMeta(p)}
                photoCount={p.ready_image_count}
                coverUri={p.cover_image_url}
              />
            ))}
          </Stack>
        ) : (
          <DashedBox>
            <Text variant="small" tone="secondary">
              {P07_WORK.empty}
            </Text>
            <LinkAction label="Open portfolio" disabled={editOff} onPress={go(work)} />
          </DashedBox>
        )}
        {drafts || held ? (
          <Stack gap={4}>
            {drafts ? (
              <Text variant="caption" tone="secondary">
                {P07_WORK.drafts(drafts)}
              </Text>
            ) : null}
            {held ? (
              <Text variant="caption" tone="secondary">
                {P07_WORK.held(held)}
              </Text>
            ) : null}
            {published.length ? (
              <LinkAction label="Open portfolio" disabled={editOff} onPress={go(work)} />
            ) : null}
          </Stack>
        ) : null}
        <View style={styles.gap} />
        <Heading title="About" what="bio" editOff={editOff} onEdit={go('/pro/profile')} />
        {pro.bio ? (
          <Text variant="body">{pro.bio}</Text>
        ) : (
          <DashedBox>
            <LinkAction label="Add a short bio" disabled={editOff} onPress={go('/pro/profile')} />
          </DashedBox>
        )}
        <View style={styles.gap} />
        <Heading
          title="Services"
          what="services"
          editOff={editOff}
          onEdit={go('/onboarding/pro/services?from=preview')}
        />
        {pro.services.length ? (
          <Row gap={8} wrap>
            {pro.services.map((s) => (
              <Tag key={s.id} label={s.name} />
            ))}
          </Row>
        ) : (
          <DashedBox>
            <LinkAction
              label="Add the services you offer"
              disabled={editOff}
              onPress={go('/onboarding/pro/services?from=preview')}
            />
          </DashedBox>
        )}
        <View style={styles.gap} />
        <Text variant="caption" tone="tertiary">
          Tatva never shares phone numbers. Message {first} here to start.
        </Text>
        <Button
          label={`Message ${first}`}
          variant="secondary"
          disabled
          accessibilityHint="Unavailable: homeowners see this button once you're verified"
          onPress={() => undefined}
        />
        <Text variant="caption" tone="tertiary">
          {verified
            ? 'Preview only. Homeowners see this button filled and tap it to message you.'
            : "Preview only. Homeowners see this button once you're verified"}
        </Text>
      </Stack>
    </View>
  );
}

function Heading({
  title,
  what,
  editOff,
  onEdit,
}: {
  title: string;
  what: string;
  editOff: boolean;
  onEdit: () => void;
}) {
  return (
    <Row justify="space-between">
      <Text variant="title3" accessibilityRole="header">
        {title}
      </Text>
      <LinkAction
        label="Edit"
        accessibilityLabel={`Edit ${what}`}
        disabled={editOff}
        onPress={onEdit}
      />
    </Row>
  );
}

function PreviewSkeleton() {
  return (
    <Bones label="Loading your preview">
      <Bone height={space[80] * 3} />
      <Bone width={size.avatar.lg} height={size.avatar.lg} round />
      <Bone width="70%" height={space[24] + space[2]} />
      <Bone width="50%" height={space[12] + space[2]} />
      <Row gap={8}>
        <Bone width={120} height={space[24] + space[4]} round />
        <Bone width={88} height={space[24] + space[4]} round />
        <Bone width={96} height={space[24] + space[4]} round />
      </Row>
      <Bone height={space[80] * 2} />
    </Bones>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  steps: { paddingHorizontal: size.gutter, paddingBottom: space[12] },
  pill: { paddingRight: space[12] },
  start: { alignSelf: 'flex-start' },
  frameSkeleton: {
    flexDirection: 'row',
    gap: space[12],
    paddingVertical: space[12],
    paddingHorizontal: space[20],
    backgroundColor: color.bgSubtle,
  },
  body: { marginHorizontal: -size.gutter },
  cover: {
    width: '100%',
    aspectRatio: 4 / 3,
    backgroundColor: color.bgSunken,
    alignItems: 'center',
    justifyContent: 'center',
  },
  section: { paddingHorizontal: size.gutter, paddingTop: space[16], paddingBottom: space[24] },
  over: { marginTop: -space[48] },
  ring: {
    borderWidth: space[2] + size.hairline,
    borderColor: color.bgPage,
    borderRadius: radius.ctl,
  },
  loc: {
    flex: 1,
    flexDirection: 'row',
    gap: space[8],
    alignItems: 'flex-start',
    paddingTop: space[12],
  },
  gap: { height: space[16] },
});
