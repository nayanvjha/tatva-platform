'use client';

import type { LegalNotice, Me } from '@tatva/contracts';
import { useEffect, useRef, useState } from 'react';
import styles from '../studio.module.css';
import {
  currentNotices,
  giveConsent,
  phoneFromInput,
  readMember,
  requestCode,
  signInError,
  verifyCode,
} from './member-client';

/** DS-008 sign-in words (plain British English, sentence case, never "AI"). */
export const SIGN_IN_COPY = {
  title: 'Sign in to save to your account',
  phone_label: 'Mobile number',
  phone_hint: 'We send a 6 digit code by text message.',
  send: 'Send code',
  sending: 'Sending code',
  code_label: '6 digit code',
  code_sent: 'We sent a code to',
  check: 'Sign in',
  checking: 'Checking code',
  signing_in: 'Signing you in',
  resend: 'Send a new code',
  resend_in: (s: number) => `You can ask for a new code in ${s} seconds.`,
  other_number: 'Use a different number',
  bad_phone: 'Enter a 10 digit mobile number.',
  bad_code: 'Enter the 6 digit code.',
  consent_title: 'Before you save',
  consent_body:
    'Tatva keeps your designs in your account. Read how Tatva uses your information, then agree to continue.',
  consent_agree: 'Agree and continue',
  consent_saving: 'Saving your choice',
  retry: 'Try again',
} as const;

type Step =
  | { kind: 'phone' }
  | { kind: 'code'; phone: string; resendAt: number }
  | { kind: 'consent'; notices: LegalNotice[] };

/**
 * DS-008: phone and one-time code on the web, the same OTP service, limits and accounts as the
 * phone app. A new number sees the current notice and agrees (`POST /me/consents`) before the
 * account is used. Progress is in words; errors are announced (`role="alert"`).
 */
