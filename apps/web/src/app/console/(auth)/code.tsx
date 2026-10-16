'use client';

import { AdminMe } from '@tatva/contracts';
import { ChevronDown, ChevronUp, Info } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useId, useRef, useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { OtpField, type OtpState } from '@/components/ui/OtpField';
import { Banner } from '@/components/ui/Status';
import { toastAfterNavigation } from '@/components/ui/Toast';
import { useOnline } from '@/components/ui/useOnline';
import { adminPost, challengeStore, clock, codeProblem, WRONG_CODE } from '@/lib/admin-client';
import styles from './auth.module.css';
import { ErrorNotice, OfflineNotice, useCountdown } from './notices';

export const LOST_TITLE = 'Ask a super admin to reset two-step verification for your account.';
export const LOST_LINE = "You'll set it up again at your next sign-in.";

/** "Lost access to your authenticator?" (verify only) and "Use a different account". */
export function CodeLinks({
  lost,
  lostOpen,
  onToggleLost,
  onDifferentAccount,
}: {
  lost: boolean;
  lostOpen: boolean;
  onToggleLost: () => void;
  onDifferentAccount: () => void;
}) {
  const panel = useId();
  return (
    <div className={styles.links}>
      {lost ? (
        <>
          <button
            type="button"
            className={styles.link}
            aria-expanded={lostOpen}
            aria-controls={panel}
            onClick={onToggleLost}
          >
            Lost access to your authenticator?
            {lostOpen ? (
              <ChevronUp size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
            ) : (
              <ChevronDown size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
            )}
          </button>
          <div id={panel} hidden={!lostOpen}>
            <Banner tone="neutral" icon={Info} title={LOST_TITLE} message={LOST_LINE} />
          </div>
        </>
      ) : null}
      <button type="button" className={styles.link} onClick={onDifferentAccount}>
        Use a different account
      </button>
    </div>
  );
}

/** The challenge has ended: cells disabled, and the only action goes back to ADM-01. */
export function ExpiredPanel({ title, onBack }: { title: string; onBack: () => void }) {
  return (
    <>
      <ErrorNotice text="Your sign-in took too long. Sign in again." />
      <h1 className={`t-title-1 ${styles.title}`}>{title}</h1>
      <OtpField value="" onChange={() => undefined} state="locked" message="" />
      <Button full onClick={onBack}>
        Back to sign-in
      </Button>
    </>
  );
}

export interface CodeStep {
  code: string;
  setCode: (v: string) => void;
  otpState: OtpState;
  otpMessage: string;
  notice: ReactNode;
  busy: boolean;
  disabled: boolean;
  expired: boolean;
  submit: (value?: string) => void;
  restart: () => void;
  otpRef: React.RefObject<HTMLInputElement | null>;
}

/**
 * One six-digit code against the sign-in challenge (ADM-23 verify and enrol): the sixth digit
 * submits by itself; a wrong code clears the cells and puts focus on the first; an ended
 * challenge goes back to ADM-01; a lock counts down; a failed request keeps the code; offline
 * locks the cells. On success the console opens at the requested route, else Today.
 */
export function useCodeStep({
  endpoint,
  successToast,
}: {
  endpoint: '/auth/2fa' | '/auth/2fa/enrol/confirm';
  successToast?: string;
}): CodeStep {
  const router = useRouter();
  const online = useOnline();
  const otpRef = useRef<HTMLInputElement>(null);
  // Rendered only in the browser (see page.tsx), so storage can be read at first render.
  const [challenge] = useState<string | null>(() => challengeStore.get());
  const [code, setCode] = useState('');
  const [wrong, setWrong] = useState(false);
  const [failed, setFailed] = useState(false);
  const [rate, setRate] = useState<{ text: string; until: number } | null>(null);
  const [lockUntil, setLockUntil] = useState<number | null>(null);
  const [expired, setExpired] = useState(challenge === null);
  const [busy, setBusy] = useState(false);
  const seconds = useCountdown(lockUntil ?? rate?.until ?? null);

  async function submit(value = code) {
    if (!challenge || busy || !online || locked || limited || value.length !== 6) return;
    setBusy(true);
    setWrong(false);
    setFailed(false);
    try {
      await adminPost(endpoint, { challenge_id: challenge, code: value }, AdminMe);
      const next = challengeStore.next();
      challengeStore.clear();
      if (successToast) toastAfterNavigation(successToast);
      router.replace(next);
      router.refresh();
    } catch (err) {
      const p = codeProblem(err);
      setBusy(false);
      if (p.kind === 'wrong') {
        setWrong(true);
        setCode('');
        otpRef.current?.focus();
      } else if (p.kind === 'expired') {
        challengeStore.clear();
        setExpired(true);
      } else if (p.kind === 'locked') {
        setCode('');
        setLockUntil(p.until);
      } else if (p.kind === 'rate') {
        setRate({ text: p.text, until: p.until });
      } else {
        setFailed(true);
      }
    }
  }

  const locked = lockUntil !== null && seconds > 0;
  const limited = rate !== null && seconds > 0;
  let otpState: OtpState = 'default';
  let otpMessage = '';
  if (!online || limited) otpState = 'locked';
  else if (locked) {
    otpState = 'locked';
    otpMessage = `Too many wrong codes. This account is locked for ${clock(seconds)}.`;
  } else if (busy) otpState = 'verifying';
  else if (wrong) {
    otpState = 'invalid';
    otpMessage = WRONG_CODE;
  }

  let notice: ReactNode = null;
  if (!online) notice = <OfflineNotice text="You're offline. Connect to continue." />;
  else if (limited && rate) notice = <ErrorNotice text={rate.text} />;
  else if (failed) notice = <ErrorNotice text="We couldn't check your code. Try again." />;

  return {
    code,
    setCode: (v) => {
      setCode(v);
      if (v) setWrong(false);
    },
    otpState,
    otpMessage,
    notice,
    busy,
    disabled: !online || locked || limited || code.length !== 6,
    expired,
    submit: (value) => void submit(value),
    restart: () => {
      challengeStore.clear();
      router.push('/login');
    },
    otpRef,
  };
}
