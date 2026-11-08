import { router, useFocusEffect, type Href } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Linking, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppBar } from '@/components/AppBar';
import { Button } from '@/components/Button';
import { Card } from '@/components/Display';
import { Stack } from '@/components/Layout';
import { Bone, Bones, FinishList } from '@/components/pro/parts';
import { Banner, ErrorState, useOffline } from '@/components/States';
import { Text } from '@/components/Text';
import { WeekCounts } from '@/components/verification/StatusParts';
import { VerificationBanner } from '@/components/verification/VerificationBanner';
import { VerificationChip } from '@/components/verification/VerificationChip';
import { EnquiryBlock } from '@/components/messaging/EnquiryBlock';
import { useAuth } from '@/lib/auth';
import { useInbox } from '@/lib/inbox';
import {
  bannerInput,
  bannerRoute,
  deletionTitle,
  greeting,
  homeChecklist,
  needsNewPrimary,
  P10_COPY,
  P10_SLOTS,
  type P10Slot,
} from '@/lib/dashboard';
import { formatTime } from '@/lib/dates';
import { supportMailto, websiteUrl } from '@/lib/links';
import { useProfessional } from '@/lib/professional';
import { chipState, useVerificationDashboard, verificationDraft } from '@/lib/verification';
import { color, size, space } from '@/theme';
import { useBellAction } from '../notifications/useBellAction';
import { useAccountAvatar } from '../AccountAvatar';
import { proBoardShown, ProBoardsBlock, useProBoard } from './ProBoardsBlock';
import { ProProjectsSection, proProjectsShown } from '../project-record/ProjectsList';
import { useProjects } from '@/lib/project-record';

function openSupport() {
  const url = supportMailto('Verification') ?? websiteUrl('/help');
  if (url) void Linking.openURL(url);
}

/**
 * P-10 Professional home (messaging-professional main sheet, P7-PLAN T31). The header carries
 * the verification chip while not verified (D-P7-21, D-P7-22); the page leads with the greeting
 * and the one verification banner, then what is missing, the 7-day counts and "Preview your
 * profile". Blocks are drawn from `P10_SLOTS` in order so P9 and Amendment A add theirs in
 * place. A failed refresh keeps the session's last answer with its time; nothing older than the
 * session is shown, so the banner is never guessed.
 */
