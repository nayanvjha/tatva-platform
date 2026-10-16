import { DeletionPreview, DeletionRequest, OtpRequestAccepted } from '@tatva/contracts';
import { IdempotencyKeys } from '@tatva/core';
import { router, useLocalSearchParams } from 'expo-router';
import {
  CalendarClock,
  Copy,
  ExternalLink,
  EyeOff,
  FileX,
  Images,
  LifeBuoy,
  Link2Off,
  MessagesSquare,
  UserRound,
  type LucideIcon,
} from 'lucide-react-native';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Linking, Share, StyleSheet, type TextInput, View } from 'react-native';
import { Button } from '@/components/Button';
import { Checkbox } from '@/components/Choice';
import { Tag } from '@/components/Display';
import { FieldMessage } from '@/components/FieldMessage';
import { OtpField, type OtpState } from '@/components/OtpField';
import { Dialog } from '@/components/Overlays';
import { Placeholder, SupportContact } from '@/components/Placeholder';
import { ProgressSteps } from '@/components/ProgressSteps';
import { PushedScreen } from '@/components/PushedScreen';
import { Banner } from '@/components/States';
import { Text } from '@/components/Text';
import { api, ApiError } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useIsOffline } from '@/lib/connection';
import { formatDay, formatTime } from '@/lib/dates';
import { messageFor } from '@/lib/errors';
import { supportMailto } from '@/lib/links';
import { color, radius, size, space } from '@/theme';

const keys = new IdempotencyKeys();
const ACTION = 'deletion-request';
const REQUEST_FAILED = "We couldn't submit your request. Your account hasn't changed. Try again.";

type Phase = { kind: 'explain' } | { kind: 'code' } | { kind: 'done'; executeAfter: string };
type Line = { icon: LucideIcon; text: string; loading?: boolean };

const seconds = (err: ApiError) =>
  typeof err.details.retry_after_s === 'number' ? err.details.retry_after_s : null;
const clock = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

/** The consequence list: icon 20 and text, 12 apart (account sheet x-cons). */
function Consequences({ lines }: { lines: Line[] }) {
  return (
    <View accessibilityRole="list" style={styles.cons}>
      {lines.map((l) => (
        <View key={l.text} style={styles.consRow} accessibilityRole="text">
          <View style={styles.consIcon}>
            <l.icon
              size={size.iconMd}
              strokeWidth={size.iconStroke}
              absoluteStrokeWidth
              color={color.textSecondary}
            />
          </View>
          <View style={styles.consText}>
            <Text variant="body">{l.text}</Text>
            {l.loading ? <View style={styles.bone} accessibilityLabel="Loading" /> : null}
          </View>
        </View>
      ))}
    </View>
  );
}

/** Status icon circle, 64, for the scheduled views. */
function IconCircle({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <View style={styles.circle} importantForAccessibility="no-hide-descendants">
      <Icon
        size={size.iconLg}
        strokeWidth={size.iconStroke}
        absoluteStrokeWidth
        color={color.warningText}
      />
    </View>
  );
}

/**
 * A-20 Delete account (account sheet; restore is support only, MVP-D-119). Step 1 of 2: what
 * happens, as a dated icon list (homeowner, dual-role or professional), the counsel placeholder
 * and "I understand"; "Keep my account" sits above "Continue to delete". Step 2 of 2: the
 * step-up code; only the final "Delete my account" is in the danger colour and it asks once more
 * ("Delete your account?"). Then the scheduled view replaces the stack. An account already
 * pending (signing in during the grace period) sees the scheduled state and the support contact
 * only; the app no longer calls DELETE /me/deletion-request (the route stays for support).
 */
