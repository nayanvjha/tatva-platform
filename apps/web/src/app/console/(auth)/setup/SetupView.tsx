'use client';

import { AdminChallenge, AdminEnrolment, AdminMe } from '@tatva/contracts';
import QRCode from 'qrcode';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { Button, ButtonLink } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { adminMessage, adminPost, challengeStore } from '@/lib/admin-client';
import styles from '../auth.module.css';
import { Titles } from '../Titles';

type Step =
  { kind: 'password'; token: string } | { kind: 'enrol'; challenge: string } | { kind: 'invalid' };

function initialStep(): Step {
  const token = new URLSearchParams(window.location.hash.slice(1)).get('token');
  if (token) return { kind: 'password', token };
  const challenge = challengeStore.get();
  return challenge ? { kind: 'enrol', challenge } : { kind: 'invalid' };
}

/**
 * ADM-23 setup: invite acceptance (password) then authenticator enrolment (08 §4.2.6, §4.2.3,
 * §4.2.4). The invite token arrives in the URL fragment so it never reaches server logs.
 */
export default function SetupView() {
  // Rendered only in the browser (see page.tsx): the token is in the URL fragment.
  const [step, setStep] = useState<Step>(initialStep);

  // Once the token is held in state, remove it from the address bar and history. A link opened
  // on an already-open setup page only changes the fragment, so reload to read the new token.
  useEffect(() => {
    if (window.location.hash) window.history.replaceState(null, '', window.location.pathname);
    const onHash = () => window.location.reload();
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  if (step.kind === 'invalid') {
    return (
      <>
        <Titles
          title="Setup link needed"
          lede="Open the one-time setup link you were given, or sign in if your account is already set up."
        />
        <ButtonLink href="/login" variant="primary">
          Sign in
        </ButtonLink>
      </>
    );
  }
  if (step.kind === 'password')
    return (
      <PasswordStep
        token={step.token}
        onDone={(challenge) => setStep({ kind: 'enrol', challenge })}
      />
    );
  return <EnrolStep challenge={step.challenge} />;
}

function PasswordStep({ token, onDone }: { token: string; onDone: (challenge: string) => void }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (password !== confirm) {
      setError('The two passwords do not match.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const ch = await adminPost('/auth/password/set', { token, password }, AdminChallenge);
      challengeStore.set(ch.challenge_id);
      onDone(ch.challenge_id);
    } catch (err) {
      setError(adminMessage(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Titles
        title="Set your password"
        lede="Step 1 of 2. Then you will connect an authenticator app."
      />
      <form className={styles.form} onSubmit={(e) => void submit(e)} noValidate>
        <Field
          label="New password"
          type="password"
          autoComplete="new-password"
          helper="At least 12 characters. Not based on your email."
          value={password}
          onChange={(e) => setPassword(e.target.value)}
        />
        <Field
          label="Repeat the password"
          type="password"
          autoComplete="new-password"
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          error={error}
        />
        <Button type="submit" loading={busy} disabled={password.length < 12 || !confirm}>
          Continue
        </Button>
      </form>
    </>
  );
}

function EnrolStep({ challenge }: { challenge: string }) {
  const router = useRouter();
  const [enrolment, setEnrolment] = useState<AdminEnrolment | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    adminPost('/auth/2fa/enrol', { challenge_id: challenge }, AdminEnrolment).then(
      async (e) => {
        const url = await QRCode.toDataURL(e.otpauth_uri, {
          margin: 1, // token-lint-ignore: QR quiet zone in modules
          width: 400,
          errorCorrectionLevel: 'M',
        }); // token-lint-ignore: QR image pixels
        if (!active) return;
        setEnrolment(e);
        setQr(url);
      },
      (err: unknown) => active && setError(adminMessage(err)),
    );
    return () => {
      active = false;
    };
  }, [challenge]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await adminPost('/auth/2fa/enrol/confirm', { challenge_id: challenge, code }, AdminMe);
      challengeStore.clear();
      router.replace('/');
      router.refresh();
    } catch (err) {
      setError(adminMessage(err));
      setCode('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Titles
        title="Connect your authenticator"
        lede="Step 2 of 2. Two-factor is required for every staff account."
      />
      <ol className={styles.steps}>
        <li>
          Open an authenticator app (Google Authenticator, Microsoft Authenticator, 1Password).
        </li>
        <li>Scan the code below, or type the key.</li>
        <li>Enter the 6-digit code the app shows.</li>
      </ol>
      {qr && enrolment ? (
        <>
          {/* eslint-disable-next-line @next/next/no-img-element -- a generated data URL */}
          <img
            className={styles.qr}
            src={qr}
            alt="QR code for your authenticator app"
            width={200}
            height={200}
          />
          <p className={styles.secret} aria-label="Setup key">
            {enrolment.secret_base32.replace(/(.{4})/g, '$1 ').trim()}
          </p>
        </>
      ) : null}
      <form className={styles.form} onSubmit={(e) => void submit(e)} noValidate>
        <Field
          label="6-digit code"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          error={error}
        />
        <Button type="submit" loading={busy} disabled={code.length !== 6 || !enrolment}>
          Finish setup
        </Button>
      </form>
    </>
  );
}
