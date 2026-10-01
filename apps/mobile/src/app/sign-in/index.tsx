import { OtpRequestAccepted } from '@tatva/contracts';
import { normalisePhone } from '@tatva/core';
import { router } from 'expo-router';
import { useState } from 'react';
import { Button } from '@/components/Button';
import { FieldMessage } from '@/components/FieldMessage';
import { PhoneField } from '@/components/PhoneField';
import { TaskScreen } from '@/components/TaskScreen';
import { Text } from '@/components/Text';
import { api } from '@/lib/api';
import { messageFor } from '@/lib/errors';

/** A-03 Phone number (REQ-AUTH-002). New and existing numbers see the same flow. */
export default function PhoneScreen() {
  const [digits, setDigits] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const valid = normalisePhone(digits) !== null;

  async function submit() {
    if (!valid || sending) return;
    setSending(true);
    setError(null);
    try {
      await api.request('/auth/otp/request', {
        method: 'POST',
        body: { phone: digits },
        schema: OtpRequestAccepted,
      });
      router.push({ pathname: '/sign-in/verify', params: { phone: digits } });
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setSending(false);
    }
  }

  return (
    <TaskScreen
      title="Sign in with your number."
      lede="We will send a six-digit code by SMS. New to Tatva? The same code creates your account."
      footer={
        <>
          <Button
            label="Send code"
            onPress={() => void submit()}
            loading={sending}
            disabled={!valid}
          />
          <Text variant="caption" tone="tertiary">
            Tatva never shows your number to professionals or other members.
          </Text>
        </>
      }
    >
      <PhoneField
        value={digits}
        onChangeText={setDigits}
        invalid={!!error}
        onSubmitEditing={() => void submit()}
      />
      {error ? <FieldMessage message={error} /> : null}
    </TaskScreen>
  );
}