export function SignInForm({
  onSignedIn,
  initialPhone = '',
  consentBody = SIGN_IN_COPY.consent_body,
}: {
  onSignedIn: (me: Me) => void;
  initialPhone?: string;
  /** EC-017: the supplier area says what its account keeps; the Plan Studio keeps the default. */
  consentBody?: string;
}) {
  const [step, setStep] = useState<Step>({ kind: 'phone' });
  const [phone, setPhone] = useState(initialPhone);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const codeRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (step.kind !== 'code') return;
    codeRef.current?.focus();
    const t = setInterval(() => setNow(Date.now()), 1_000);
    return () => clearInterval(t);
  }, [step.kind]);

  const send = async (e164: string) => {
    setBusy(SIGN_IN_COPY.sending);
    setError(null);
    const r = await requestCode(e164);
    setBusy(null);
    if (!r.ok) return setError(signInError(r));
    setStep({ kind: 'code', phone: e164, resendAt: Date.now() + r.data.resend_after_s * 1_000 });
    setNow(Date.now());
  };

  const finish = async () => {
    setBusy(SIGN_IN_COPY.signing_in);
    const m = await readMember();
    setBusy(null);
    if (m.kind === 'signed_in') onSignedIn(m.me);
    else setError('Something went wrong. Try again.');
  };

  const check = async (s: Extract<Step, { kind: 'code' }>) => {
    if (!/^\d{6}$/.test(code)) return setError(SIGN_IN_COPY.bad_code);
    setBusy(SIGN_IN_COPY.checking);
    setError(null);
    const r = await verifyCode(s.phone, code);
    setBusy(null);
    if (!r.ok) return setError(signInError(r));
    if (r.data.next === 'consent') {
      const notices = await currentNotices();
      if (!notices.ok) return setError(signInError(notices));
      setStep({ kind: 'consent', notices: notices.data.data });
      return;
    }
    onSignedIn(r.data.user);
  };

  const agree = async () => {
    setBusy(SIGN_IN_COPY.consent_saving);
    setError(null);
    const r = await giveConsent();
    setBusy(null);
    if (!r.ok) return setError(signInError(r));
    await finish();
  };

  const alert = error ? (
    <p className={styles.error} role="alert">
      {error}
    </p>
  ) : null;
  const progress = busy ? (
    <p className={styles.muted} role="status">
      {busy}
    </p>
  ) : null;

  if (step.kind === 'consent')
    return (
      <div className={styles.column} data-testid="sign-in-consent">
        <h3 className={styles.cardTitle}>{SIGN_IN_COPY.consent_title}</h3>
        <p className={styles.muted}>{consentBody}</p>
        <ul className={styles.list}>
          {step.notices.map((n) => (
            <li key={n.id}>
              <a href={n.body_url} target="_blank" rel="noreferrer">
                {n.kind === 'privacy' ? 'Privacy notice' : 'Terms of use'} (version {n.version})
              </a>
            </li>
          ))}
        </ul>
        {alert}
        {progress}
        <button
          type="button"
          className={`${styles.btn} ${styles.btnPrimary}`}
          disabled={busy !== null}
          onClick={() => void agree()}
        >
          {SIGN_IN_COPY.consent_agree}
        </button>
      </div>
    );

  if (step.kind === 'code') {
    const wait = Math.max(0, Math.ceil((step.resendAt - now) / 1_000));
    return (
      <form
        className={styles.column}
        data-testid="sign-in-code"
        onSubmit={(e) => {
          e.preventDefault();
          void check(step);
        }}
      >
        <p className={styles.muted}>
          {SIGN_IN_COPY.code_sent} {step.phone.replace(/^\+91(\d{5})(\d{5})$/, '+91 $1 $2')}
        </p>
        <label className={styles.label} htmlFor="tatva-sign-in-code">
          {SIGN_IN_COPY.code_label}
        </label>
        <input
          ref={codeRef}
          id="tatva-sign-in-code"
          className={styles.input}
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
        />
        {alert}
        {progress}
        <button
          type="submit"
          className={`${styles.btn} ${styles.btnPrimary}`}
          disabled={busy !== null}
        >
          {SIGN_IN_COPY.check}
        </button>
        {wait > 0 ? (
          <p className={styles.muted}>{SIGN_IN_COPY.resend_in(wait)}</p>
        ) : (
          <button
            type="button"
            className={styles.btnGhost}
            disabled={busy !== null}
            onClick={() => void send(step.phone)}
          >
            {SIGN_IN_COPY.resend}
          </button>
        )}
        <button
          type="button"
          className={styles.btnGhost}
          onClick={() => {
            setCode('');
            setError(null);
            setStep({ kind: 'phone' });
          }}
        >
          {SIGN_IN_COPY.other_number}
        </button>
      </form>
    );
  }

  return (
    <form
      className={styles.column}
      data-testid="sign-in-phone"
      onSubmit={(e) => {
        e.preventDefault();
        const e164 = phoneFromInput(phone);
        if (!e164) return setError(SIGN_IN_COPY.bad_phone);
        void send(e164);
      }}
    >
      <label className={styles.label} htmlFor="tatva-sign-in-phone">
        {SIGN_IN_COPY.phone_label}
      </label>
      <div className={styles.row}>
        <span aria-hidden="true">+91</span>
        <input
          id="tatva-sign-in-phone"
          className={styles.input}
          type="tel"
          inputMode="numeric"
          autoComplete="tel-national"
          aria-describedby="tatva-sign-in-phone-hint"
          value={phone}
          onChange={(e) => setPhone(e.target.value)}
        />
      </div>
      <p id="tatva-sign-in-phone-hint" className={styles.muted}>
        {SIGN_IN_COPY.phone_hint}
      </p>
      {alert}
      {progress}
      <button
        type="submit"
        className={`${styles.btn} ${styles.btnPrimary}`}
        disabled={busy !== null}
      >
        {SIGN_IN_COPY.send}
      </button>
    </form>
  );
}
