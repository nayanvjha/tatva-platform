import type { BlockedUser } from '@tatva/contracts';
import { UserX } from 'lucide-react-native';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { EmptyState } from '@/components/EmptyState';
import { useToast } from '@/components/Overlays';
import { PushedScreen } from '@/components/PushedScreen';
import { BlockedPersonRow, UnblockDialog } from '@/components/safety/BlockedPersonRow';
import { BLOCKED } from '@/components/safety/copy';
import { ErrorState, Skeleton, useOffline } from '@/components/States';
import { Text } from '@/components/Text';
import { safetyApi, unblockPerson } from '@/lib/safety';
import { color, size, space } from '@/theme';

/**
 * A-09 Blocked people (tatva-account section `blocked`, SAFETY-004, MVP-D-068: a sub-route of
 * A-09, no screen id of its own). Only the member's own blocks, newest first; "Unblock" asks
 * first ("They won't be told.") and the row leaves on success. Offline keeps the list and turns
 * Unblock off. Unblock is two taps from Account and is never behind support.
 */
export default function BlockedPeopleScreen() {
  const toast = useToast();
  const offline = useOffline();
  const [people, setPeople] = useState<BlockedUser[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [confirm, setConfirm] = useState<BlockedUser | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    safetyApi
      .blocks()
      .then((page) => {
        if (!live) return;
        setPeople(page.data);
        setCursor(page.next_cursor);
        setFailed(false);
      })
      .catch(() => live && setFailed(true));
    return () => {
      live = false;
    };
  }, [attempt]);

  const more = useCallback(async () => {
    if (!cursor || loadingMore) return;
    setLoadingMore(true);
    try {
      const page = await safetyApi.blocks(cursor);
      setPeople((p) => [...(p ?? []), ...page.data]);
      setCursor(page.next_cursor);
    } catch {
      // The list stays; "Show more" stays for another try.
    } finally {
      setLoadingMore(false);
    }
  }, [cursor, loadingMore]);

  const unblock = async () => {
    if (!confirm) return;
    setBusy(true);
    const outcome = await unblockPerson(confirm.user_id);
    setBusy(false);
    const gone = confirm;
    setConfirm(null);
    if (outcome === 'ok') {
      setPeople((p) => (p ?? []).filter((x) => x.user_id !== gone.user_id));
      toast(BLOCKED.unblocked);
    } else {
      toast(BLOCKED.unblockFailed);
    }
  };

  return (
    <PushedScreen title={BLOCKED.title}>
      {people === null && failed ? (
        <ErrorState
          title={BLOCKED.loadFailedTitle}
          message={BLOCKED.loadFailedBody}
          onRetry={offline ? undefined : () => setAttempt((a) => a + 1)}
        />
      ) : people === null ? (
        <View accessibilityLabel="Loading blocked people">
          <Skeleton lines={2} avatar />
          <Skeleton lines={2} avatar />
          <Skeleton lines={2} avatar />
        </View>
      ) : people.length === 0 ? (
        <EmptyState icon={UserX} title={BLOCKED.emptyTitle} body={BLOCKED.emptyBody} />
      ) : (
        <>
          <Text variant="body" tone="secondary">
            {BLOCKED.intro}
          </Text>
          <View style={styles.list}>
            {people.map((p) => (
              <BlockedPersonRow
                key={p.user_id}
                person={p}
                offline={offline}
                onUnblock={() => setConfirm(p)}
              />
            ))}
          </View>
          {cursor ? (
            <Button
              label={BLOCKED.showMore}
              variant="tertiary"
              loading={loadingMore}
              onPress={() => void more()}
              disabled={offline}
            />
          ) : null}
        </>
      )}
      <UnblockDialog
        visible={confirm !== null}
        name={confirm?.display_name ?? ''}
        submitting={busy}
        onConfirm={() => void unblock()}
        onCancel={() => setConfirm(null)}
      />
    </PushedScreen>
  );
}

const styles = StyleSheet.create({
  list: {
    borderTopWidth: size.hairline,
    borderTopColor: color.borderSubtle,
    paddingTop: space[4],
  },
});
