import { ConsentResult, LegalNoticeList, type LegalNotice } from '@tatva/contracts';
import { IdempotencyKeys } from '@tatva/core';
import { router } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, StyleSheet, View } from 'react-native';
import { Button } from '@/components/Button';
import { FieldMessage } from '@/components/FieldMessage';
import { TaskScreen } from '@/components/TaskScreen';
import { Text } from '@/components/Text';
import { api } from '@/lib/api';
import { NoContent, useAuth } from '@/lib/auth';
import { messageFor } from '@/lib/errors';
import { routeFor } from '@/lib/routing';
import { color, radius, size, space } from '@/theme';

const keys = new IdempotencyKeys();

const PURPOSE_LABEL: Record<string, string> = {
  account: 'Running your account and signing you in',
  profile: 'Showing your profile to the people you choose to contact',
  messaging: 'Delivering your messages',
  notifications: 'Sending you notices about your account and messages',
  analytics: 'Measuring how the app is used, without your name or number',
  terms_acceptance: 'Accepting the terms of use',
};

/**
 * A-18 Consent and privacy notice (REQ-CNS-001 to 004). Privacy notice and terms are accepted
 * together; declining removes the number from Tatva (MVP-D-050). Not drawn in TATVA-DESIGN.
 */
export default function ConsentScreen() {
  const { setMe, forget } = useAuth();
  const [notices, setNotices] = useState<LegalNotice[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'agree' | 'decline' | null>(null);

  const fetchNotices = useCallback(
    () =>
      api.request('/legal/notices/current', { schema: LegalNoticeList }).then(
        (list) => {
          setError(null);
          setNotices(list.data);
        },
        (err: unknown) => setError(messageFor(err)),
      ),
    [],
  );
  useEffect(() => {
    void fetchNotices();
  }, [fetchNotices]);
  const load = () => void fetchNotices();

  async function agree() {
    if (!notices) return;
    setBusy('agree');
    setError(null);
    try {
      const result = await api.request('/me/consents', {
        method: 'POST',
        idempotencyKey: keys.keyFor('consent-given'),
        body: {
          action: 'given',
          consents: notices.map((n) => ({ notice_id: n.id, purposes: n.purposes })),
        },
        schema: ConsentResult,
      });
      keys.release('consent-given');
      setMe(result.me);
      router.replace(
        routeFor(
          result.next === 'name' ? 'name' : result.me.onboarding.role_done ? 'home' : 'role',
        ),
      );
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setBusy(null);
    }
  }

  function decline() {
    Alert.alert(
      'Decline and leave?',
      'Tatva cannot run your account without this consent. Declining removes your number from Tatva. You can sign up again later.',
      [
        { text: 'Go back', style: 'cancel' },
        {
          text: 'Decline',
          style: 'destructive',
          onPress: () => {
            void (async () => {
              setBusy('decline');
              try {
                await api.request('/me/consents', {
                  method: 'POST',
                  idempotencyKey: keys.keyFor('consent-declined'),
                  body: { action: 'declined' },
                  schema: NoContent,
                });
                keys.release('consent-declined');
                await forget();
                router.replace('/');
              } catch (err) {
                setError(messageFor(err));
              } finally {
                setBusy(null);
              }
            })();
          },
        },
      ],
    );
  }

  const placeholder = notices?.some((n) => n.is_placeholder);
  const purposes = notices ? [...new Set(notices.flatMap((n) => n.purposes))] : [];

  return (
    <TaskScreen
      title="Before you start."
      lede="Tatva uses your number and what you add only for the purposes below."
      canGoBack={false}
      footer={
        <>
          <Button
            label="Agree and continue"
            onPress={() => void agree()}
            loading={busy === 'agree'}
            disabled={!notices || busy !== null}
          />
          <Button
            label="Decline"
            variant="secondary"
            onPress={decline}
            loading={busy === 'decline'}
            disabled={busy !== null}
          />
        </>
      }
    >
      {notices === null && !error ? (
        <ActivityIndicator color={color.textSecondary} accessibilityLabel="Loading the notices" />
      ) : null}
      {placeholder ? (
        <View style={styles.banner} accessibilityRole="text">
          <Text variant="label">Draft notice</Text>
          <Text variant="small" tone="secondary">
            The final privacy notice and terms are being written by counsel. This build is for
            testing only.
          </Text>
        </View>
      ) : null}
      {purposes.length > 0 ? (
        <View style={styles.list}>
          {purposes.map((p) => (
            <View key={p} style={styles.item}>
              <View style={styles.dot} />
              <Text variant="body" style={styles.itemText}>
                {PURPOSE_LABEL[p] ?? p}
              </Text>
            </View>
          ))}
        </View>
      ) : null}
      {notices ? (
        <Text variant="small" tone="tertiary">
          By agreeing you accept the privacy notice (
          {notices.find((n) => n.kind === 'privacy')?.version}) and the terms (
          {notices.find((n) => n.kind === 'terms')?.version}). You can withdraw consent from your
          account.
        </Text>
      ) : null}
      {error ? (
        <View style={styles.list}>
          <FieldMessage message={error} />
          {notices === null ? (
            <Button label="Try again" variant="secondary" onPress={load} />
          ) : null}
        </View>
      ) : null}
    </TaskScreen>
  );
}

const styles = StyleSheet.create({
  banner: {
    gap: space[4],
    padding: space[12],
    borderRadius: radius.tile,
    backgroundColor: color.infoBg,
    borderWidth: size.hairline,
    borderColor: color.borderSubtle,
  },
  list: { gap: space[12] },
  item: { flexDirection: 'row', gap: space[12], alignItems: 'flex-start' },
  dot: {
    width: space[4] + space[2],
    height: space[4] + space[2],
    borderRadius: radius.ctl,
    backgroundColor: color.actionPrimary,
    marginTop: space[8],
  },
  itemText: { flex: 1 },
});
