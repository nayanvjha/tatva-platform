'use client';

import { AdminMe } from '@tatva/contracts';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Button, ButtonLink } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { AdminApiError, adminMessage, adminPost, challengeStore } from '@/lib/admin-client';
import styles from '../../auth.module.css';
import { Titles } from '../../Titles';

/** ADM-23 (verify): the 6-digit code from the authenticator app (08 §4.2.2). */
export default function TwoFactorView() {
  const router = useRouter();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Rendered only in the browser (see page.tsx), so storage can be read at first render.
  const [challenge] = useState<string | null>(() => challengeStore.get());

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!challenge) return;
    setBusy(true);
    setError(null);
    try {
      await adminPost('/auth/2fa', { challenge_id: challenge, code }, AdminMe);
      challengeStore.clear();
      router.replace('/');
      router.refresh();
    } catch (err) {
      setError(adminMessage(err));
      setCode('');
      if (
        err instanceof AdminApiError &&
        (err.code === 'CHALLENGE_EXPIRED' || err.code === 'STAFF_LOCKED')
      )
        challengeStore.clear();
    } finally {
      setBusy(false);
    }
  }

  if (challenge === null) {
    return (
      <>
        <Titles title="Start again" lede="This sign-in has expired or was opened in another tab." />
        <ButtonLink href="/login" variant="primary">
          Sign in
        </ButtonLink>
      </>
    );
  }
  return (
    <>
      <Titles title="Two-factor code" lede="Enter the 6-digit code from your authenticator app." />
      <form className={styles.form} onSubmit={(e) => void submit(e)} noValidate>
        <Field
          label="6-digit code"
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9]{6}"
          maxLength={6}
          autoFocus
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
          error={error}
        />
        <Button type="submit" loading={busy} disabled={code.length !== 6 || !challenge}>
          Sign in
        </Button>
      </form>
      <p className={styles.note}>
        Lost your phone? A super admin can reset two-factor for your account.
      </p>
    </>
  );
}
