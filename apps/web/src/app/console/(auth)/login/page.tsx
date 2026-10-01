'use client';

import { AdminChallenge } from '@tatva/contracts';
import { useRouter } from 'next/navigation';
import { useState, type FormEvent } from 'react';
import { Button } from '@/components/ui/Button';
import { Field } from '@/components/ui/Field';
import { AdminApiError, adminMessage, adminPost, challengeStore } from '@/lib/admin-client';
import styles from '../auth.module.css';
import { Titles } from '../Titles';

/** ADM-01 Staff sign-in: email and password, then two-factor (08 §4.2.1). */
export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const ch = await adminPost('/auth/login', { email, password }, AdminChallenge);
      challengeStore.set(ch.challenge_id);
      router.push(ch.enrolment_required ? '/setup?step=enrol' : '/login/2fa');
    } catch (err) {
      setError(adminMessage(err));
      if (err instanceof AdminApiError && err.code === 'INVALID_CREDENTIALS') setPassword('');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Titles title="Operations" lede="Staff access only. Everything you do here is recorded." />
      <form className={styles.form} onSubmit={(e) => void submit(e)} noValidate>
        <Field
          label="Work email"
          type="email"
          autoComplete="username"
          required
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
        <Field
          label="Password"
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={error}
        />
        <Button type="submit" loading={busy} disabled={!email || !password}>
          Continue
        </Button>
      </form>
      <p className={styles.note}>
        Two-factor sign-in with an authenticator app is required for every staff account.
      </p>
    </>
  );
}
