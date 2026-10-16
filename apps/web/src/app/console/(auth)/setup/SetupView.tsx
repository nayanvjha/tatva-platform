'use client';

import { AdminChallenge } from '@tatva/contracts';
import { CircleAlert } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { Button, ButtonLink } from '@/components/ui/Button';
import { PasswordField } from '@/components/ui/PasswordField';
import { Banner } from '@/components/ui/Status';
import { useOnline } from '@/components/ui/useOnline';
import { adminPost, challengeStore, setupMessage } from '@/lib/admin-client';
import styles from '../auth.module.css';
import { OfflineNotice } from '../notices';

type Step = { kind: 'password'; token: string } | { kind: 'enrol' } | { kind: 'invalid' };

function initialStep(): Step {
  const token = new URLSearchParams(window.location.hash.slice(1)).get('token');
  if (token) return { kind: 'password', token };
  return challengeStore.get() ? { kind: 'enrol' } : { kind: 'invalid' };
}

/**
 * The invite step before ADM-23 enrol (alignment default: kept, styled to the sheet). The
 * one-time setup link carries the token in the URL fragment so it never reaches server logs;
 * the new password opens a sign-in challenge and the person continues at /setup-2fa.
 * `/setup` with a challenge but no token (the old `?step=enrol` link) goes straight there.
 */
export default function SetupView() {
  const router = useRouter();
  // Rendered only in the browser (see page.tsx): the token is in the URL fragment.
  const [step] = useState<Step>(initialStep);

  // Once the token is held in state, remove it from the address bar and history. A link opened
  // on an already-open setup page only changes the fragment, so reload to read the new token.
  useEffect(() => {
    if (window.location.hash) window.history.replaceState(null, '', window.location.pathname);
    const onHash = () => window.location.reload();
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  useEffect(() => {
    if (step.kind === 'enrol') router.replace('/setup-2fa');
  }, [step.kind, router]);

  if (step.kind === 'enrol') return null;
  if (step.kind === 'invalid') {
    return (
      <>
        <div className={styles.titled}>
          <h1 className={`t-title-1 ${styles.title}`}>Setup link needed</h1>
          <p className={styles.body}>
            Open the one-time setup link you were given, or sign in if your account is already set
            up.
          </p>
        </div>
        <ButtonLink href="/login" variant="primary">
          Sign in
        </ButtonLink>
      </>
    );
  }
  return <PasswordStep token={step.token} onDone={() => router.push('/setup-2fa')} />;
}

function PasswordStep({ token, onDone }: { token: string; onDone: () => void }) {
  const online = useOnline();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [mismatch, setMismatch] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || !online) return;
    if (password !== confirm) {
      setMismatch('The two passwords do not match.');
      return;
    }
    setBusy(true);
    setMismatch(null);
    setError(null);
    try {
      const ch = await adminPost('/auth/password/set', { token, password }, AdminChallenge);
      challengeStore.set(ch.challenge_id);
      onDone();
    } catch (err) {
      setError(setupMessage(err));
      setBusy(false);
    }
  }

  return (
    <>
      {!online ? <OfflineNotice text="You're offline. Connect to continue." /> : null}
      {error ? <Banner tone="danger" icon={CircleAlert} urgent title={error} /> : null}
      <div className={styles.titled}>
        <h1 className={`t-title-1 ${styles.title}`}>Set your password</h1>
        <p className={styles.body}>Then you&apos;ll set up two-step verification.</p>
      </div>
      <form className={styles.stack} onSubmit={(e) => void submit(e)} noValidate>
        <div className={styles.stack}>
          <PasswordField
            label="New password"
            autoComplete="new-password"
            helper="At least 12 characters. Not based on your email."
            value={password}
            readOnly={busy}
            disabled={!online}
            onChange={(e) => setPassword(e.target.value)}
          />
          <PasswordField
            label="Repeat the password"
            autoComplete="new-password"
            value={confirm}
            readOnly={busy}
            disabled={!online}
            error={mismatch}
            onChange={(e) => setConfirm(e.target.value)}
          />
        </div>
        <Button
          type="submit"
          full
          loading={busy}
          loadingLabel="Saving"
          disabled={!online || password.length < 12 || !confirm}
        >
          Continue
        </Button>
      </form>
    </>
  );
}
