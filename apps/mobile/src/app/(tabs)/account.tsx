import { HomeownerProfile, Me, ProfessionalSelf } from '@tatva/contracts';
import Constants from 'expo-constants';
import { router } from 'expo-router';
import { Icon } from '@tatva/icons/native';
import { useCallback, useEffect, useState } from 'react';
import { Linking, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ExternalMark, RowGroup, ValueChevron } from '@/components/AccountParts';
import { AiProcessingReview } from '@/components/ai/AiProcessingReview';
import { ACCOUNT_ROWS } from '@/components/ai/copy';
import { CanvasPrefsRow } from '@/components/canvas/CanvasPrefsRow';
import { InterestsRow } from '@/components/community/InterestsRow';
import { AppBar } from '@/components/AppBar';
import { Button } from '@/components/Button';
import { Avatar, ListRow, STATUS, StatusPill, Tag } from '@/components/Display';
import { EmptyState } from '@/components/EmptyState';
import { BottomSheet, Dialog } from '@/components/Overlays';
import { SupportContact } from '@/components/Placeholder';
import { RoleSwitchSheet } from '@/components/RoleSwitchSheet';
import { BLOCKED } from '@/components/safety/copy';
import { Screen } from '@/components/Screen';
import { Banner, ErrorState } from '@/components/States';
import { Text } from '@/components/Text';
import { api, NetworkError } from '@/lib/api';
import { useAppStatus } from '@/lib/app-status';
import { useAppFlags } from '@/lib/boards';
import { useDesignEnabled } from '@/lib/design';
import { usePlanViewerEnabled } from '@/lib/plans';
import { useFeatures } from '@/lib/features';
import { SPINE_COPY, spineOn } from '@/lib/project-spine';
import { PLAN_APP } from '@/components/plans/copy';
import { onSafetyChange, safetyApi } from '@/lib/safety';
import { NoContent, useAuth } from '@/lib/auth';
import { useIsOffline } from '@/lib/connection';
import { useCopyLink } from '@/lib/copy-link';
import { formatTime } from '@/lib/dates';
import { supportMailto, websiteUrl } from '@/lib/links';
import { publicUrl } from '@/lib/share';
import { color, radius, size, space } from '@/theme';
import { useBellAction } from '@/components/notifications/useBellAction';

type Load = 'loading' | 'ready' | 'failed';

/** "Tatva 1.0.0 (build 12)": the build number only when the binary reports one. */
function versionCaption(): string {
  const cfg = Constants.expoConfig;
  const build = cfg?.ios?.buildNumber ?? cfg?.android?.versionCode;
  return `Tatva ${cfg?.version ?? '0.0.0'}${build ? ` (build ${build})` : ''}`;
}

function openExternal(path: string) {
  const url = websiteUrl(path);
  if (url) void Linking.openURL(url);
}

/** A row that opens a page on the Tatva website. */
function ExternalRow({ title, path, dense }: { title: string; path: string; dense?: boolean }) {
  const ready = websiteUrl(path) !== null;
  return (
    <ListRow
      title={title}
      dense={dense}
      trailing={<ExternalMark />}
      accessibilityLabel={`${title}, opens the Tatva website`}
      onPress={() => openExternal(path)}
      disabled={!ready}
    />
  );
}

/**
 * Signed out: the sign-in entry. Signed in: A-09 Account and settings (account sheet), the
 * homeowner and the professional view: identity block, the role switch row for dual-role
 * accounts (A-07), groups You or Your profile, Role, Privacy, Help and Account, then "Log out"
 * and the version. "Blocked people" sits under Privacy with its count, none at zero (P10,
 * MVP-D-068). While `features.ai` is on, Privacy also holds "Tatva AI processing" (the AIConsentSheet
 * review mode) and "My Tatva AI designs" (AI-10, MB-8). Rows of later phases (Orders, Addresses,
 * Notifications) are not drawn until their screens exist. A verified professional gets "My public
 * profile" (H-32) and "Copy public link"; before that, "Preview my profile" (P-07).
 */