export default function DeleteAccountScreen() {
  const { state: auth, forget, signOut } = useAuth();
  const { from } = useLocalSearchParams<{ from?: string }>();
  const offline = useIsOffline();
  const [phase, setPhase] = useState<Phase>({ kind: 'explain' });
  const [preview, setPreview] = useState<DeletionPreview | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [ticked, setTicked] = useState(false);
  const [sending, setSending] = useState(false);
  const [limitUntil, setLimitUntil] = useState<Date | null>(null);
  const [sendFailed, setSendFailed] = useState(false);
  const [code, setCode] = useState('');
  const [codeState, setCodeState] = useState<OtpState>('default');
  const [codeMessage, setCodeMessage] = useState<string | undefined>(undefined);
  const [wait, setWait] = useState(0);
  const [lockLeft, setLockLeft] = useState(0);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [requestFailed, setRequestFailed] = useState(false);
  const input = useRef<TextInput>(null);

  const me = auth.kind === 'signed_in' ? auth.me : null;
  const pending = me?.status === 'deletion_pending';
  const pro = me?.active_role === 'professional';
  const dual = !!me && me.roles.includes('homeowner') && me.roles.includes('professional');

  useEffect(() => {
    if (!me || pending) return;
    let active = true;
    api
      .request('/me/deletion-preview', { schema: DeletionPreview })
      .then((p) => active && setPreview(p))
      .catch((err: unknown) => active && setPreviewError(messageFor(err)));
    return () => {
      active = false;
    };
    // The preview is read once per visit; the account object changing does not change it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pending]);

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((w) => w - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  useEffect(() => {
    if (lockLeft <= 0) return;
    const t = setTimeout(() => setLockLeft((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [lockLeft]);

  useEffect(() => {
    if (!limitUntil) return;
    const t = setTimeout(() => setLimitUntil(null), Math.max(0, limitUntil.getTime() - Date.now()));
    return () => clearTimeout(t);
  }, [limitUntil]);

  async function sendCode() {
    setSending(true);
    setSendFailed(false);
    try {
      const res = await api.request('/auth/otp/request', {
        method: 'POST',
        body: { purpose: 'step_up', step_up_action: 'deletion_request' },
        schema: OtpRequestAccepted,
      });
      setWait(res.resend_after_s);
      setCode('');
      setCodeState('default');
      setCodeMessage(undefined);
      setRequestFailed(false);
      setPhase({ kind: 'code' });
    } catch (err) {
      const s = err instanceof ApiError ? seconds(err) : null;
      if (err instanceof ApiError && err.status === 429 && s !== null) {
        setLimitUntil(new Date(Date.now() + s * 1000));
      } else {
        setSendFailed(true);
      }
    } finally {
      setSending(false);
    }
  }

  async function confirm() {
    setConfirmOpen(false);
    setDeleting(true);
    setRequestFailed(false);
    setCodeState('verifying');
    setCodeMessage('Confirming');
    try {
      const result = await api.request('/me/deletion-request', {
        method: 'POST',
        body: { otp_code: code },
        idempotencyKey: keys.keyFor(ACTION),
        schema: DeletionRequest,
      });
      keys.release(ACTION);
      setPhase({ kind: 'done', executeAfter: result.execute_after });
    } catch (err) {
      keys.release(ACTION);
      setCodeState('default');
      setCodeMessage(undefined);
      if (!(err instanceof ApiError)) {
        setRequestFailed(true);
      } else if (err.code === 'DELETION_ALREADY_PENDING') {
        const at = err.details.execute_after;
        if (typeof at === 'string') setPhase({ kind: 'done', executeAfter: at });
        else setRequestFailed(true);
      } else if (err.code === 'OTP_INVALID') {
        const left = typeof err.details.attempts_left === 'number' ? err.details.attempts_left : 0;
        setCodeState(left > 0 ? 'invalid' : 'expired');
        setCodeMessage(
          left > 0
            ? `That code doesn't match. You have ${left} ${left === 1 ? 'attempt' : 'attempts'} left.`
            : 'This code has expired. Request a new one.',
        );
        input.current?.focus();
      } else if (err.code === 'OTP_EXPIRED') {
        setCodeState('expired');
        setCodeMessage('This code has expired. Request a new one.');
      } else if (err.code === 'OTP_LOCKED' || err.code === 'RATE_LIMITED') {
        setCodeState('locked');
        setLockLeft(seconds(err) ?? 15 * 60);
      } else {
        setRequestFailed(true);
      }
    } finally {
      setDeleting(false);
    }
  }

  /* ---------- already pending: signing in during the grace period ---------- */
  if (pending && me) {
    const at = me.deletion?.execute_after;
    const mail = supportMailto('Keep my Tatva account');
    return (
      <PushedScreen
        appBar={false}
        center
        footer={
          <>
            <Button
              label="Contact support"
              trailingIcon={ExternalLink}
              disabled={!mail}
              onPress={() => mail && void Linking.openURL(mail)}
            />
            <Button
              label="Sign out"
              variant="tertiary"
              onPress={() => void signOut().then(() => router.replace('/'))}
            />
          </>
        }
      >
        <IconCircle icon={CalendarClock} />
        <Text variant="title1" accessibilityRole="header">
          This account is scheduled for deletion
        </Text>
        <Text variant="body">
          {at ? `It will be deleted on ${formatDay(at)}. ` : ''}
          {pro ? 'Your public profile stays hidden until then. ' : ''}
          To keep your account, contact Tatva support before that date and we&apos;ll restore it.
        </Text>
        <SupportContact />
      </PushedScreen>
    );
  }

  /* ---------- scheduled ---------- */
  if (phase.kind === 'done') {
    const date = formatDay(phase.executeAfter);
    return (
      <PushedScreen
        appBar={false}
        center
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
        <IconCircle icon={CalendarClock} />
        <Text variant="title2" accessibilityRole="header">
          Your account will be deleted on
        </Text>
        <Text variant="display" selectable style={styles.date}>
          {date}
        </Text>
        <Text variant="body">
          {pro ? 'Your profile is hidden now. ' : ''}You&apos;re now signed out on all devices. To
          keep your account, contact Tatva support before that date.
        </Text>
        <SupportContact />
        <Button
          label="Copy the date"
          variant="tertiary"
          icon={Copy}
          fullWidth={false}
          onPress={() => void Share.share({ message: date })}
        />
      </PushedScreen>
    );
  }

  const grace = preview?.grace_days ?? null;
  const graceText = grace ?? 14;
  const date = preview ? formatDay(preview.execute_after_if_requested_now) : '';

  /* ---------- step 2: the code ---------- */
  if (phase.kind === 'code') {
    const locked = codeState === 'locked' && lockLeft > 0;
    const shownState: OtpState = codeState === 'locked' && !locked ? 'default' : codeState;
    const shownMessage = locked
      ? `Too many tries. You can try again in ${clock(lockLeft)}.`
      : codeState === 'locked'
        ? undefined
        : codeMessage;
    const resend: ReactNode =
      wait > 0 ? (
        <Text variant="small" tone="tertiary">
          Send a new code in {clock(wait)}
        </Text>
      ) : (
        <Button
          label="Send a new code"
          variant="tertiary"
          fullWidth={false}
          disabled={locked || sending || deleting}
          loading={sending}
          onPress={() => {
            keys.release(ACTION);
            void sendCode();
          }}
        />
      );
    return (
      <PushedScreen
        title="Delete account"
        onBack={() => {
          setCode('');
          setPhase({ kind: 'explain' });
        }}
        footerEdge
        footer={
          <>
            <Button
              label="Keep my account"
              variant="secondary"
              disabled={deleting}
              onPress={() => router.back()}
            />
            <Button
              label="Delete my account"
              variant="destructive-confirm"
              loading={deleting}
              loadingLabel="Deleting"
              disabled={code.length !== 6 || offline || locked}
              reason={offline ? 'Connect to continue.' : undefined}
              onPress={() => setConfirmOpen(true)}
            />
          </>
        }
      >
        <ProgressSteps step={2} total={2} />
        <Text variant="title2" accessibilityRole="header">
          Enter the code to confirm
        </Text>
        <Text variant="small" tone="secondary">
          We&apos;ve sent a 6-digit code to your mobile number ending {me?.phone_last2}.
        </Text>
        {requestFailed ? <Banner tone="danger" title={REQUEST_FAILED} urgent /> : null}
        <View style={styles.otp}>
          <OtpField
            ref={input}
            value={code}
            state={shownState}
            message={shownMessage}
            editable={!deleting}
            onChangeText={(v) => {
              setCode(v);
              if (codeState === 'invalid' || codeState === 'expired') {
                setCodeState('default');
                setCodeMessage(undefined);
              }
            }}
          />
          {resend}
        </View>
        <Dialog
          visible={confirmOpen}
          title="Delete your account?"
          body={`This starts a ${graceText}-day countdown.`}
          confirmLabel="Delete"
          destructive
          onConfirm={() => void confirm()}
          onCancel={() => setConfirmOpen(false)}
        />
      </PushedScreen>
    );
  }

  /* ---------- step 1: what happens ---------- */
  const conversations = preview?.open_conversations ?? 0;
  const projects = preview?.published_projects ?? 0;
  const status = me?.professional?.verification_status;
  const lines: Line[] = pro
    ? [
        {
          icon: EyeOff,
          text: "Your public profile is hidden from today. Homeowners can't find you or send new enquiries.",
        },
        ...(status === 'verified' && me?.professional
          ? [
              {
                icon: Link2Off,
                text: `Your shared link, /professionals/${me.professional.slug}, shows 'not available'.`,
              },
            ]
          : []),
        ...(projects > 0
          ? [
              {
                icon: Images,
                text: `Your ${projects} portfolio ${projects === 1 ? 'project and its photos are' : 'projects and their photos are'} removed when the deletion runs.`,
              },
            ]
          : []),
        ...(status && status !== 'not_started'
          ? [
              {
                icon: FileX,
                text: 'Your verification documents are erased when the deletion runs.',
              },
            ]
          : []),
        ...(conversations > 0
          ? [
              {
                icon: MessagesSquare,
                text: `Your ${conversations} ${conversations === 1 ? 'conversation stays' : 'conversations stay'} with the homeowners you wrote to. Your name is shown as 'Former member' and nobody can reply.`,
              },
            ]
          : []),
        {
          icon: CalendarClock,
          text: preview
            ? `The deletion runs on ${date}, ${graceText} days from today. After that it cannot be undone.`
            : 'The deletion runs on',
          loading: !preview,
        },
        {
          icon: LifeBuoy,
          text: "Changed your mind before then? Contact support and we'll restore your account.",
        },
        ...(dual
          ? [
              {
                icon: UserRound,
                text: 'This deletes your whole account, including your homeowner side.',
              },
            ]
          : []),
      ]
    : [
        {
          icon: CalendarClock,
          text: preview
            ? `Your account and details will be erased on ${date}.`
            : 'Your account and details will be erased on',
          loading: !preview,
        },
        {
          icon: MessagesSquare,
          text: `Messages you sent stay with the people you wrote to, shown as from "Former member".${
            conversations > 0
              ? ` You have ${conversations} ${conversations === 1 ? 'conversation' : 'conversations'}.`
              : ''
          }`,
          loading: !preview,
        },
        ...(dual
          ? [
              {
                icon: EyeOff,
                text: 'Your professional profile and portfolio will be hidden now and removed on the same date.',
              },
            ]
          : []),
        {
          icon: LifeBuoy,
          text: `For ${graceText} days you can stop the deletion by contacting Tatva support. After that it cannot be undone.`,
        },
      ];

  const limited = limitUntil !== null;
  return (
    <PushedScreen
      title="Delete account"
      footerEdge
      footer={
        <>
          <Button label="Keep my account" variant="secondary" onPress={() => router.back()} />
          <Button
            label="Continue to delete"
            loading={sending}
            loadingLabel="Sending code"
            disabled={!ticked || offline || limited || !preview}
            reason={
              offline
                ? 'Connect to continue.'
                : !ticked
                  ? 'Tick "I understand" to continue.'
                  : undefined
            }
            onPress={() => void sendCode()}
          />
        </>
      }
    >
      <ProgressSteps step={1} total={2} />
      <Text variant="title2" accessibilityRole="header">
        What happens when you delete your account
      </Text>
      {from === 'withdraw' ? <Banner tone="info" title="You chose to withdraw consent." /> : null}
      {limitUntil ? (
        <Banner
          tone="warning"
          title={`You've tried this several times. You can try again after ${formatTime(limitUntil)}.`}
          message="Or contact Tatva support."
        />
      ) : null}
      {sendFailed ? <Banner tone="danger" title={REQUEST_FAILED} urgent /> : null}
      <Tag label="Counsel copy placeholder" />
      <Consequences lines={lines} />
      {previewError ? <FieldMessage message={previewError} /> : null}
      <Placeholder
        label="Counsel copy placeholder"
        text={
          pro
            ? 'What Tatva must keep and why: consent records, audit and security logs for the legal minimum.'
            : 'Some records are kept only for as long as the law requires.'
        }
      />
      <Checkbox label="I understand" checked={ticked} onChange={setTicked} />
    </PushedScreen>
  );
}

const styles = StyleSheet.create({
  cons: { gap: space[12] },
  consRow: { flexDirection: 'row', gap: space[12], alignItems: 'flex-start' },
  consIcon: { paddingTop: space[2] },
  consText: { flex: 1, gap: space[4] },
  bone: {
    height: space[12],
    width: '40%',
    borderRadius: radius.xs,
    backgroundColor: color.bgSunken,
  },
  otp: { gap: space[12], alignItems: 'flex-start' },
  circle: {
    width: space[64],
    height: space[64],
    borderRadius: radius.ctl,
    backgroundColor: color.warningBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  date: { fontVariant: ['tabular-nums', 'lining-nums'] },
});
