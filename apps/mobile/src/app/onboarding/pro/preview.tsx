import { ProfessionalUpdateResult, type ProfessionalSelf } from '@tatva/contracts';
import type { Href } from 'expo-router';
import { router, useFocusEffect } from 'expo-router';
import { Clock, EyeOff, Image as ImageIcon, MapPin } from 'lucide-react-native';
import { useCallback, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Avatar, StatusPill, STATUS, Tag } from '@/components/Display';
import { Row, Stack } from '@/components/Layout';
import { Dialog, useToast } from '@/components/Overlays';
import { PublicPortfolioCard } from '@/components/PortfolioCard';
import { Bone, Bones, DashedBox, FinishList, LinkAction } from '@/components/pro/parts';
import { ProScreen } from '@/components/pro/ProScreen';
import { ProgressSteps } from '@/components/ProgressSteps';
import { Banner, ErrorState, useOffline } from '@/components/States';
import { Text } from '@/components/Text';
import { api } from '@/lib/api';
import { messageFor } from '@/lib/errors';
import { projectMeta } from '@/lib/portfolio';
import { shortDate, shownCategories, useProfessionalRole } from '@/lib/pro-onboarding';
import {
  cachedProfessional,
  MISSING_LABEL,
  MISSING_LATER,
  MISSING_ORDER,
  useProfessional,
} from '@/lib/professional';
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
 * tab bar) until onboarding is complete. The verification frames after submission (in review
 * actions, needs more, not approved, verified, suspended, share) arrive with verification (P7).
 */
export default function PreviewStep() {
  const toast = useToast();
  const offline = useOffline();
  const role = useProfessionalRole();
  const { pro: live, error, errorCode, reload, refresh, loading } = useProfessional();
  const [finishing, setFinishing] = useState(false);
  useFocusEffect(useCallback(() => refresh(), [refresh]));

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
  ) : pro.verification_status === 'pending' ? (
    <Banner
      global
      tone="info"
      icon={Clock}
      title="Only you can see this"
      message="We're checking your documents. We usually review within 24 hours."
    />
  ) : (
    <Banner
      global
      tone="neutral"
      icon={EyeOff}
      title="Only you can see this"
      message="Homeowners see only verified professionals. Submit your documents to start the check."
    />
  );

  const status = pro ? STATUS[`verification.${pro.verification_status}`] : undefined;
  const work = portfolioHref(onboarding);
  const route = (m: string) => (m === 'portfolio_images' ? work : P07_ROUTE[m]);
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
      appBarTitle="Preview"
      trailing={
        !onboarding && status ? (
          <View style={styles.pill}>
            <StatusPill tone={status.tone} icon={status.icon} label={status.label} />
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
        <Button
          label="Done"
          size="md"
          loading={finishing}
          loadingLabel="Saving"
          onPress={() => void done()}
        />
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
          <Profile pro={pro} editOff={editOff} onboarding={onboarding} />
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
    </ProScreen>
  );
}

/** The H-32 body in preview: no badge, every part with its Edit link, the contact action inert. */
function Profile({
  pro,
  editOff,
  onboarding,
}: {
  pro: ProfessionalSelf;
  editOff: boolean;
  onboarding: boolean;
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
          Preview only. Homeowners see this button once you&apos;re verified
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