export function ProfessionalHome() {
  const bell = useBellAction();
  const avatar = useAccountAvatar();
  const { state } = useAuth();
  const me = state.kind === 'signed_in' ? state.me : null;
  const offline = useOffline();
  const { pro, refresh: refreshPro } = useProfessional();
  const { dash, at, error, refresh, reload } = useVerificationDashboard();
  const [draft, setDraft] = useState<{ owner: string; fresh: boolean } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  // P-10 New enquiries (P9.13): the inbox's New filter, oldest first.
  const enquiries = useInbox(me ? `${me.id}|professional` : null, 'new');

  // The "Finish later" draft lives on this phone only; there is no draft state on the server.
  const owner = me?.id ?? null;
  const notStarted = dash?.banner.state === 'not_started';
  const readDraft = useCallback(() => {
    if (!owner || !notStarted) return;
    void verificationDraft.read(owner).then((r) => setDraft({ owner, fresh: r.kind === 'fresh' }));
  }, [owner, notStarted]);
  useEffect(readDraft, [readDraft]);
  const draftFresh = notStarted && draft?.owner === owner && draft.fresh;

  // Back from P-06, P-11, P-12 and the other tabs: read again without clearing the page.
  const first = useRef(true);
  const [boardsKey, setBoardsKey] = useState(0);
  const proBoard = useProBoard(boardsKey);
  const projects = useProjects(20, 'PR-13', boardsKey);
  useFocusEffect(
    useCallback(() => {
      if (first.current) {
        first.current = false;
        return;
      }
      refresh();
      refreshPro();
      readDraft();
      setBoardsKey((k) => k + 1);
    }, [refresh, refreshPro, readDraft]),
  );

  function pull() {
    setRefreshing(true);
    refresh();
    refreshPro();
    readDraft();
    enquiries.refresh();
    setBoardsKey((k) => k + 1);
    // The page re-reads in place; the spinner only acknowledges the gesture.
    setTimeout(() => setRefreshing(false), 600);
  }

  const chip = chipState(pro?.verification_status, dash);
  const name = me?.name ?? pro?.display_name ?? null;
  const go = (href: Href) => router.push(href);

  let body: ReactNode;
  if (!dash && error) {
    body = (
      <ErrorState
        title={P10_COPY.errorTitle}
        message={P10_COPY.errorBody}
        code={P10_COPY.errorCode}
        onRetry={reload}
      />
    );
  } else if (!dash) {
    // Header and greeting at once; after 300 ms the banner, three rows and two counts.
    body = (
      <Bones label={P10_COPY.loadingLabel}>
        <Bone height={space[80] + space[16]} />
        <Bone height={size.row} />
        <Bone height={size.row} />
        <Bone height={size.row} />
        <View style={styles.counts}>
          <View style={styles.flex}>
            <Bone height={space[64]} />
          </View>
          <View style={styles.flex}>
            <Bone height={space[64]} />
          </View>
        </View>
      </Bones>
    );
  } else {
    const banner = bannerInput(dash, draftFresh);
    const rows = homeChecklist(dash.missing_items, pro);
    const verified = dash.banner.state === 'verified';
    const slot: Record<P10Slot, () => ReactNode> = {
      deletion: () =>
        dash.deletion ? (
          <Banner
            tone="warning"
            title={deletionTitle(dash.deletion.execute_after)}
            message={P10_COPY.deletionBody}
            action={
              <Button
                label={P10_COPY.openAccount}
                variant="tertiary"
                size="sm"
                fullWidth={false}
                onPress={() => go('/account')}
              />
            }
          />
        ) : null,
      verification: () =>
        banner ? (
          <VerificationBanner
            input={banner}
            offline={offline}
            urgent={banner.state === 'rejected'}
            onAction={() => {
              const to = bannerRoute(banner);
              if (to) go(to);
              else openSupport();
            }}
          />
        ) : null,
      // Beneath the last known banner; it is not a verification banner (pro-verification).
      refresh: () =>
        error && !offline ? (
          <Banner
            tone="neutral"
            title={P10_COPY.refreshFailed}
            action={
              <Button
                label={P10_COPY.tryAgain}
                variant="tertiary"
                size="sm"
                fullWidth={false}
                onPress={refresh}
              />
            }
          />
        ) : null,
      new_primary: () =>
        needsNewPrimary(dash.missing_items) ? (
          <Banner
            tone="warning"
            title={P10_COPY.newPrimaryTitle}
            message={P10_COPY.newPrimaryBody}
            action={
              <Button
                label={P10_COPY.newPrimaryAction}
                variant="tertiary"
                size="sm"
                fullWidth={false}
                onPress={() => go('/onboarding/pro/category?from=edit')}
              />
            }
          />
        ) : null,
      checklist: () =>
        rows.length ? (
          <FinishList
            title={P10_COPY.checklistTitle}
            card
            items={rows.map((r) => ({ label: r.label, onPress: () => go(r.route) }))}
          />
        ) : null,
      // New enquiries with Reply (P9.13); with none, verified shows the calm empty block.
      enquiries: () =>
        enquiries.rows.length > 0 ? (
          <EnquiryBlock rows={enquiries.rows} total={enquiries.newTotal} offline={offline} />
        ) : verified ? (
          <Card style={styles.block}>
            <Text variant="title3" accessibilityRole="header">
              {P10_COPY.noEnquiriesTitle}
            </Text>
            <Text variant="small" tone="secondary">
              {P10_COPY.noEnquiriesBody}
            </Text>
            <View style={styles.start}>
              <Button
                label={P10_COPY.addProject}
                size="md"
                fullWidth={false}
                onPress={() => go('/portfolio')}
              />
            </View>
          </Card>
        ) : null,
      projects: () => (proProjectsShown(projects) ? <ProProjectsSection load={projects} /> : null),
      counts: () => (
        <WeekCounts
          counts={
            dash.counts
              ? { views: dash.counts.profile_views_7d, enquiries: dash.counts.enquiries_7d }
              : null
          }
        />
      ),
      purchases: () =>
        proBoardShown(proBoard.load) && proBoard.load ? (
          <ProBoardsBlock load={proBoard.load} onRetry={proBoard.retry} />
        ) : null,
      preview: () => (
        <View style={styles.start}>
          <Button
            label={P10_COPY.preview}
            variant="tertiary"
            size="sm"
            fullWidth={false}
            onPress={() => go('/onboarding/pro/preview')}
          />
        </View>
      ),
    };
    body = (
      <>
        {(offline || error) && at ? (
          <Text variant="caption" tone="tertiary">
            Last updated {formatTime(new Date(at))}
          </Text>
        ) : null}
        {P10_SLOTS.map((key) => {
          const node = slot[key]();
          return node ? (
            <View key={key} testID={`p10-${key}`}>
              {node}
            </View>
          ) : null;
        })}
      </>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top', 'left', 'right']}>
      <AppBar
        variant="root"
        actions={[bell]}
        avatar={avatar}
        status={
          chip ? (
            // The header verification chip opens P-11 (D-P7-21, D-P7-22, D-P7-106).
            <VerificationChip state={chip} onPress={() => go('/pro/verification')} />
          ) : undefined
        }
      />
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={pull}
            tintColor={color.textSecondary}
          />
        }
      >
        <Stack gap={16} style={styles.column}>
          <Text variant="title1" accessibilityRole="header">
            {greeting(name)}
          </Text>
          {body}
        </Stack>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: color.bgPage },
  scroll: {
    flexGrow: 1,
    paddingHorizontal: size.gutter,
    paddingTop: space[16],
    paddingBottom: space[48],
  },
  column: { width: '100%', maxWidth: size.readingMax, alignSelf: 'center' },
  block: { gap: space[8], padding: space[16] },
  start: { alignSelf: 'flex-start' },
  counts: { flexDirection: 'row', gap: space[12] },
  flex: { flex: 1 },
});