export default function AccountScreen() {
  const { state: auth } = useAuth();
  const { state } = useAppStatus();

  if (auth.kind !== 'signed_in') {
    const connection =
      state.kind === 'ready'
        ? `Connected to Tatva. Server time ${new Date(state.status.server_time).toLocaleTimeString(
            'en-IN',
            {
              timeZone: 'Asia/Kolkata',
              hour: 'numeric',
              minute: '2-digit',
            },
          )} IST.`
        : state.kind === 'loading'
          ? 'Checking the connection to Tatva.'
          : 'Tatva cannot be reached right now.';
    return (
      <Screen title="Sign in">
        <EmptyState
          icon="account"
          title="Sign in with your phone number"
          body="A one-time code by SMS is all it takes. Browsing never needs an account."
          action={
            <Button
              label="Continue with phone"
              onPress={() => router.push('/sign-in')}
              disabled={auth.kind === 'loading'}
            />
          }
        />
        {__DEV__ ? (
          <Button
            label="Component kit (development only)"
            variant="tertiary"
            size="md"
            onPress={() => router.push('/dev/kit')}
          />
        ) : null}
        {/* The connection line is a developer aid (first-open release, D-FO); no sheet draws it. */}
        {__DEV__ ? (
          <View style={styles.status} accessibilityRole="text">
            <View style={[styles.dot, state.kind === 'ready' ? styles.dotOk : styles.dotIdle]} />
            <Text variant="small" tone="secondary" style={styles.flex}>
              {connection}
            </Text>
          </View>
        ) : null}
      </Screen>
    );
  }

  return <AccountSettings me={auth.me} />;
}

