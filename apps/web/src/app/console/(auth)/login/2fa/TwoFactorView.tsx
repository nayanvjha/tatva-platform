'use client';

import { useState, type FormEvent, type ReactNode, type Ref } from 'react';
import { Button } from '@/components/ui/Button';
import { OtpField, type OtpState } from '@/components/ui/OtpField';
import styles from '../../auth.module.css';
import { CodeLinks, ExpiredPanel, useCodeStep } from '../../code';

/**
 * ADM-23 verify as drawn: "Enter your code", the line about the authenticator app, six cells,
 * "Verify" (full width, "Verifying"), then the lost-access disclosure and "Use a different
 * account". Presentational, so every designed state can be rendered in a test.
 */
export function VerifyPanel({
  notice,
  code,
  otpState,
  otpMessage,
  busy,
  disabled,
  lostOpen,
  onCode,
  onComplete,
  onSubmit,
  onToggleLost,
  onDifferentAccount,
  otpRef,
}: {
  notice: ReactNode;
  code: string;
  otpState: OtpState;
  otpMessage: string;
  busy: boolean;
  disabled: boolean;
  lostOpen: boolean;
  onCode: (v: string) => void;
  onComplete: (v: string) => void;
  onSubmit: (e: FormEvent) => void;
  onToggleLost: () => void;
  onDifferentAccount: () => void;
  otpRef?: Ref<HTMLInputElement>;
}) {
  return (
    <>
      {notice}
      <div className={styles.titled}>
        <h1 className={`t-title-1 ${styles.title}`}>Enter your code</h1>
        <p className={styles.body}>
          Open your authenticator app and enter the 6-digit code for Tatva.
        </p>
      </div>
      <form className={styles.stack} onSubmit={onSubmit} noValidate>
        <OtpField
          ref={otpRef}
          value={code}
          onChange={onCode}
          onComplete={onComplete}
          state={otpState}
          message={otpMessage}
          autoFocus
        />
        <Button type="submit" full loading={busy} loadingLabel="Verifying" disabled={disabled}>
          Verify
        </Button>
      </form>
      <CodeLinks
        lost
        lostOpen={lostOpen}
        onToggleLost={onToggleLost}
        onDifferentAccount={onDifferentAccount}
      />
    </>
  );
}

/** ADM-23 verify (/login/2fa): the 6-digit code at every sign-in (08 §4.2.2). No toast. */
export default function TwoFactorView() {
  const step = useCodeStep({ endpoint: '/auth/2fa' });
  const [lostOpen, setLostOpen] = useState(false);
  if (step.expired) return <ExpiredPanel title="Enter your code" onBack={step.restart} />;
  return (
    <VerifyPanel
      notice={step.notice}
      code={step.code}
      otpState={step.otpState}
      otpMessage={step.otpMessage}
      busy={step.busy}
      disabled={step.disabled}
      lostOpen={lostOpen}
      onCode={step.setCode}
      onComplete={(v) => step.submit(v)}
      onSubmit={(e) => {
        e.preventDefault();
        step.submit();
      }}
      onToggleLost={() => setLostOpen((o) => !o)}
      onDifferentAccount={step.restart}
      otpRef={step.otpRef}
    />
  );
}
