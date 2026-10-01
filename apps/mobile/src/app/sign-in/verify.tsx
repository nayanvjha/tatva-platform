import { OtpRequestAccepted, OtpVerifyResult } from '@tatva/contracts';
import { displayPhone, normalisePhone } from '@tatva/core';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, type TextInput, View } from 'react-native';
import Constants from 'expo-constants';
import { Button } from '@/components/Button';
import { FieldMessage } from '@/components/FieldMessage';
import { OtpField } from '@/components/OtpField';
import { TaskScreen } from '@/components/TaskScreen';
import { Text } from '@/components/Text';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { messageFor } from '@/lib/errors';
import { routeFor } from '@/lib/routing';
import { space } from '@/theme';

const RESEND_S = 30;

/** A-04 Verify code: auto-submits at six digits, resend after 30 s, edit number. */
export default function VerifyScreen() {
  const { phone = '' } = useLocalSearchParams<{ phone: string }>();
  const e164 = normalisePhone(phone);
  const { signIn } = useAuth();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [wait, setWait] = useState(RESEND_S);
  const input = useRef<TextInput>(null);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  async function verify(value: string) {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.request('/auth/otp/verify', {
        method: 'POST',
        body: {
          phone,
          code: value,
          client: {
            platform: Platform.OS === 'ios' ? 'ios' : 'android',
            app_version: Constants.expoConfig?.version,
          },
        },
        schema: OtpVerifyResult,
      });
      await signIn(result.session.token, result.user);
      router.replace(routeFor(result.next));
    } catch (err) {
      setError(messageFor(err));
      if (err instanceof ApiError && err.code === 'OTP_INVALID') setCode('');
      input.current?.focus();
    } finally {
      setBusy(false);
    }
  }

  async function resend() {
    setError(null);
    try {
      const res = await api.request('/auth/otp/request', {
        method: 'POST',
        body: { phone },
        schema: OtpRequestAccepted,
      });
      setWait(res.resend_after_s);
      setCode('');
    } catch (err) {
      setError(messageFor(err));
    }
  }

  return (
    <TaskScreen
      title="Enter the code."
      lede={`Sent by SMS to ${e164 ? displayPhone(e164) : phone}.`}
      footer={
        <Button
          label="Verify"
          onPress={() => void verify(code)}
          loading={busy}
          disabled={code.length !== 6}
        />
      }
    >
      <View style={styles.block}>
        <OtpField
          ref={input}
          value={code}
          invalid={!!error}
          editable={!busy}
          onChangeText={(v) => {
            setCode(v);
            if (v.length === 6) void verify(v);
          }}
        />
        {error ? <FieldMessage message={error} /> : null}
      </View>
      <View style={styles.links}>
        {wait > 0 ? (
          <Text variant="small" tone="tertiary">
            You can ask for a new code in {wait} s.
          </Text>
        ) : (
          <Pressable accessibilityRole="button" onPress={() => void resend()} hitSlop={space[8]}>
            <Text variant="label" tone="link">
              Send a new code
            </Text>
          </Pressable>
        )}
        <Pressable accessibilityRole="button" onPress={() => router.back()} hitSlop={space[8]}>
          <Text variant="label" tone="link">
            Change number
          </Text>
        </Pressable>
      </View>
    </TaskScreen>
  );
}

const styles = StyleSheet.create({
  block: { gap: space[16] },
  links: { gap: space[16] },
});
