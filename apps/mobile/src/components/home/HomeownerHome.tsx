import { HomeFeed, type CategoryRef, type ProfessionalCard as Card } from '@tatva/contracts';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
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
import { TradeMarks } from '@/components/discovery/TradeMarks';
import { Card as Panel, Divider } from '@/components/Display';
import { Dialog } from '@/components/Overlays';
import { Bones } from '@/components/pro/parts';
import { Screen } from '@/components/Screen';
import { SearchField } from '@/components/SearchField';
import { ErrorState, useOffline } from '@/components/States';
import { Text } from '@/components/Text';
import { useAuth } from '@/lib/auth';
import { P10_COPY } from '@/lib/dashboard';
import { formatTime } from '@/lib/dates';
import { discoveryApi, useListedTrades, usePublicRead } from '@/lib/discovery';
import { siteUrl } from '@/lib/links';
import { useProfessionalRole } from '@/lib/pro-onboarding';
import { useSignInFlow } from '@/lib/sign-in-flow';
import { color, radius, size, space } from '@/theme';

const SCREEN = 'H-10';
/** With one or two professionals the rail is not drawn and "See all" is absent (H-10 frame). */
const RAIL_FROM = 3;
/** H-11 "Conversation only": at most two rows (tatva-home-navigation). */
const H11_ROWS = 2;

/** One block of Home. A1 (hub redesign) replaces or adds slots without rewriting the screen. */
export interface HomeSlot {
  key: 'conversations' | 'area' | 'search' | 'trades' | 'near_you' | 'how_it_works';
  node: ReactNode;
}

function openDiscover(params: { category?: string; area?: 'all' } = {}) {
  router.navigate({ pathname: '/', params });
}

/**
 * H-10 Home, the basic homeowner face (prompt 07.1; P8 phase 3.8): greeting, purpose line, the
 * search link into H-31, the H-04 area card until it is answered, the trades row, "Verified
 * professionals near {area}" as a lead card and a rail, and "How Tatva works". Since P9 the
 * H-11 "Pick up where you left off" slot leads once conversations exist (D-P8-40). The blocks are ordered slots
 * (`HomeSlot`) so the Amendment A hub can replace them. Tiles, bands, Shop and the cart are A1.
 */
export function HomeownerHome() {
  const { state } = useAuth();
  const { areaPromptHidden } = useSignInFlow();
  const params = useLocalSearchParams<{ as?: string; welcome?: string }>();
  const offline = useOffline();
  const [stayed, setStayed] = useState(false);
  const read = usePublicRead('home', discoveryApi.home, HomeFeed);
  const trades = useListedTrades();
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
  const tradeList: CategoryRef[] = feed?.categories ?? trades.value ?? [];
  const heading = locality ? HOME.near(locality.name) : HOME.inGurugram;

  let near: ReactNode;
  if (read.status === 'loading' && !feed) {
    near = (
      <Bones label={HOME.loading}>
        <ProfessionalCardSkeleton variant="lead" />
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
    const [lead, ...rest] = cards as [Card, ...Card[]];
    near = (
      <View style={styles.cards}>
        <ProfessionalCard card={lead} variant="lead" onPress={() => openProfile(lead, SCREEN)} />
        {cards.length >= RAIL_FROM ? (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.rail}
            accessibilityRole="list"
            accessibilityLabel={heading}
          >
            {rest.map((c) => (
              <ProfessionalCard
                key={c.id}
                card={c}
                variant="compact"
                onPress={() => openProfile(c, SCREEN)}
              />
            ))}
          </ScrollView>
        ) : (
          rest.map((c) => (
            <ProfessionalCard key={c.id} card={c} onPress={() => openProfile(c, SCREEN)} />
          ))
        )}
      </View>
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
  slots.push({
    key: 'search',
    node: (
      <SearchField
        value=""
        onChangeText={() => undefined}
        label={HOME.searchLabel}
        placeholder={HOME.search}
        onPressLink={() => router.push({ pathname: '/discover/results', params: { focus: '1' } })}
        disabled={offline}
        disabledReason="Search needs a connection."
      />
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
  if (tradeList.length > 0)
    slots.push({
      key: 'trades',
      node: (
        <TradeMarks
          trades={tradeList}
          selectedId={null}
          onSelect={(id) => id && openDiscover({ category: id })}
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
      refreshing={read.status === 'loading' && !!feed}
      onRefresh={offline ? undefined : retry}
    >
      <Text variant="bodyLg" tone="secondary" style={styles.line}>
        {welcome ? HOME.welcomeLine : HOME.line}
      </Text>
      {slots.map((s) => (
        <View key={s.key}>{s.node}</View>
      ))}
      {askSwitch ? <RoleSwitchPrompt onStay={() => setStayed(true)} /> : null}
    </Screen>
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
  cards: { gap: space[12] },
  rail: { flexDirection: 'row', gap: space[12], paddingRight: space[20] },
  empty: {
    gap: space[8],
    padding: space[16],
    borderRadius: radius.tile,
    backgroundColor: color.bgSubtle,
  },
  how: { gap: space[8], paddingTop: space[16] },
  howLine: { paddingVertical: space[12] },
});
