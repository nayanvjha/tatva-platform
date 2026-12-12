import { featureOn, featureState, useFeatures } from '@/lib/features';
import { router } from 'expo-router';
import { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Divider, ListRow } from '@/components/Display';
import { PushedScreen } from '@/components/PushedScreen';
import { Banner, Skeleton } from '@/components/States';
import { Text } from '@/components/Text';
import { useAiStatus } from '@/lib/ai';
import { useAuth } from '@/lib/auth';
import { useIsOffline } from '@/lib/connection';
import { space } from '@/theme';
import { AIConsentSheet } from './AIConsentSheet';
import { AIStatePanel } from './AIStatePanel';
import { WALL_START, WORKSPACE_START } from './redesign-copy';
import { BRIEF_START } from './brief-copy';
import { CREDITS, HUB, type AiStateAction, type AiStateName } from './copy';
import { START } from './room-copy';
import { RoomStartCard } from './RoomStartCard';
import { UsageMeter } from './UsageMeter';
import { useAiConsent } from './useAiConsent';

function leave() {
  if (router.canGoBack()) router.back();
  else router.replace('/');
}

/**
 * AI-01 Design with AI, the shell (prompt 66.1, prompt 09 section 9): the hub frame with the
 * headline, the state panel host, the UsageMeter, the "My Tatva AI designs" entry and the honesty note.
 * The capability cards start hidden: each shows behind its own switch. "Start from a room photo"
 * (TB2.4) shows while `room_analysis` is enabled, and stays visible but says why while offline or
 * paused. On first use the AIConsentSheet opens; "Not now" leaves the declined state with its
 * manual path, and tapping the card reopens the sheet before anything leaves the phone.
 */
