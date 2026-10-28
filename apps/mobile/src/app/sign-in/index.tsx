import { OtpRequestAccepted } from '@tatva/contracts';
import { normalisePhone } from '@tatva/core';
import { router } from 'expo-router';
import { Lock } from 'lucide-react-native';
import { useState } from 'react';
import { Button } from '@/components/Button';
import { PhoneField } from '@/components/PhoneField';
import { CountdownButton, ScreenOfflineBanner, TextLink } from '@/components/SignInParts';
import { Banner } from '@/components/States';
import { TaskScreen } from '@/components/TaskScreen';
import { Text } from '@/components/Text';
import { api, ApiError } from '@/lib/api';
import { trackOtpRequested, trackSignupStarted } from '@/lib/auth-events';
import { openNotice, openSignInHelp } from '@/lib/links';
import { useScreenOffline } from '@/lib/screen-offline';
import { countdown, retryAfterS, signInFlow, useCountdown } from '@/lib/sign-in-flow';

const INVALID_NUMBER = 'Enter a 10-digit Indian mobile number starting with 6, 7, 8 or 9.';

type Problem = 'failed' | 'rate' | 'locked' | null;

/**
 * A-03 Phone number (prompt 06.2, REQ-AUTH-002). New and existing numbers see the same screen:
 * nothing says whether a number is registered. "Send code" is always enabled and validates on
 * tap. The number stays in memory for A-04 (never in a route param).
 */
export default function PhoneScreen() {
  const offline = useScreenOffline();
  const [flow] = useState(() => signInFlow.get());
  const [digits, setDigits] = useState(flow.phone);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [stored, setProblem] = useState<Problem>(null);
  const clock = useCountdown();
  // At zero the countdown button becomes "Send code" again and a lock lifts.
  const waiting = (stored === 'rate' || stored === 'locked') && clock.left > 0;
  const problem: Problem = stored === 'failed' || waiting ? stored : null;
  const left = clock.left;

  async function submit() {
    if (sending || offline || waiting) return;
    if (!normalisePhone(digits)) {
      setFieldError(INVALID_NUMBER);
      return;
    }
    setSending(true);
    setFieldError(null);
    setProblem(null);
    trackSignupStarted(signInFlow.get().returnTo);
    try {
      const res = await api.request('/auth/otp/request', {
        method: 'POST',
        body: { phone: digits },
        schema: OtpRequestAccepted,
      });
      trackOtpRequested(false, 'A-03');
      signInFlow.set({ phone: digits, resendAfterS: res.resend_after_s, sessionExpired: false });
      router.push('/sign-in/verify');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'VALIDATION_FAILED') {
        setFieldError(INVALID_NUMBER);
      } else if (
        err instanceof ApiError &&
        err.code === 'OTP_COOLDOWN' &&
        signInFlow.get().phone === digits
      ) {
        // A code for this number went out seconds ago (back from "Change number"): use it.
        signInFlow.set({ resendAfterS: retryAfterS(err.details, 30) });
        router.push('/sign-in/verify');
      } else if (
        err instanceof ApiError &&
        (err.code === 'RATE_LIMITED' || err.code === 'OTP_COOLDOWN')
      ) {
        clock.start(retryAfterS(err.details, 60));
        setProblem('rate');
      } else if (err instanceof ApiError && err.code === 'OTP_LOCKED') {
        clock.start(retryAfterS(err.details, 15 * 60));
        setProblem('locked');
      } else {
        setProblem('failed');
      }
    } finally {
      setSending(false);
    }
  }

  const time = countdown(left);
  const help = <TextLink label="Need help?" onPress={openSignInHelp} />;
  const lead =
    problem === 'failed' ? (
      <Banner
        tone="danger"
        title="We couldn't send the code just now"
        message="Your number is fine. Try again in a minute."
        action={<TextLink label="Try again" onPress={() => void submit()} />}
        urgent
      />
    ) : problem === 'rate' ? (
      <Banner
        tone="warning"
        title="You've asked for several codes"
        message={`You can request a new one in ${time}.`}
        action={help}
      />
    ) : problem === 'locked' ? (
      <Banner
        tone="warning"
        icon={Lock}
        title="Too many wrong codes"
        message={`For your security, this number is locked for ${time}. You can try again after that.`}
        action={help}
      />
    ) : flow.sessionExpired ? (
      <Banner
        tone="info"
        title="You were signed out"
        message="Sign in again to go back to where you were."
      />
    ) : undefined;

  return (
    <TaskScreen
      title="Enter your mobile number"
      lede="We'll send a 6-digit code by SMS to confirm it's you."
      context={flow.context ?? undefined}
      lead={lead}
      banner={offline ? <ScreenOfflineBanner message="Signing in needs a connection." /> : null}
      footer={
        <>
          <Text variant="caption" tone="tertiary">
            By continuing you agree to Tatva&apos;s{' '}
            <TextLink label="Terms of Use" onPress={() => void openNotice('terms')} /> and{' '}
            <TextLink label="Privacy Notice" onPress={() => void openNotice('privacy')} />.
          </Text>
          {waiting ? (
            <CountdownButton label={`Send code in ${time}`} />
          ) : (
            <Button
              label="Send code"
              loadingLabel="Sending code"
              onPress={() => void submit()}
              loading={sending}
              disabled={offline}
              reason={
                offline ? "You're offline. Connect to the internet to get your code." : undefined
              }
            />
          )}
        </>
      }
    >
      <PhoneField
        value={digits}
        onChangeText={(v) => {
          setDigits(v);
          if (fieldError) setFieldError(null);
        }}
        error={fieldError}
        editable={!sending}
        disabled={problem === 'locked'}
        autoFocus
        onSubmitEditing={() => void submit()}
      />
    </TaskScreen>
  );
}
