import { OtpRequestAccepted, OtpVerifyResult } from '@tatva/contracts';
import Constants from 'expo-constants';
import { Redirect, router } from 'expo-router';
import { Lock } from 'lucide-react-native';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Platform, StyleSheet, type TextInput, View } from 'react-native';
import { Button } from '@/components/Button';
import { Divider, ListRow } from '@/components/Display';
import { OtpField, type OtpState } from '@/components/OtpField';
import { ScreenOfflineBanner, TextLink } from '@/components/SignInParts';
import { Banner } from '@/components/States';
import { TaskScreen } from '@/components/TaskScreen';
import { Text } from '@/components/Text';
import { api, ApiError, NetworkError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { analyticsAnonymousId } from '@/lib/analytics';
import { trackOtpFailed, trackOtpRequested } from '@/lib/auth-events';
import { openSignInHelp } from '@/lib/links';
import { routeFor } from '@/lib/routing';
import { useScreenOffline } from '@/lib/screen-offline';
import { countdown, retryAfterS, signInFlow, useCountdown } from '@/lib/sign-in-flow';
import { space } from '@/theme';

/** SRS OTP facts: 5-minute codes, 5 attempts, a 15-minute lock; the help row after 60 s. */
const LOCK_S = 15 * 60;
const HELP_AFTER_MS = 60_000;
/** Cells confirm for a beat before the next screen (no success screen, no toast). */
const SUCCESS_BEAT_MS = 600;

const wrongCode = (left: number) =>
  `That code doesn't match. You have ${left} ${left === 1 ? 'attempt' : 'attempts'} left before this number is locked for 15 minutes.`;
const EXPIRED = 'This code has expired. Codes last 5 minutes. Send a new one.';
const COULD_NOT_CHECK = "We couldn't check your code. Nothing was lost. Try again.";

/**
 * A-04 Verify code (prompt 06.3). The number is masked to its last two digits and read from
 * memory, never from the route. "Verify" also runs by itself on the sixth digit; tapping it early
 * says "Enter all 6 digits.". Wrong, expired and locked each have their own icon and sentence.
 */
export default function VerifyScreen() {
  const offline = useScreenOffline();
  const { signIn } = useAuth();
  const [phone] = useState(() => signInFlow.get().phone);
  const [code, setCode] = useState('');
  const [phase, setPhase] = useState<'entry' | 'verifying' | 'success'>('entry');
  const [stored, setOtp] = useState<{ state: OtpState; message?: string }>({ state: 'default' });
  const resendClock = useCountdown(signInFlow.get().resendAfterS);
  const limitClock = useCountdown();
  const lockClock = useCountdown();
  const [sentAgain, setSentAgain] = useState(false);
  const [resending, setResending] = useState(false);
  const [sendFailed, setSendFailed] = useState(false);
  const [helpRow, setHelpRow] = useState(false);
  const input = useRef<TextInput>(null);

  useEffect(() => {
    const t = setTimeout(() => setHelpRow(true), HELP_AFTER_MS);
    return () => clearTimeout(t);
  }, []);

  if (!phone) return <Redirect href="/sign-in" />;

  // Countdowns end by themselves: at zero the lock lifts and the resend limit goes.
  const locked = lockClock.left > 0;
  const limited = limitClock.left > 0;
  const otp = stored.state === 'locked' && !locked ? { state: 'default' as const } : stored;
  const resendLeft = resendClock.left;
  const lockLeft = lockClock.left;
  const limitLeft = limitClock.left;
  const busy = phase !== 'entry';

  function lock(seconds: number) {
    lockClock.start(seconds);
    setCode('');
    setOtp({ state: 'locked', message: '' });
    input.current?.blur();
  }

  async function verify(value: string) {
    if (busy || locked || offline) return;
    if (value.length < 6) {
      setOtp({ state: 'invalid', message: 'Enter all 6 digits.' });
      input.current?.focus();
      return;
    }
    setPhase('verifying');
    setOtp({ state: 'verifying', message: 'Checking your code' });
    try {
      const anonymousId = await analyticsAnonymousId().catch(() => undefined);
      const result = await api.request('/auth/otp/verify', {
        method: 'POST',
        body: {
          phone,
          code: value,
          ...(anonymousId ? { anonymous_id: anonymousId } : {}),
          client: {
            platform: Platform.OS === 'ios' ? 'ios' : 'android',
            app_version: Constants.expoConfig?.version,
          },
        },
        schema: OtpVerifyResult,
      });
      setPhase('success');
      setOtp({ state: 'success' });
      setTimeout(() => {
        void signIn(result.session.token, result.user).then(() => {
          signInFlow.finish();
          router.replace(routeFor(result.next));
        });
      }, SUCCESS_BEAT_MS);
    } catch (err) {
      setPhase('entry');
      if (
        err instanceof ApiError &&
        (err.code === 'OTP_INVALID' || err.code === 'OTP_EXPIRED' || err.code === 'OTP_LOCKED')
      ) {
        const reported = err.details.attempts_left;
        trackOtpFailed(err.code, typeof reported === 'number' ? reported : null);
      }
      if (err instanceof ApiError && err.code === 'OTP_INVALID') {
        const left = typeof err.details.attempts_left === 'number' ? err.details.attempts_left : 0;
        if (left <= 0) {
          lock(LOCK_S);
          return;
        }
        setCode('');
        setOtp({ state: 'invalid', message: wrongCode(left) });
        input.current?.focus();
      } else if (err instanceof ApiError && err.code === 'OTP_EXPIRED') {
        setCode('');
        setOtp({ state: 'expired', message: EXPIRED });
      } else if (
        err instanceof ApiError &&
        (err.code === 'OTP_LOCKED' || err.code === 'RATE_LIMITED')
      ) {
        lock(retryAfterS(err.details, LOCK_S));
      } else {
        setOtp({
          state: 'invalid',
          message:
            err instanceof NetworkError && !err.timedOut
              ? "You're offline. Your code works for up to 5 minutes; connect and tap Verify."
              : COULD_NOT_CHECK,
        });
      }
    }
  }

  async function resend() {
    if (resending || offline) return;
    setResending(true);
    setSendFailed(false);
    try {
      const res = await api.request('/auth/otp/request', {
        method: 'POST',
        body: { phone },
        schema: OtpRequestAccepted,
      });
      trackOtpRequested(true, 'A-04');
      resendClock.start(res.resend_after_s);
      setSentAgain(true);
      setCode('');
      setOtp({ state: 'default' });
      input.current?.focus();
    } catch (err) {
      if (err instanceof ApiError && err.code === 'RATE_LIMITED') {
        limitClock.start(retryAfterS(err.details, 15 * 60));
      } else if (err instanceof ApiError && err.code === 'OTP_COOLDOWN') {
        resendClock.start(retryAfterS(err.details, 30));
      } else if (err instanceof ApiError && err.code === 'OTP_LOCKED') {
        lock(retryAfterS(err.details, LOCK_S));
      } else {
        setSendFailed(true);
      }
    } finally {
      setResending(false);
    }
  }

  const sendNew = (label: string) => (
    <View style={styles.start}>
      <Button
        label={label}
        variant="tertiary"
        size="md"
        fullWidth={false}
        loading={resending}
        onPress={() => void resend()}
      />
    </View>
  );

  let resendLine: ReactNode = null;
  if (busy || locked || limited) resendLine = null;
  else if (offline)
    resendLine = (
      <Text variant="small" tone="tertiary">
        Resend code
      </Text>
    );
  else if (otp.state === 'expired') resendLine = sendNew('Send a new code');
  else if (resendLeft > 0)
    resendLine = (
      <Text variant="small" tone="tertiary" style={styles.tabular}>
        {sentAgain ? 'New code sent. ' : ''}Resend code in {countdown(resendLeft)}
      </Text>
    );
  else resendLine = sendNew('Resend code');

  const help = <TextLink label="Need help?" onPress={openSignInHelp} />;
  const last2 = phone.slice(-2);

  return (
    <TaskScreen
      title="Enter the code"
      lede={
        <>
          We sent a 6-digit code to your number ending {last2}.{' '}
          <TextLink
            label="Change number"
            onPress={() => {
              if (busy) return;
              if (router.canGoBack()) router.back();
              else router.replace('/sign-in');
            }}
          />
        </>
      }
      canGoBack={!busy}
      banner={
        offline ? <ScreenOfflineBanner message="Checking a code needs a connection." /> : null
      }
      footer={
        <Button
          label="Verify"
          loadingLabel="Checking"
          onPress={() => void verify(code)}
          loading={phase === 'verifying'}
          disabled={phase === 'success' || locked || offline}
          reason={
            phase === 'success'
              ? 'Signing you in'
              : locked
                ? `Locked for ${countdown(lockLeft)}`
                : offline
                  ? 'Connect to verify'
                  : undefined
          }
        />
      }
    >
      <View style={styles.block}>
        <OtpField
          ref={input}
          value={code}
          state={offline && otp.state === 'default' ? 'default' : otp.state}
          message={
            offline && !busy
              ? "You're offline. Your code works for up to 5 minutes; connect and tap Verify."
              : otp.message
          }
          editable={!busy && !locked}
          onChangeText={(v) => {
            setCode(v);
            if (otp.state === 'invalid' || otp.state === 'expired') setOtp({ state: 'default' });
            if (v.length === 6) void verify(v);
          }}
        />
        {resendLine}
      </View>
      {locked ? (
        <Banner
          tone="warning"
          icon={Lock}
          title="Too many wrong codes"
          message={`For your security, this number is locked for ${countdown(lockLeft)}. You can try again after that.`}
          action={help}
        />
      ) : null}
      {limited ? (
        <Banner
          tone="warning"
          title="You've asked for several codes"
          message={`You can request another in ${countdown(limitLeft)}.`}
          action={help}
        />
      ) : null}
      {sendFailed ? (
        <Banner
          tone="danger"
          title="We couldn't send the code just now"
          message="Your number is fine. Try again in a minute."
          urgent
        />
      ) : null}
      {helpRow && !busy && !locked ? (
        <View>
          <Divider />
          <ListRow title="Didn't get a code?" onPress={openSignInHelp} />
        </View>
      ) : null}
    </TaskScreen>
  );
}

const styles = StyleSheet.create({
  block: { gap: space[8] },
  start: { alignSelf: 'flex-start' },
  tabular: { fontVariant: ['tabular-nums'] },
});
