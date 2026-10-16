'use client';

import { AdminChallenge } from '@tatva/contracts';
import { useRouter } from 'next/navigation';
import { useRef, useState, type FormEvent, type ReactNode, type Ref } from 'react';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { PasswordField } from '@/components/ui/PasswordField';
import { useOnline } from '@/components/ui/useOnline';
import { adminPost, challengeStore, signInProblem, type SignInProblem } from '@/lib/admin-client';
import type { SessionEnd } from '@/lib/admin-paths';
import styles from '../auth.module.css';
import {
  EndedNotice,
  ErrorNotice,
  LockNotice,
  MaintenanceNotice,
  OfflineNotice,
  useCountdown,
} from '../notices';

export const EMAIL_MISSING = 'Enter your work email.';
export const PASSWORD_MISSING = 'Enter your password.';

/** What sits above the heading, in order: maintenance, then the one current notice. */
export function SignInNotices({
  maintenance,
  offline,
  problem,
  lockSeconds,
  ended,
}: {
  maintenance: boolean;
  offline: boolean;
  problem: SignInProblem | null;
  lockSeconds: number;
  ended: SessionEnd | null;
}) {
  let notice: ReactNode = null;
  if (offline) notice = <OfflineNotice text="You're offline. Connect to sign in." />;
  else if (problem?.kind === 'locked') notice = <LockNotice seconds={lockSeconds} />;
  else if (problem) notice = <ErrorNotice text={problem.text} />;
  else if (ended) notice = <EndedNotice ended={ended} />;
  return (
    <>
      {maintenance ? <MaintenanceNotice /> : null}
      {notice}
    </>
  );
}

/**
 * The ADM-01 form as drawn: "Tatva operations", Work email, Password with the show or hide
 * toggle, "Sign in" (full width, "Signing in" while it runs) and the two helper lines. Fields
 * are read-only while signing in and disabled offline. The button reads as not ready until both
 * fields have content, and pressing it then shows the field errors.
 */
export function SignInPanel({
  notices,
  email,
  password,
  emailError,
  passwordError,
  busy,
  offline,
  blocked,
  onEmail,
  onPassword,
  onSubmit,
  onBlocked,
  emailRef,
  passwordRef,
}: {
  notices: ReactNode;
  email: string;
  password: string;
  emailError: string | null;
  passwordError: string | null;
  busy: boolean;
  offline: boolean;
  /** Locked or rate limited: the button stays disabled until the wait is over. */
  blocked: boolean;
  onEmail: (v: string) => void;
  onPassword: (v: string) => void;
  onSubmit: (e: FormEvent) => void;
  onBlocked: () => void;
  emailRef?: Ref<HTMLInputElement>;
  passwordRef?: Ref<HTMLInputElement>;
}) {
  return (
    <>
      {notices}
      <h1 className={`t-title-1 ${styles.title}`}>Tatva operations</h1>
      <form className={styles.stack} onSubmit={onSubmit} noValidate>
        <div className={styles.stack}>
          <Field
            ref={emailRef}
            label="Work email"
            type="email"
            autoFocus
            autoComplete="username"
            placeholder="name@tatva.example"
            value={email}
            readOnly={busy}
            disabled={offline}
            error={emailError}
            onChange={(e) => onEmail(e.target.value)}
          />
          <PasswordField
            ref={passwordRef}
            label="Password"
            autoComplete="current-password"
            value={password}
            readOnly={busy}
            disabled={offline}
            error={passwordError}
            onChange={(e) => onPassword(e.target.value)}
          />
        </div>
        <div className={styles.stack}>
          <Button
            type="submit"
            full
            loading={busy}
            loadingLabel="Signing in"
            disabled={offline || blocked || !email || !password}
            onInactiveClick={onBlocked}
          >
            Sign in
          </Button>
          <div className={styles.notes}>
            <p className={styles.note}>
              Two-step verification is required for every staff account.
            </p>
            <p className={styles.note}>Forgot your password? Ask a super admin.</p>
          </div>
        </div>
      </form>
    </>
  );
}

/** ADM-01 Staff sign-in: email and password, then two-step verification (08 §4.2.1). */
export function SignInForm({
  ended,
  next,
  maintenance,
}: {
  ended: SessionEnd | null;
  next: string | null;
  maintenance: boolean;
}) {
  const router = useRouter();
  const online = useOnline();
  const emailRef = useRef<HTMLInputElement>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [emailError, setEmailError] = useState<string | null>(null);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [problem, setProblem] = useState<SignInProblem | null>(null);
  const [waitUntil, setWaitUntil] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const seconds = useCountdown(waitUntil);
  const waiting = waitUntil !== null && seconds > 0;
  // The lock or rate limit is over: the notice goes and the button returns.
  if (waitUntil !== null && seconds === 0) {
    setWaitUntil(null);
    setProblem(null);
  }

  /** Empty fields on submit: field errors, focus on the first field in error. */
  function validate(): boolean {
    const e = email.trim() ? null : EMAIL_MISSING;
    const p = password ? null : PASSWORD_MISSING;
    setEmailError(e);
    setPasswordError(p);
    if (e) emailRef.current?.focus();
    else if (p) passwordRef.current?.focus();
    return !e && !p;
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || waiting || !online || !validate()) return;
    setBusy(true);
    setProblem(null);
    try {
      const ch = await adminPost('/auth/login', { email: email.trim(), password }, AdminChallenge);
      challengeStore.set(ch.challenge_id, next);
      router.push(ch.enrolment_required ? '/setup-2fa' : '/login/2fa');
    } catch (err) {
      const p = signInProblem(err);
      setProblem(p);
      if (p.kind === 'locked') setWaitUntil(p.until);
      if (p.kind === 'rate') setWaitUntil(p.until);
      if (p.kind === 'credentials' || p.kind === 'locked') {
        // The same words for every credential failure; the password is cleared, the email kept.
        setPassword('');
        passwordRef.current?.focus();
      }
      setBusy(false);
    }
  }

  return (
    <SignInPanel
      notices={
        <SignInNotices
          maintenance={maintenance}
          offline={!online}
          problem={problem}
          lockSeconds={seconds}
          ended={ended}
        />
      }
      email={email}
      password={password}
      emailError={emailError}
      passwordError={passwordError}
      busy={busy}
      offline={!online}
      blocked={waiting}
      onEmail={(v) => {
        setEmail(v);
        if (emailError && v.trim()) setEmailError(null);
      }}
      onPassword={(v) => {
        setPassword(v);
        if (passwordError && v) setPasswordError(null);
      }}
      onSubmit={(e) => void submit(e)}
      onBlocked={() => {
        if (online && !waiting) validate();
      }}
      emailRef={emailRef}
      passwordRef={passwordRef}
    />
  );
}