function AccountSettings({ me }: { me: Me }) {
  const { setMe, signOut, forget } = useAuth();
  const bell = useBellAction();
  const copyLink = useCopyLink();
  const offline = useIsOffline();
  const pro = me.active_role === 'professional';
  const dual = me.roles.includes('homeowner') && me.roles.includes('professional');

  const [load, setLoad] = useState<Load>('loading');
  const [updatedAt, setUpdatedAt] = useState<Date | null>(null);
  const [locality, setLocality] = useState<string | null | undefined>(undefined);
  const [profile, setProfile] = useState<ProfessionalSelf | null | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);

  const [roleSheet, setRoleSheet] = useState(false);
  const [logoutOpen, setLogoutOpen] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [everywhere, setEverywhere] = useState(false);
  const [everywhereBusy, setEverywhereBusy] = useState(false);
  const [everywhereFailed, setEverywhereFailed] = useState(false);
  const [numberSheet, setNumberSheet] = useState(false);
  // The Blocked people count (account 91, 113, 226): the first page's length, "20+" with more.
  const [blocked, setBlocked] = useState<string | null>(null);
  const [blockedVersion, setBlockedVersion] = useState(0);
  useEffect(() => onSafetyChange(() => setBlockedVersion((v) => v + 1)), []);
  useEffect(() => {
    let active = true;
    safetyApi
      .blocks()
      .then((page) => {
        if (!active) return;
        const n = page.data.length;
        setBlocked(n === 0 ? null : page.next_cursor ? `${n}+` : String(n));
      })
      .catch(() => active && setBlocked(null));
    return () => {
      active = false;
    };
  }, [attempt, blockedVersion]);
  const flags = useAppFlags();
  const [aiReview, setAiReview] = useState(false);
  // 70.8 (D-A1-07): "AI processing" stays with privacy; "My AI designs" or "My AI drafts" is its
  // own row after "Your locality" (homeowner) or "Edit profile" (professional).
  const aiProcessingRow = flags.ai ? (
    <ListRow
      key="ai-processing"
      title={ACCOUNT_ROWS.processing}
      dense={pro}
      onPress={() => setAiReview(true)}
    />
  ) : null;
  const aiDesignsRow = flags.ai ? (
    <ListRow
      key="ai-designs"
      title={pro ? ACCOUNT_ROWS.designsPro : ACCOUNT_ROWS.designs}
      dense={pro}
      onPress={() => router.push('/ai/history')}
    />
  ) : null;
  // Design studio preview (26-AI-DESIGN-PLATFORM): its own switch, read from GET /design/status.
  const designEnabled = useDesignEnabled();
  const roomDesignsRow = designEnabled ? (
    <ListRow
      key="room-designs"
      title="Room designs (preview)"
      dense={pro}
      onPress={() => router.push('/design')}
    />
  ) : null;
  // BF-151 / DS-041 item 4: the read-only home plan viewer, behind `plan_app_viewer` (off).
  const planViewerEnabled = usePlanViewerEnabled();
  const homePlansRow = planViewerEnabled ? (
    <ListRow
      key="home-plans"
      title={PLAN_APP.accountRow}
      dense={pro}
      onPress={() => router.push('/plans')}
    />
  ) : null;
  // G-10: Projects and Library rows, behind `features.project_spine` (the five tabs are unchanged).
  const spine = spineOn(useFeatures());
  const spineRows = spine
    ? [
        <ListRow
          key="spine-projects"
          icon="project"
          title={SPINE_COPY.projects}
          supporting={SPINE_COPY.projectsRow}
          dense={pro}
          onPress={() => router.push('/home-projects')}
          testID="row-projects"
        />,
        <ListRow
          key="spine-library"
          icon="library"
          title={SPINE_COPY.library}
          supporting={SPINE_COPY.libraryRow}
          dense={pro}
          onPress={() => router.push('/library')}
          testID="row-library"
        />,
      ]
    : null;
  const blockedRow = (
    <ListRow
      title={BLOCKED.title}
      value={blocked ?? undefined}
      accessibilityLabel={blocked ? `${BLOCKED.title}, ${blocked}` : BLOCKED.title}
      onPress={() => router.push('/account/blocked')}
    />
  );

  useEffect(() => {
    let active = true;
    api
      .request('/me', { schema: Me })
      .then((fresh) => {
        if (!active) return;
        setMe(fresh);
        setUpdatedAt(new Date());
        setLoad('ready');
      })
      .catch((err: unknown) => {
        if (!active) return;
        // Offline keeps the cached details with their time; anything else is "details failed".
        setLoad(err instanceof NetworkError ? 'ready' : 'failed');
      });
    return () => {
      active = false;
    };
  }, [attempt, setMe]);

  const role = me.active_role;
  useEffect(() => {
    let active = true;
    if (role === 'homeowner') {
      api
        .request('/me/homeowner-profile', { schema: HomeownerProfile })
        .then((p) => active && setLocality(p.locality?.name ?? null))
        .catch(() => active && setLocality((l) => (l === undefined ? null : l)));
    } else if (role === 'professional') {
      api
        .request('/professionals/me', { schema: ProfessionalSelf })
        .then((p) => active && setProfile(p))
        .catch(() => active && setProfile((p) => (p === undefined ? null : p)));
    }
    return () => {
      active = false;
    };
  }, [role, attempt]);

  const retry = useCallback(() => {
    setLoad('loading');
    setAttempt((a) => a + 1);
  }, []);

  async function signOutEverywhere() {
    setEverywhereBusy(true);
    setEverywhereFailed(false);
    try {
      await api.request('/auth/logout-all', { method: 'POST', schema: NoContent });
      setEverywhere(false);
      await forget();
      router.replace('/');
    } catch {
      setEverywhereFailed(true);
    } finally {
      setEverywhereBusy(false);
    }
  }

  async function logOut() {
    setLoggingOut(true);
    // Clears the device even when the network fails, then retries nothing (A-09 note).
    await signOut();
    setLoggingOut(false);
    setLogoutOpen(false);
    router.replace('/');
  }

  const lastUpdated = offline && updatedAt ? formatTime(updatedAt) : null;
  const name = me.name ?? '';

  const identity =
    load === 'loading' ? (
      <View style={styles.idRow} accessibilityLabel="Loading your details">
        <Avatar name="" size="lg" loading />
        <View style={[styles.flex, styles.idSkeleton]}>
          <View style={[styles.bone, styles.boneName]} />
          <View style={[styles.bone, styles.boneTag]} />
          <View style={[styles.bone, styles.boneLine]} />
        </View>
      </View>
    ) : load === 'failed' ? (
      <ErrorState
        title="We couldn't load your account details"
        message="Your settings haven't changed. Try again."
        onRetry={retry}
      />
    ) : pro ? (
      <View style={styles.idRow}>
        <Avatar name={name} uri={profile?.cover_image_url} size="lg" />
        <View style={[styles.flex, styles.idTextPro]}>
          <Text variant="title3">{name}</Text>
          <Text variant="small" tone="secondary">
            Mobile number ending {me.phone_last2}
          </Text>
          <Text variant="caption" tone="tertiary">
            Viewing as Professional{lastUpdated ? `. Last updated ${lastUpdated}` : ''}
          </Text>
        </View>
      </View>
    ) : (
      <View style={styles.idRow}>
        <Avatar name={name} size="lg" />
        <View style={[styles.flex, styles.idText]}>
          <Text variant="title2">{name}</Text>
          <Tag label="Homeowner" />
          <Text variant="small" tone="secondary">
            Mobile number ending {me.phone_last2}
          </Text>
          {lastUpdated ? (
            <Text variant="caption" tone="tertiary">
              Last updated {lastUpdated}
            </Text>
          ) : null}
        </View>
      </View>
    );

  const switchRow = dual ? (
    <RowGroup>
      <ListRow
        title={pro ? 'Switch to homeowner' : 'Switch to professional'}
        supporting={pro ? 'Viewing as Professional' : 'Viewing as Homeowner'}
        icon="swap"
        onPress={() => setRoleSheet(true)}
      />
    </RowGroup>
  ) : null;

  const helpGroup = (
    <RowGroup title="Help">
      {/* EC-X-05: how Tatva uses AI and what the labels mean, in the app (also on the web). */}
      <ListRow
        title="How Tatva AI works and labels"
        dense={pro}
        onPress={() => router.push('/account/help')}
      />
      <ExternalRow title="Help and support" path="/help" dense={pro} />
      <ListRow title="Changed your number?" dense={pro} onPress={() => setNumberSheet(true)} />
      <ExternalRow title="Terms" path="/terms" dense={pro} />
      <ExternalRow title="Privacy notice" path="/privacy" dense={pro} />
    </RowGroup>
  );

  const accountGroup = (
    <RowGroup title="Account">
      <ListRow
        title="Sign out of all devices"
        dense={pro}
        disabled={offline}
        onPress={() => {
          setEverywhereFailed(false);
          setEverywhere(true);
        }}
      />
      <ListRow
        title="Delete account"
        icon="delete"
        destructive
        dense={pro}
        supporting={offline && !pro ? 'Connect to make changes.' : undefined}
        onPress={() => router.push('/account/delete')}
      />
    </RowGroup>
  );

  let body;
  if (pro) {
    const status = profile?.verification_status ?? me.professional?.verification_status;
    const pill = status ? STATUS[`verification.${status}`] : undefined;
    const verified = status === 'verified';
    const unfinished = me.onboarding.professional_done === false;
    const slug = me.professional?.slug ?? profile?.slug ?? null;
    const path = slug ? `/professionals/${slug}` : null;
    // The full link needs the public web origin; without one the row is not drawn (D-P8-35).
    const link = verified && path ? publicUrl(path) : null;
    body = (
      <>
        <RowGroup
          title="Your profile"
          note={
            verified
              ? undefined
              : status === 'suspended'
                ? "Your public link shows 'not available' for now."
                : "Your public link works once you're verified."
          }
        >
          <ListRow title="Your details" dense onPress={() => router.push('/account/details')} />
          <ListRow
            title={unfinished ? 'Finish your profile' : 'Edit profile'}
            dense
            onPress={() => router.push(unfinished ? '/onboarding/pro' : '/pro/profile')}
          />
          {aiDesignsRow}
          {roomDesignsRow}
          {homePlansRow}
          {spineRows}
          <ListRow
            title="Verification"
            dense
            accessibilityLabel={pill ? `Verification, ${pill.label}` : 'Verification'}
            onPress={() => router.push('/pro/verification')}
            trailing={
              profile === undefined ? (
                <View style={[styles.bone, styles.bonePill]} />
              ) : pill ? (
                <StatusPill tone={pill.tone} icon={pill.icon} label={pill.label} />
              ) : null
            }
          />
          {/* Verified opens the real public profile; before that, the P-07 preview (D-NG-40). */}
          <ListRow
            title={verified && slug ? 'My public profile' : 'Preview my profile'}
            dense
            onPress={() =>
              verified && slug
                ? router.push({ pathname: '/professionals/[slug]', params: { slug } })
                : router.push('/onboarding/pro/preview')
            }
          />
          {/* Copies the full link with a Toast and works offline (account sheet, link copied). */}
          {link && path ? (
            <ListRow
              title="Copy public link"
              supporting={path}
              dense
              accessibilityLabel="Copy public link"
              trailing={<Icon name="duplicate" size={size.iconMd} color={color.textTertiary} />}
              onPress={() => void copyLink(link)}
            />
          ) : null}
        </RowGroup>
        {me.roles.includes('homeowner') ? null : (
          <RowGroup title="Roles">
            <ListRow
              title="Add homeowner role"
              supporting="Browse and message professionals with the same phone number."
              onPress={() => setRoleSheet(true)}
            />
          </RowGroup>
        )}
        <RowGroup title="Notifications">
          <ListRow
            title="Notification preferences"
            dense
            onPress={() => router.push('/account/notifications')}
          />
        </RowGroup>
        <RowGroup title="Privacy">
          <ListRow
            title="Privacy and consent"
            dense
            onPress={() => router.push('/account/privacy')}
          />
          {aiProcessingRow}
          {blockedRow}
        </RowGroup>
        {helpGroup}
        {accountGroup}
      </>
    );
  } else {
    body = (
      <>
        <RowGroup title="You">
          <ListRow title="Your details" onPress={() => router.push('/account/details')} />
          <CanvasPrefsRow role={me.active_role} />
          <InterestsRow role={me.active_role} />
          {locality === null ? (
            <ListRow
              title="Add your locality"
              onPress={() => router.push('/onboarding/homeowner/place?mode=edit')}
            />
          ) : (
            <ListRow
              title="Your locality"
              accessibilityLabel={locality ? `Your locality, ${locality}` : 'Your locality'}
              trailing={
                <ValueChevron
                  value={locality ?? <View style={[styles.bone, styles.boneValue]} />}
                />
              }
              onPress={() => router.push('/onboarding/homeowner/place?mode=edit')}
            />
          )}
          {aiDesignsRow}
          {roomDesignsRow}
          {homePlansRow}
          {spineRows}
        </RowGroup>
        {dual ? null : (
          <RowGroup title="Role">
            <ListRow
              title="Join as a professional"
              supporting="Create a profile, add your work and get verified by Tatva"
              onPress={() => setRoleSheet(true)}
            />
          </RowGroup>
        )}
        <RowGroup title="Notifications">
          <ListRow title="Notifications" onPress={() => router.push('/account/notifications')} />
        </RowGroup>
        <RowGroup title="Privacy">
          <ListRow title="Privacy and consent" onPress={() => router.push('/account/privacy')} />
          {aiProcessingRow}
          {blockedRow}
        </RowGroup>
        {helpGroup}
        {accountGroup}
      </>
    );
  }

  const mail = supportMailto('Changed my mobile number');
  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      {/* A professional reaches Account from the header avatar (D4), so it gets a way back; a
          homeowner's Account is a tab and has none. */}
      <AppBar
        variant="back"
        back={pro}
        onBack={() => (router.canGoBack() ? router.back() : router.replace('/home'))}
        title="Account"
        actions={[bell]}
      />
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={[styles.column, pro ? styles.compact : styles.spacious]}>
          {identity}
          {switchRow}
          {body}
          <View style={styles.end}>
            <Button label="Log out" variant="secondary" onPress={() => setLogoutOpen(true)} />
            <Text variant="caption" tone="tertiary">
              {versionCaption()}
            </Text>
            {__DEV__ ? (
              <Button
                label="Component kit (development only)"
                variant="tertiary"
                size="md"
                onPress={() => router.push('/dev/kit')}
              />
            ) : null}
          </View>
        </View>
      </ScrollView>

      {aiReview ? (
        <AiProcessingReview
          role={pro ? 'professional' : 'homeowner'}
          onClose={() => setAiReview(false)}
        />
      ) : null}

      <RoleSwitchSheet
        visible={roleSheet}
        onClose={() => setRoleSheet(false)}
        me={me}
        businessName={pro ? (profile?.business_name ?? profile?.display_name) : null}
      />

      <Dialog
        visible={logoutOpen}
        title="Log out of Tatva on this device?"
        body="You'll need a code sent to your mobile number to sign in again."
        confirmLabel="Log out"
        submittingLabel="Logging out"
        submitting={loggingOut}
        onConfirm={() => void logOut()}
        onCancel={() => setLogoutOpen(false)}
      />

      <BottomSheet
        visible={everywhere}
        onClose={() => setEverywhere(false)}
        title="Sign out of all devices?"
        dismissible={!everywhereBusy}
        footer={
          <>
            <Button
              label="Sign out everywhere"
              loading={everywhereBusy}
              loadingLabel="Signing out"
              onPress={() => void signOutEverywhere()}
            />
            <Button
              label="Cancel"
              variant="secondary"
              disabled={everywhereBusy}
              onPress={() => setEverywhere(false)}
            />
          </>
        }
      >
        <Text variant="body">
          You&apos;ll be signed out on this phone and anywhere else you&apos;re signed in.
        </Text>
        {everywhereFailed ? (
          <Banner tone="danger" title="We couldn't sign you out everywhere. Try again." urgent />
        ) : null}
      </BottomSheet>

      <BottomSheet
        visible={numberSheet}
        onClose={() => setNumberSheet(false)}
        title="Changed your number?"
        footer={
          <Button
            label="Contact support"
            trailingIcon="external-link"
            disabled={!mail}
            onPress={() => mail && void Linking.openURL(mail)}
          />
        }
      >
        <Text variant="body">
          Your mobile number is how you sign in, so it can&apos;t be changed in the app. Contact
          Tatva support from the number ending {me.phone_last2} and we&apos;ll move your account to
          the new one.
        </Text>
        <SupportContact />
      </BottomSheet>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.bgPage },
  flex: { flex: 1 },
  scroll: {
    flexGrow: 1,
    paddingHorizontal: size.gutter,
    paddingTop: space[8],
    paddingBottom: space[48],
  },
  column: { width: '100%', maxWidth: size.readingMax, alignSelf: 'center' },
  spacious: { gap: space[32] },
  compact: { gap: space[24] },
  idRow: { flexDirection: 'row', alignItems: 'center', gap: space[16], paddingTop: space[8] },
  idText: { gap: space[4] },
  idTextPro: { gap: space[2] },
  idSkeleton: { gap: space[8] },
  bone: { backgroundColor: color.bgSunken, borderRadius: radius.xs },
  boneName: { height: space[20], width: '60%' },
  boneTag: { height: space[24], width: space[80] + space[16], borderRadius: radius.ctl },
  boneLine: { height: space[12], width: '50%' },
  boneValue: { height: space[12], width: space[64] + space[8] },
  bonePill: { height: space[24] + space[4], width: space[80] + space[8], borderRadius: radius.ctl },
  end: { gap: space[16], paddingTop: space[8] },
  status: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space[8],
    padding: space[12],
    borderRadius: radius.tile,
    backgroundColor: color.bgSubtle,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
  },
  dot: { width: space[8], height: space[8], borderRadius: radius.ctl },
  dotOk: { backgroundColor: color.infoText },
  dotIdle: { backgroundColor: color.textDisabled },
});
