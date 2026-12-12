import type { CreditLedgerEntry } from '@tatva/contracts';
import { Icon, type IconName } from '@tatva/icons/native';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Divider, ListRow, StatusPill } from '@/components/Display';
import { PushedScreen } from '@/components/PushedScreen';
import { Banner, ErrorState, Skeleton } from '@/components/States';
import { Text } from '@/components/Text';
import { useIsOffline } from '@/lib/connection';
import { creditsApi, loadCredits, type CreditsLoad } from '@/lib/credits';
import { formatDay, formatTime } from '@/lib/dates';
import { color, size, space } from '@/theme';
import { PAYMENTS_NOT_SET_UP } from '@tatva/contracts';
import { CAPABILITY_NAME, CREDITS } from './copy';

type Tone = 'success' | 'warning' | 'neutral';
const PILL: Record<CreditLedgerEntry['kind'], { tone: Tone; icon: IconName }> = {
  grant: { tone: 'success', icon: 'add' },
  starter: { tone: 'success', icon: 'add' },
  refund: { tone: 'success', icon: 'add' },
  revoke: { tone: 'warning', icon: 'minus' },
  charge: { tone: 'neutral', icon: 'minus' },
};

/** The row title: the capability for a run's charge or refund, else who changed the balance. */
export function entryTitle(e: CreditLedgerEntry): string {
  if ((e.kind === 'charge' || e.kind === 'refund') && e.capability)
    return `${CREDITS.kind[e.kind]}, ${CAPABILITY_NAME[e.capability].title}`;
  return CREDITS.kind[e.kind];
}

function EntryRow({ entry }: { entry: CreditLedgerEntry }) {
  const pill = PILL[entry.kind];
  const label = CREDITS.pill[entry.kind](Math.abs(entry.amount));
  const runId = entry.ai_run_id;
  return (
    <ListRow
      testID={`credit-entry-${entry.id}`}
      title={entryTitle(entry)}
      supporting={formatDay(entry.created_at)}
      trailing={<StatusPill tone={pill.tone} icon={pill.icon} label={label} />}
      accessibilityLabel={[entryTitle(entry), formatDay(entry.created_at), label].join(', ')}
      // A run's entry opens that run in My Tatva AI designs; staff entries have nowhere to go.
      onPress={
        runId ? () => router.push({ pathname: '/ai/history', params: { focus: runId } }) : undefined
      }
    />
  );
}

/**
 * Design parity P2.7, screens 042 (credits) and 043 (offline): the balance, what runs still going
 * hold, what a new run can use, and every entry, newest first. A read over the G-24 routes the web
 * already uses; no new backend. Offline shows the last good copy with the time it was read, and
 * Refresh is off with the reason. No buy, top-up or rupee figure: payments are not set up
 * (MVP-D-002), so the screen says so in the contract's own words.
 */
export function AiCredits() {
  const offline = useIsOffline();
  const [load, setLoad] = useState<CreditsLoad>({ kind: 'loading' });
  const [readAt, setReadAt] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [more, setMore] = useState<CreditLedgerEntry[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [moreBusy, setMoreBusy] = useState(false);

  useEffect(() => {
    let active = true;
    void loadCredits().then((l) => {
      if (!active) return;
      setLoad(l);
      setMore([]);
      if (l.kind === 'ready') {
        setReadAt(l.cached ? l.savedAt : new Date().toISOString());
        setNext(l.snapshot.ledger.next_cursor);
      }
    });
    return () => {
      active = false;
    };
  }, [attempt]);
  const refresh = useCallback(() => setAttempt((a) => a + 1), []);

  async function showMore() {
    if (!next) return;
    setMoreBusy(true);
    try {
      const page = await creditsApi.ledger(next);
      setMore((m) => [...m, ...page.data]);
      setNext(page.next_cursor);
    } catch {
      // The button stays; a later tap tries again.
    } finally {
      setMoreBusy(false);
    }
  }

  if (load.kind === 'loading')
    return (
      <PushedScreen title={CREDITS.title}>
        <Skeleton lines={4} />
      </PushedScreen>
    );
  if (load.kind === 'failed')
    return (
      <PushedScreen title={CREDITS.title}>
        <ErrorState
          title={CREDITS.loadFailedTitle}
          message={CREDITS.loadFailedBody}
          onRetry={refresh}
        />
      </PushedScreen>
    );

  const { balance, ledger } = load.snapshot;
  const entries = [...ledger.data, ...more];
  const stale = offline || load.cached;

  return (
    <PushedScreen title={CREDITS.title}>
      {stale && readAt ? (
        <Banner
          tone="warning"
          icon="offline"
          title={offline ? CREDITS.offlineTitle : CREDITS.cachedTitle}
          message={CREDITS.offlineBody(formatTime(readAt))}
        />
      ) : null}
      {!balance.enabled ? (
        <Text variant="small" tone="secondary">
          {CREDITS.off}
        </Text>
      ) : null}

      <View testID="credits-summary">
        <ListRow title={CREDITS.balance} value={String(balance.balance)} />
        <ListRow title={CREDITS.held} value={String(balance.held)} />
        <ListRow title={CREDITS.ready} value={String(balance.available)} />
      </View>

      <Text variant="title3" accessibilityRole="header" style={styles.heading}>
        {CREDITS.entries}
      </Text>
      {entries.length === 0 ? (
        <Text variant="body" tone="secondary">
          {CREDITS.empty}
        </Text>
      ) : (
        <View accessibilityLabel={CREDITS.entries}>
          {entries.map((e) => (
            <EntryRow key={e.id} entry={e} />
          ))}
        </View>
      )}
      {next ? (
        <Button
          label={CREDITS.showMore}
          variant="tertiary"
          disabled={offline}
          loading={moreBusy}
          onPress={() => void showMore()}
        />
      ) : null}

      <Divider />
      <View style={styles.note}>
        <Icon name="status-info" size={size.iconSm} color={color.textTertiary} />
        <Text variant="small" tone="secondary">
          {PAYMENTS_NOT_SET_UP}
        </Text>
      </View>
      <Button
        label={CREDITS.refresh}
        icon="refresh"
        variant="secondary"
        disabled={offline}
        reason={offline ? CREDITS.offlineRefresh : undefined}
        onPress={refresh}
      />
    </PushedScreen>
  );
}

const styles = StyleSheet.create({
  heading: { paddingTop: space[16] },
  note: { flexDirection: 'row', alignItems: 'center', gap: space[8] },
});
