import { HomeFeed, type ProfessionalCard as Card } from '@tatva/contracts';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { LayoutDashboard, UsersRound } from 'lucide-react-native';
import { useCallback, useRef, useState, type ReactNode } from 'react';
import { Linking, ScrollView, StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { H11 } from '@/components/messaging/copy';
import { ConversationRow } from '@/components/messaging/ConversationRow';
import { openConversation } from '@/components/messaging/InboxScreen';
import { HOME } from '@/components/discovery/copy';
import {
  ProfessionalCard,
  ProfessionalCardSkeleton,
} from '@/components/discovery/ProfessionalCard';
import { openProfile } from '@/components/discovery/ResultParts';
import { Card as Panel, Divider } from '@/components/Display';
import { Dialog } from '@/components/Overlays';
import { Bones } from '@/components/pro/parts';
import { useBellAction } from '@/components/notifications/useBellAction';
import { Screen } from '@/components/Screen';
import { ErrorState, useOffline } from '@/components/States';
import { Text } from '@/components/Text';
import { useAuth } from '@/lib/auth';
import { useAppFlags } from '@/lib/boards';
import { P10_COPY } from '@/lib/dashboard';
import { formatTime } from '@/lib/dates';
import { discoveryApi, usePublicRead } from '@/lib/discovery';
import { siteUrl } from '@/lib/links';
import { useProfessionalRole } from '@/lib/pro-onboarding';
import { useSignInFlow } from '@/lib/sign-in-flow';
import { color, radius, size, space } from '@/theme';
import { FeatureTile } from './FeatureTile';
import canvasPhoto from '../../../assets/home/canvas.jpg';
import professionalsPhoto from '../../../assets/home/professionals.jpg';

const SCREEN = 'H-10';
/** With one or two professionals "See all" is absent (H-10 "Two professionals only"). */
const RAIL_FROM = 3;
/** H-11 "Conversation only": at most two rows (tatva-home-navigation). */
const H11_ROWS = 2;

/** One block of Home. A1 (hub redesign) replaces or adds slots without rewriting the screen. */
export interface HomeSlot {
  key: 'conversations' | 'area' | 'tiles' | 'near_you' | 'how_it_works';
  node: ReactNode;
}

function openDiscover(params: { category?: string; area?: 'all' } = {}) {
  router.navigate({ pathname: '/', params });
}

/**
 * H-10 Home (prompt 70.1, Amendment A; first-open release D-FO): greeting in display type, purpose
 * line, the H-04 area card until it is answered, the door tiles, "Verified professionals near
 * {area}" as one rail of compact cards, and "How Tatva works". No search field and no trades row on
 * Home (70.1 rationale; search lives in Discover and Canvas). Doors: the Professionals Lead tile,
 * then Canvas full width at 16:9 while Shop is not built (H-10 "Shop not launched in a build"),
 * shown only when `features.canvas` or `features.boards` is on. The Design with AI band waits for
 * `features.ai`. Once conversations exist, H-11 leads with "Pick up where you left off" and the
 * doors follow in their Small variant (D-P8-40). The tiles render from bundled photographs, so the
 * page is never empty while the rail loads, fails or has no one yet.
 */
export function HomeownerHome() {
  const { state } = useAuth();
  const { areaPromptHidden } = useSignInFlow();
  const params = useLocalSearchParams<{ as?: string; welcome?: string }>();
  const offline = useOffline();
  const [stayed, setStayed] = useState(false);
  const read = usePublicRead('home', discoveryApi.home, HomeFeed);
  const flags = useAppFlags();
  const bell = useBellAction();
  const { retry } = read;
  // Back on Home (after H-04 saved an area): read again; the cards on screen stay meanwhile.
  const focused = useRef(false);
  useFocusEffect(
    useCallback(() => {
      if (focused.current) retry();
      focused.current = true;
    }, [retry]),
  );
  if (state.kind !== 'signed_in') return null;
  const me = state.me;
  const first = me.name?.split(' ')[0] ?? null;
  const welcome = params.welcome === '1';
  // P-10 "Active role is homeowner": a link to the professional home asks before switching,
  // never a silent switch (D-P7-112).
  const askSwitch = params.as === 'professional' && me.roles.includes('professional') && !stayed;

  const feed = read.data;
  const locality = feed?.near_you.locality ?? null;
  const cards = feed?.near_you.professionals ?? [];
  const heading = locality ? HOME.near(locality.name) : HOME.inGurugram;

  let near: ReactNode;
  if (read.status === 'loading' && !feed) {
    near = (
      <Bones label={HOME.loading}>
        <View style={styles.rail}>
          <ProfessionalCardSkeleton variant="compact" />
          <ProfessionalCardSkeleton variant="compact" />
        </View>
      </Bones>
    );
  } else if (!feed) {
    near = (
      <ErrorState
        variant="region"
        title={HOME.failed}
        message={HOME.failedBody}
        onRetry={offline ? undefined : retry}
      />
    );
  } else if (cards.length === 0) {
    near = (
      <View style={styles.empty}>
        <Text variant="body">{HOME.empty(locality?.name ?? 'Gurugram')}</Text>
        {locality ? (
          <Button
            label={HOME.seeAllGurugram}
            variant="tertiary"
            size="sm"
            fullWidth={false}
            onPress={() => openDiscover({ area: 'all' })}
          />
        ) : null}
      </View>
    );
  } else {
    // One rail of compact cards bleeding to the right edge (70.1 "Rail cards 240 wide").
    near = (
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.bleed}
        contentContainerStyle={styles.rail}
        accessibilityRole="list"
        accessibilityLabel={heading}
      >
        {(cards as Card[]).map((c) => (
          <ProfessionalCard
            key={c.id}
            card={c}
            variant="compact"
            onPress={() => openProfile(c, SCREEN)}
          />
        ))}
      </ScrollView>
    );
  }

  const conversations = (feed?.conversations ?? []).slice(0, H11_ROWS);
  const slots: HomeSlot[] = [];
  if (conversations.length > 0)
    // H-11 "Pick up where you left off" (D-P8-40, P9.13): conversation rows only; order, board
    // and AI rows join with Amendment A (A3, A7, A9).
    slots.push({
      key: 'conversations',
      node: (
        <View style={styles.section}>
          <Text variant="title2" accessibilityRole="header">
            {H11.title}
          </Text>
          {(offline || read.fromCache) && read.loadedAt ? (
            <Text variant="caption" tone="tertiary">
              {`Last updated ${formatTime(read.loadedAt)}`}
            </Text>
          ) : null}
          <View style={styles.conversations} accessibilityRole="list">
            {conversations.map((c) => (
              <View key={c.id}>
                <ConversationRow conversation={c} onPress={() => openConversation(c, 'H-11')} />
                <Divider />
              </View>
            ))}
          </View>
          <View style={styles.start}>
            <Button
              label={H11.allMessages}
              variant="tertiary"
              size="sm"
              fullWidth={false}
              onPress={() => router.navigate('/messages')}
            />
          </View>
        </View>
      ),
    });
  if (!me.onboarding.homeowner_done && !areaPromptHidden)
    slots.push({
      key: 'area',
      // H-04 asked in context (MVP-D-119); once saved it moves to Account.
      node: (
        <Panel style={styles.areaCard}>
          <Text variant="title3">{HOME.areaTitle}</Text>
          <Text variant="small" tone="secondary">
            {HOME.areaBody}
          </Text>
          <View style={styles.start}>
            <Button
              label={HOME.areaAction}
              variant="secondary"
              size="sm"
              fullWidth={false}
              onPress={() => router.push('/locality')}
            />
          </View>
        </Panel>
      ),
    });
  slots.push({
    key: 'tiles',
    node: (
      <HomeTiles
        canvas={flags.canvas || flags.boards}
        small={conversations.length > 0}
        onProfessionals={() => openDiscover()}
        onCanvas={() => router.navigate('/canvas')}
      />
    ),
  });
  slots.push({
    key: 'near_you',
    node: (
      <View style={styles.section}>
        <View style={styles.headingRow}>
          <View style={styles.flex}>
            <Text variant="title2" accessibilityRole="header">
              {heading}
            </Text>
            {locality && cards.length > 0 ? (
              <Text variant="caption" tone="tertiary">
                {HOME.reason}
              </Text>
            ) : null}
            {(offline || read.fromCache) && read.loadedAt ? (
              <Text variant="caption" tone="tertiary">
                {`Last updated ${formatTime(read.loadedAt)}`}
              </Text>
            ) : null}
          </View>
          {cards.length >= RAIL_FROM ? (
            <Button
              label={HOME.seeAll}
              variant="tertiary"
              size="sm"
              fullWidth={false}
              onPress={() => openDiscover()}
            />
          ) : null}
        </View>
        {near}
      </View>
    ),
  });
  slots.push({
    key: 'how_it_works',
    node: (
      <View style={styles.how}>
        <Text variant="eyebrow" tone="tertiary" accessibilityRole="header">
          {HOME.howTitle}
        </Text>
        {HOME.how.map((line) => (
          <View key={line}>
            <Divider />
            <Text variant="body" style={styles.howLine}>
              {line}
            </Text>
          </View>
        ))}
        <Divider />
        <View style={styles.start}>
          <Button
            label={HOME.howLink}
            variant="tertiary"
            size="sm"
            fullWidth={false}
            disabled={offline}
            onPress={() => void Linking.openURL(siteUrl('/trust')).catch(() => undefined)}
          />
        </View>
      </View>
    ),
  });

  return (
    <Screen
      title={welcome ? HOME.welcome(first) : HOME.hello(first)}
      titleVariant={conversations.length > 0 ? 'title1' : 'display'}
      appBar={{ variant: 'root', actions: [bell] }}
      refreshing={read.status === 'loading' && !!feed}
      onRefresh={offline ? undefined : retry}
    >
      <Text variant="bodyLg" tone="secondary" style={styles.line}>
        {welcome ? HOME.welcomeLine : flags.canvas || flags.boards ? HOME.lineIdeas : HOME.line}
      </Text>
      {slots.map((s) => (
        <View key={s.key}>{s.node}</View>
      ))}
      {askSwitch ? <RoleSwitchPrompt onStay={() => setStayed(true)} /> : null}
    </Screen>
  );
}