export function AiHub() {
  const { state: auth } = useAuth();
  const me = auth.kind === 'signed_in' ? auth.me : null;
  const role = me?.active_role === 'professional' ? 'professional' : 'homeowner';
  const offline = useIsOffline();
  const features = useFeatures();
  const { status, failed, reload } = useAiStatus();
  const consent = useAiConsent({ status, role, onChanged: reload });
  const suspended = me !== null && (me.status === 'suspended' || me.suspension !== null);

  const needsConsent = status !== null && (status.consent.required || !status.consent.given_at);
  const shownOnce = useRef(false);
  const { openFirstUse } = consent;
  useEffect(() => {
    if (!needsConsent || shownOnce.current || suspended || offline) return;
    if (status && (status.paused || !status.enabled)) return;
    shownOnce.current = true;
    openFirstUse();
  }, [needsConsent, suspended, offline, status, openFirstUse]);

  // EC-003 (D-EC-02): room reading is ON but no real AI provider is set up here.
  const notSetUp = featureState(features, 'photo_analysis') === 'not_set_up';
  let panel: AiStateName | null = null;
  if (offline) panel = 'offline';
  else if (suspended) panel = 'account_restricted';
  else if (notSetUp && role === 'homeowner') panel = 'not_set_up';
  else if (status && (status.paused || !status.enabled)) panel = 'service_paused';
  else if (needsConsent && consent.declined) panel = 'consent_declined';
  // While the sheet is open it is the "Consent needed" state itself (68.2); no second copy behind it.
  else if (needsConsent && !consent.sheet.visible) panel = 'consent_needed';

  function onAction(a: AiStateAction) {
    switch (a) {
      case 'agree':
      case 'turn_on':
      case 'turn_on_again':
        consent.openFirstUse();
        return;
      case 'not_now':
        consent.sheet.onNotNow();
        return;
      case 'see_details':
        router.push('/suspended');
        return;
      default:
        leave();
    }
  }

  const live = status?.capabilities.room_redesign;
  const reading = status?.capabilities.room_analysis;
  // EC-008 (spec 12.4 item 1): while reading is not set up, the card still opens AI-02, where the
  // photos are saved in a room (`room_upload`) and the screen says reading is not ready.
  const uploadOnly = notSetUp && featureState(features, 'room_upload') === 'on';
  // ARD 04B: the AI Redesign workspace (D-ARD-01), shown while `ai_workspace` is not off. It opens
  // the projects list; consent is asked at the photo or at Generate, where something is sent.
  const showWorkspace = role === 'homeowner' && !suspended && featureOn(features, 'ai_workspace');
  // T2-1: with the workspace on it is the one way in to a room design; the older photo and wall
  // cards (reading only, then a moodboard) are hidden so nobody lands in the path without a design.
  const showStart =
    role === 'homeowner' &&
    !suspended &&
    !showWorkspace &&
    (!!reading?.enabled || (!!status?.paused && !!reading) || uploadOnly);
  const startReason = offline ? START.offline : status?.paused ? START.paused : null;
  function onStart() {
    if (needsConsent) consent.openFirstUse();
    else router.push('/ai/room-photo');
  }
  // TB-3: "Start from a brief" shows while `design_brief` is enabled, like the photo card.
  const brief = status?.capabilities.design_brief;
  const showBrief =
    role === 'homeowner' && !suspended && (!!brief?.enabled || (!!status?.paused && !!brief));
  const briefReason = offline ? BRIEF_START.offline : status?.paused ? BRIEF_START.paused : null;
  function onBrief() {
    if (needsConsent) consent.openFirstUse();
    else router.push('/ai/brief/new');
  }
  // Wall Studio: "Design your wall" opens the photo step and goes straight to the redesign setup.
  const showWall =
    role === 'homeowner' &&
    !suspended &&
    !showWorkspace &&
    (!!live?.enabled || (!!status?.paused && !!live));
  function onWall() {
    if (needsConsent) consent.openFirstUse();
    else router.push({ pathname: '/ai/room-photo', params: { intent: 'redesign' } });
  }
  const designsTitle = role === 'professional' ? HUB.myDesignsPro : HUB.myDesigns;

  return (
    <PushedScreen title={HUB.title}>
      <View style={styles.hero}>
        <Text variant="eyebrow" tone="tertiary">
          {HUB.eyebrow}
        </Text>
        <Text variant="display" accessibilityRole="header">
          {HUB.headline}
        </Text>
        <Text variant="body" tone="secondary">
          {HUB.lead}
        </Text>
      </View>

      {status === null && !failed && !offline ? <Skeleton lines={2} /> : null}
      {failed && !offline ? (
        <Banner
          tone="neutral"
          title={HUB.statusFailed}
          action={
            <Button
              label="Try again"
              variant="tertiary"
              size="sm"
              fullWidth={false}
              onPress={reload}
            />
          }
        />
      ) : null}
      {panel ? <AIStatePanel state={panel} role={role} onAction={onAction} /> : null}

      {showWorkspace ? (
        <RoomStartCard
          onPress={() => router.push('/ai/workspace')}
          title={WORKSPACE_START.title}
          sub={WORKSPACE_START.sub}
          icon="ai"
          testID="ai-start-workspace"
        />
      ) : null}
      {showWall ? (
        <RoomStartCard
          onPress={onWall}
          disabledReason={startReason}
          title={WALL_START.title}
          sub={WALL_START.sub}
          icon="ai"
          testID="ai-start-wall"
        />
      ) : null}
      {showStart ? <RoomStartCard onPress={onStart} disabledReason={startReason} /> : null}
      {showBrief ? (
        <RoomStartCard
          onPress={onBrief}
          disabledReason={briefReason}
          title={BRIEF_START.title}
          sub={BRIEF_START.sub}
          icon="document"
          testID="ai-start-brief"
        />
      ) : null}

      <UsageMeter status={live} kind={role === 'professional' ? 'drafts' : 'designs'} />

      <ListRow title={designsTitle} icon="history" onPress={() => router.push('/ai/history')} />
      {/* P2.7: the credits ledger, only while `features.credits` (G-24, off by default) is on. */}
      {featureOn(features, 'credits') ? (
        <ListRow title={CREDITS.hubRow} icon="score" onPress={() => router.push('/ai/credits')} />
      ) : null}

      <Divider />
      <Text variant="caption" tone="tertiary">
        {HUB.honesty}
      </Text>

      <AIConsentSheet {...consent.sheet} />
    </PushedScreen>
  );
}

const styles = StyleSheet.create({
  hero: { gap: space[8], paddingTop: space[8] },
});
