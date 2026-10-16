import { ConsentHistory, ConsentResult, type HeldConsent } from '@tatva/contracts';
import { IdempotencyKeys } from '@tatva/core';
import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { Checkbox } from '@/components/Choice';
import { Card } from '@/components/Display';
import { Dialog, useToast } from '@/components/Overlays';
import { Banner, Skeleton } from '@/components/States';
import { TaskScreen } from '@/components/TaskScreen';
import { Text } from '@/components/Text';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { messageFor } from '@/lib/errors';
import { space } from '@/theme';

const keys = new IdempotencyKeys();
const ACTION = 'consent-withdrawn';

/**
 * Plain names for the notice purposes. The purposes are the placeholder notices' own (MVP-D-032);
 * counsel's notices will bring their final list and wording (D-P3-26).
 */
const PURPOSE_LABEL: Record<string, string> = {
  account: 'Running your account',
  profile: 'Showing your profile to others',
  messaging: 'Messages with professionals',
  notifications: 'Notifications about your activity',
  analytics: 'Measuring how Tatva is used',
  terms_acceptance: 'Agreement to the Terms of Use',
};
const label = (p: string) => PURPOSE_LABEL[p] ?? p;

function longDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
}

/**
 * A-18 view mode (04 A-18; REQ-CNS-006): what the person agreed to and when, and withdrawal that is
 * as easy as giving consent (FND-CONS-5). Withdrawing a purpose the account cannot run without
 * continues to A-20.
 */
export default function PrivacyScreen() {
  const { setMe } = useAuth();
  const toast = useToast();
  const [held, setHeld] = useState<HeldConsent[] | null>(null);
  const [selected, setSelected] = useState<Record<string, string[]>>({});
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [version, setVersion] = useState(0);

  useEffect(() => {
    let active = true;
    api
      .request('/me/consents', { schema: ConsentHistory })
      .then((history) => {
        if (!active) return;
        setHeld(history.current);
        setSelected({});
      })
      .catch((err: unknown) => active && setError(messageFor(err)));
    return () => {
      active = false;
    };
  }, [version]);

  const chosen = Object.entries(selected).filter(([, purposes]) => purposes.length > 0);
  const essentialChosen = (held ?? []).some((h) =>
    (selected[h.notice.id] ?? []).some((p) => h.essential_purposes.includes(p)),
  );

  function toggle(noticeId: string, purpose: string, on: boolean) {
    setSelected((prev) => {
      const current = prev[noticeId] ?? [];
      return {
        ...prev,
        [noticeId]: on ? [...current, purpose] : current.filter((p) => p !== purpose),
      };
    });
  }

  async function withdraw() {
    setBusy(true);
    setError(null);
    try {
      const result = await api.request('/me/consents', {
        method: 'POST',
        body: {
          action: 'withdrawn',
          consents: chosen.map(([notice_id, purposes]) => ({ notice_id, purposes })),
        },
        idempotencyKey: keys.keyFor(ACTION),
        schema: ConsentResult,
      });
      keys.release(ACTION);
      setMe(result.me);
      setConfirming(false);
      if (result.next === 'delete_account') {
        router.replace('/account/delete?from=withdraw');
        return;
      }
      toast('Consent withdrawn');
      setVersion((v) => v + 1);
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <TaskScreen
      title="Privacy and consent"
      lede="What you agreed to and when. You can withdraw any of it here."
      footer={
        <Button
          label="Withdraw selected"
          variant="destructive"
          disabled={chosen.length === 0 || busy}
          onPress={() => setConfirming(true)}
        />
      }
    >
      {held === null && !error ? <Skeleton lines={4} /> : null}
      {(held ?? []).map((h) => (
        <Card key={h.notice.id} style={styles.card}>
          <Text variant="eyebrow" tone="tertiary">
            {h.notice.kind === 'privacy' ? 'Privacy notice' : 'Terms of Use'} · version{' '}
            {h.notice.version}
          </Text>
          <Text variant="small" tone="secondary">
            Agreed on {longDate(h.given_at)}
          </Text>
          <View style={styles.list}>
            {h.purposes.map((p) => (
              <Checkbox
                key={p}
                label={label(p)}
                description={
                  h.essential_purposes.includes(p)
                    ? 'Tatva cannot run your account without this.'
                    : undefined
                }
                checked={(selected[h.notice.id] ?? []).includes(p)}
                onChange={(on) => toggle(h.notice.id, p, on)}
                disabled={busy}
              />
            ))}
          </View>
        </Card>
      ))}
      {held !== null && held.length === 0 ? (
        <Text variant="body">You have no consent in place.</Text>
      ) : null}
      {error && !confirming ? (
        <Banner tone="danger" title="That didn't work." message={error} />
      ) : null}
      <Dialog
        visible={confirming}
        title={essentialChosen ? 'This ends your account' : 'Withdraw consent?'}
        body={
          essentialChosen
            ? 'Tatva cannot run your account without this. After you withdraw it, we take you to delete your account.'
            : 'The features that rely on it stop for your account. You can agree again later.'
        }
        confirmLabel="Withdraw"
        destructive
        submitting={busy}
        error={error}
        onConfirm={() => void withdraw()}
        onCancel={() => setConfirming(false)}
      />
    </TaskScreen>
  );
}

const styles = StyleSheet.create({
  card: { gap: space[8] },
  list: { gap: space[4] },
});
