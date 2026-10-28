import type { ConversationSummary } from '@tatva/contracts';
import { router, useLocalSearchParams } from 'expo-router';
import { CircleCheck, MessageCircle, WifiOff } from 'lucide-react-native';
import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { useAuth } from '@/lib/auth';
import { formatTime } from '@/lib/dates';
import { markConversationRead, useInbox, type InboxFilter } from '@/lib/inbox';
import { useProfessional } from '@/lib/professional';
import { color, size, space } from '@/theme';
import { useRootBar } from '../AccountAvatar';
import { Button } from '../Button';
import { Divider, FilterChip } from '../Display';
import { EmptyState } from '../EmptyState';
import { Screen } from '../Screen';
import { Banner, ErrorState, Skeleton, useOffline } from '../States';
import { Text } from '../Text';
import { ConversationRow } from './ConversationRow';
import { INBOX } from './copy';

/** Where a row was opened from, for `conversation_opened` (M-02 sends it; M-03 adds its own). */
export type OpenedFrom = 'M-01' | 'P-10' | 'H-11';

export function openConversation(c: ConversationSummary, from: OpenedFrom): void {
  markConversationRead(c.id);
  router.push({ pathname: '/messages/[id]', params: { id: c.id, from } });
}

/**
 * M-01 Inbox (tatva-messaging-homeowner m-01, tatva-messaging-professional, prompt 13.1;
 * MSG-001, MSG-008). A ruled list, latest activity first, for the active role only. The
 * professional face adds two chips, "All" and "New enquiries {n}" (oldest first, "Waiting
 * {age}"). No timer: focus, foreground and pull refresh it (D-P9-12). Rows on screen stay when a
 * refresh fails or the phone is offline, with "Last updated {time}". `onHold` is the read-only
 * inbox opened from A-17 (global states): a back arrow, no bottom bar and the on-hold notice.
 */
export function InboxScreen({ onHold = false }: { onHold?: boolean }) {
  const { state } = useAuth();
  const me = state.kind === 'signed_in' ? state.me : null;
  const side = me?.active_role === 'professional' ? 'professional' : 'homeowner';
  const pro = side === 'professional';
  const rootBar = useRootBar();
  const params = useLocalSearchParams<{ filter?: string }>();
  const asked: InboxFilter = params.filter === 'new' ? 'new' : 'all';
  const [filter, setFilter] = useState<InboxFilter>(asked);
  // P-10 "Reply" opens this tab on New enquiries; a later link may ask again.
  const [lastAsked, setLastAsked] = useState(asked);
  if (asked !== lastAsked) {
    setLastAsked(asked);
    setFilter(asked);
  }
  const owner = me ? `${me.id}|${side}` : null;
  const inbox = useInbox(owner, pro ? filter : 'all');
  const offline = useOffline();
  const now = new Date();

  const showAll = () => setFilter('all');
  const chips = pro ? (
    <View style={styles.chips} accessibilityRole="radiogroup">
      <FilterChip
        label={INBOX.all}
        selected={filter === 'all'}
        single
        onPress={() => setFilter('all')}
      />
      <FilterChip
        label={INBOX.newEnquiries(inbox.newTotal)}
        selected={filter === 'new'}
        single
        onPress={() => setFilter('new')}
      />
    </View>
  ) : null;

  let banner = null;
  if (onHold) {
    banner = <Banner tone="warning" title={INBOX.onHoldTitle} message={INBOX.onHoldBody} />;
  } else if (inbox.refreshFailed && !offline && !inbox.offline) {
    banner = pro ? (
      <Banner
        tone="warning"
        title={INBOX.refreshFailedPro}
        message={INBOX.refreshFailedProBody(formatTime(inbox.loadedAt ?? now))}
        action={<RetryButton label={INBOX.retry} onPress={inbox.refresh} />}
      />
    ) : (
      <Banner
        tone="warning"
        title={INBOX.refreshFailedHome}
        message={INBOX.refreshFailedHomeBody}
        action={<RetryButton label={INBOX.tryAgain} onPress={inbox.refresh} />}
      />
    );
  }
  const stale = (offline || inbox.offline) && inbox.loadedAt;

  let body;
  if (inbox.status === 'loading') {
    body = (
      <View style={styles.skeletons}>
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} preset="row" />
        ))}
      </View>
    );
  } else if (inbox.status === 'failed') {
    body =
      offline || inbox.offline ? (
        <EmptyState
          icon={WifiOff}
          title={INBOX.offlineTitle}
          body={INBOX.offlineBody}
          action={<RetryButton label={INBOX.tryAgain} onPress={inbox.refresh} />}
        />
      ) : (
        <ErrorState
          title={pro ? INBOX.errorPro : INBOX.errorHome}
          message={INBOX.errorBody}
          code={pro ? INBOX.errorCode : undefined}
          onRetry={inbox.refresh}
        />
      );
  } else if (inbox.rows.length === 0) {
    body = <Empty pro={pro} filter={filter} onShowAll={showAll} />;
  } else {
    body = (
      <View style={styles.list} accessibilityRole="list">
        {inbox.rows.map((c) => (
          <View key={c.id}>
            <ConversationRow
              conversation={c}
              showNewPill={pro}
              waiting={pro && filter === 'new'}
              now={now}
              onPress={() => openConversation(c, 'M-01')}
            />
            <Divider />
          </View>
        ))}
        {inbox.hasMore ? (
          <View style={styles.more}>
            <Button
              label={INBOX.loadMore}
              variant="secondary"
              size="sm"
              fullWidth={false}
              loading={inbox.loadingMore}
              disabled={offline}
              onPress={inbox.loadMore}
            />
          </View>
        ) : null}
      </View>
    );
  }

  return (
    <Screen
      title={INBOX.title}
      appBar={onHold ? { variant: 'back', onBack: () => router.back() } : rootBar}
      refreshing={inbox.refreshing}
      onRefresh={inbox.refresh}
    >
      {banner}
      {chips}
      {stale ? (
        <Text variant="caption" tone="tertiary">
          {INBOX.lastUpdated(formatTime(inbox.loadedAt ?? now))}
        </Text>
      ) : null}
      {body}
    </Screen>
  );
}