/**
 * The doors, "1, 2, 1" in the sheet. Without Shop the Canvas door takes the full width at 16:9;
 * without Canvas the Professionals Lead tile stands alone. Tiles are a list named "Explore Tatva".
 */
function HomeTiles({
  canvas,
  small,
  onProfessionals,
  onCanvas,
}: {
  canvas: boolean;
  small: boolean;
  onProfessionals: () => void;
  onCanvas: () => void;
}) {
  return (
    <View
      style={[styles.tiles, small && styles.tilesAfterList]}
      accessibilityRole="list"
      accessibilityLabel={HOME.tilesLabel}
    >
      <FeatureTile
        variant="lead"
        small={small}
        title={HOME.tiles.professionals.title}
        description={HOME.tiles.professionals.body}
        icon={UsersRound}
        image={professionalsPhoto}
        onPress={onProfessionals}
      />
      {canvas ? (
        <FeatureTile
          variant="band"
          small={small}
          title={HOME.tiles.canvas.title}
          description={HOME.tiles.canvas.body}
          icon={LayoutDashboard}
          image={canvasPhoto}
          onPress={onCanvas}
        />
      ) : null}
    </View>
  );
}

function RoleSwitchPrompt({ onStay }: { onStay: () => void }) {
  const role = useProfessionalRole();
  return (
    <Dialog
      visible
      title={P10_COPY.roleTitle}
      body={P10_COPY.roleBody}
      confirmLabel={P10_COPY.roleConfirm}
      submittingLabel="Switching"
      cancelLabel={P10_COPY.roleStay}
      submitting={role.switching}
      error={role.error}
      onConfirm={() => void role.switchToProfessional()}
      onCancel={onStay}
    />
  );
}

const styles = StyleSheet.create({
  line: { marginTop: -space[16] },
  areaCard: { gap: space[8], backgroundColor: color.surfaceSelected, borderWidth: 0 },
  start: { alignSelf: 'flex-start', marginTop: space[4] },
  section: { gap: space[16], paddingTop: space[16] },
  conversations: {
    marginHorizontal: -size.gutter,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.borderSubtle,
  },
  headingRow: { flexDirection: 'row', alignItems: 'flex-start', gap: space[8] },
  flex: { flex: 1, gap: space[4] },
  bleed: { marginRight: -size.gutter },
  rail: { flexDirection: 'row', gap: space[12], paddingRight: size.gutter },
  tiles: { gap: space[12] },
  tilesAfterList: { paddingTop: space[8] },
  empty: {
    gap: space[8],
    padding: space[16],
    borderRadius: radius.tile,
    backgroundColor: color.bgSubtle,
  },
  how: { gap: space[8], paddingTop: space[16] },
  howLine: { paddingVertical: space[12] },
});
