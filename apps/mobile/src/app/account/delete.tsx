import {
  DeletionPreview,
  DeletionRequest,
  DeletionRestoreResult,
  OtpRequestAccepted,
} from '@tatva/contracts';
import { IdempotencyKeys } from '@tatva/core';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, type TextInput, View } from 'react-native';
import { Button } from '@/components/Button';
import { FieldMessage } from '@/components/FieldMessage';
import { OtpField } from '@/components/OtpField';
import { useToast } from '@/components/Overlays';
import { Banner } from '@/components/States';
import { TaskScreen } from '@/components/TaskScreen';
import { Text } from '@/components/Text';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { messageFor } from '@/lib/errors';
import { space } from '@/theme';

const keys = new IdempotencyKeys();
const ACTION = 'deletion-request';

/** Dates in the person's terms: "15 October 2026". */
function longDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'Asia/Kolkata',
  });
}

type Phase = { kind: 'explain' } | { kind: 'code' } | { kind: 'done'; executeAfter: string };

/**
 * A-20 Delete account (04 A-20, 07 §9.2): consequences, a step-up code to the account's own
 * number, then the grace period starts and every device is signed out. During grace the same
 * route shows the pending deletion with Restore.
 */
export default function DeleteAccountScreen() {
  const { state: auth, signIn, forget, signOut } = useAuth();
  const toast = useToast();
  const [phase, setPhase] = useState<Phase>({ kind: 'explain' });
  const [preview, setPreview] = useState<DeletionPreview | null>(null);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wait, setWait] = useState(0);
  const input = useRef<TextInput>(null);

  const me = auth.kind === 'signed_in' ? auth.me : null;
  const pending = me?.status === 'deletion_pending';

  useEffect(() => {
    if (!me || pending) return;
    let active = true;
    api
      .request('/me/deletion-preview', { schema: DeletionPreview })
      .then((p) => active && setPreview(p))
      .catch((err: unknown) => active && setError(messageFor(err)));
    return () => {
      active = false;
    };
  }, [me, pending]);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  async function sendCode() {
    setBusy(true);
    setError(null);
    try {
      const res = await api.request('/auth/otp/request', {
        method: 'POST',
        body: { purpose: 'step_up', step_up_action: 'deletion_request' },
        schema: OtpRequestAccepted,
      });
      setWait(res.resend_after_s);
      setCode('');
      setPhase({ kind: 'code' });
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  async function confirm(value: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.request('/me/deletion-request', {
        method: 'POST',
        body: { otp_code: value },
        idempotencyKey: keys.keyFor(ACTION),
        schema: DeletionRequest,
      });
      keys.release(ACTION);
      setPhase({ kind: 'done', executeAfter: result.execute_after });
    } catch (err) {
      setError(messageFor(err));
      if (err instanceof ApiError && err.code === 'OTP_INVALID') setCode('');
      input.current?.focus();
    } finally {
      setBusy(false);
    }
  }

  async function restore() {
    setBusy(true);
    setError(null);
    try {
      const result = await api.request('/me/deletion-request', {
        method: 'DELETE',
        schema: DeletionRestoreResult,
      });
      await signIn(result.session.token, result.user);
      toast('Your account is restored.');
      router.replace(result.user.active_role ? '/home' : '/account');
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setBusy(false);
    }
  }

  if (phase.kind === 'done') {
    return (
      <TaskScreen
        title="Deletion scheduled."
        canGoBack={false}
        footer={
          <Button
            label="Done"
            onPress={() => {
              // Every session was revoked by the request; only the device copy remains.
              void forget().then(() => router.replace('/'));
            }}
          />
        }
      >
        <Text variant="body">
          Your account will be deleted on {longDate(phase.executeAfter)}. Until then you can sign in
          and restore it.
        </Text>
      </TaskScreen>
    );
  }

  if (pending && me) {
    const executeAfter = me.deletion?.execute_after;
    return (
      <TaskScreen
        title="Deletion already requested."
        canGoBack={false}
        footer={
          <View style={styles.actions}>
            <Button label="Restore my account" onPress={() => void restore()} loading={busy} />
            <Button
              label="Continue with deletion"
              variant="secondary"
              disabled={busy}
              onPress={() => void signOut().then(() => router.replace('/'))}
            />
          </View>
        }
      >
        <Text variant="body">
          {executeAfter
            ? `Your account will be deleted on ${longDate(executeAfter)}. Restore it to keep your details.`
            : 'Your account is being deleted.'}
        </Text>
        {error ? <FieldMessage message={error} /> : null}
      </TaskScreen>
    );
  }

  if (phase.kind === 'code') {
    return (
      <TaskScreen
        title="Confirm it's you."
        lede={`We sent a 6-digit code to your number ending ${me?.phone_last2 ?? ''}.`}
        footer={
          <View style={styles.actions}>
            <Button
              label="Delete my account"
              variant="destructive"
              onPress={() => void confirm(code)}
              loading={busy}
              disabled={code.length !== 6}
            />
            <Button
              label="Cancel"
              variant="tertiary"
              disabled={busy}
              onPress={() => router.back()}
            />
          </View>
        }
      >
        <View style={styles.block}>
          <OtpField
            ref={input}
            value={code}
            invalid={!!error}
            editable={!busy}
            onChangeText={setCode}
          />
          {error ? <FieldMessage message={error} /> : null}
        </View>
        {wait > 0 ? (
          <Text variant="small" tone="tertiary">
            You can ask for a new code in {wait} s.
          </Text>
        ) : (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              keys.release(ACTION);
              void sendCode();
            }}
            hitSlop={space[8]}
          >
            <Text variant="label" tone="link">
              Send a new code
            </Text>
          </Pressable>
        )}
      </TaskScreen>
    );
  }

  const graceDays = preview?.grace_days ?? 14;
  return (
    <TaskScreen
      title="Delete your Tatva account"
      footer={
        <View style={styles.actions}>
          <Button
            label="Continue to delete"
            variant="destructive"
            onPress={() => void sendCode()}
            loading={busy}
            disabled={!preview}
          />
          <Button
            label="Keep my account"
            variant="tertiary"
            disabled={busy}
            onPress={() => router.back()}
          />
        </View>
      }
    >
      <Text variant="label">Here&apos;s what happens:</Text>
      <View style={styles.list}>
        <Text variant="body">
          Your profile and personal details are erased {graceDays} days from today.
        </Text>
        <Text variant="body">
          Messages you sent stay visible to the people you sent them to, shown as from &ldquo;Former
          member&rdquo;.
        </Text>
        {preview && preview.upcoming_consultations > 0 ? (
          <Text variant="body">
            Your upcoming consultations are cancelled and the other person is told. You have{' '}
            {preview.upcoming_consultations} upcoming.
          </Text>
        ) : null}
        <Text variant="body">
          Some records must be kept by law, such as security logs and proof of your consent. We keep
          them only for the required period.
        </Text>
        <Text variant="body">
          You have {graceDays} days to change your mind. Sign in during that time to restore
          everything.
        </Text>
      </View>
      {me?.status === 'suspended' ? (
        <Banner
          tone="neutral"
          title="Your account is on hold"
          message="You can still delete it. If you restore it later, it stays on hold."
        />
      ) : null}
      {error ? <FieldMessage message={error} /> : null}
    </TaskScreen>
  );
}

const styles = StyleSheet.create({
  block: { gap: space[16] },
  list: { gap: space[12] },
  actions: { gap: space[8] },
});