function RetryButton({ label, onPress }: { label: string; onPress: () => void }) {
  return <Button label={label} variant="secondary" size="sm" fullWidth={false} onPress={onPress} />;
}

/** First run per role, and the cleared New enquiries filter (global states, three voices). */
function Empty({
  pro,
  filter,
  onShowAll,
}: {
  pro: boolean;
  filter: InboxFilter;
  onShowAll: () => void;
}) {
  if (!pro) {
    return (
      <EmptyState
        icon={MessageCircle}
        title={INBOX.emptyHomeTitle}
        body={INBOX.emptyHomeBody}
        action={<Button label={INBOX.discover} onPress={() => router.navigate('/')} />}
      />
    );
  }
  if (filter === 'new') {
    return (
      <View style={styles.cleared}>
        <Text variant="body">{INBOX.newEmpty}</Text>
        <View style={styles.start}>
          <Button
            label={INBOX.showAll}
            variant="tertiary"
            size="sm"
            fullWidth={false}
            onPress={onShowAll}
          />
        </View>
      </View>
    );
  }
  return <ProEmpty />;
}

function ProEmpty() {
  const { pro } = useProfessional();
  const verified = pro?.verification_status === 'verified';
  return verified ? (
    <EmptyState
      icon={MessageCircle}
      title={INBOX.emptyProTitle}
      body={INBOX.emptyProVerified}
      action={
        <Button label={INBOX.improvePortfolio} onPress={() => router.navigate('/portfolio')} />
      }
    />
  ) : (
    <EmptyState
      icon={CircleCheck}
      title={INBOX.emptyProTitle}
      body={INBOX.emptyProUnverified}
      action={
        <Button
          label={INBOX.checkVerification}
          variant="secondary"
          onPress={() => router.push('/pro/verification')}
        />
      }
    />
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', gap: space[8] },
  // Rows run edge to edge on the page's ivory ground, ruled by hairlines, like the sheet's
  // "ruled list on ivory" (no raised rows).
  list: {
    marginHorizontal: -size.gutter,
    borderTopWidth: size.hairline,
    borderTopColor: color.borderSubtle,
  },
  skeletons: { gap: space[16] },
  more: { alignItems: 'center', paddingVertical: space[16] },
  cleared: { gap: space[8] },
  start: { alignItems: 'flex-start' },
});
