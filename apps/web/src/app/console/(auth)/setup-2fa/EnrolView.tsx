'use client';

import { AdminEnrolment } from '@tatva/contracts';
import { Check, CircleAlert, Copy } from 'lucide-react';
import QRCode from 'qrcode';
import { useCallback, useEffect, useState, type FormEvent, type ReactNode, type Ref } from 'react';
import { Button } from '@/components/ui/Button';
import { OtpField, type OtpState } from '@/components/ui/OtpField';
import { Banner } from '@/components/ui/Status';
import { TOAST_MS } from '@/components/ui/Toast';
import { adminPost, challengeStore, codeProblem } from '@/lib/admin-client';
import styles from '../auth.module.css';
import { CodeLinks, ExpiredPanel, useCodeStep } from '../code';

export type QrState =
  { kind: 'loading' } | { kind: 'failed' } | { kind: 'ready'; src: string; key: string };

/** The setup key in groups of four ("JBSW Y3DP ..."), as the sheet writes it. */
export const groupKey = (secret: string) => secret.replace(/(.{4})(?=.)/g, '$1 ');

/** Step 1: the QR as a labelled square with the key as its text alternative, or its states. */
export function QrBlock({
  qr,
  copied,
  onCopy,
  onRetry,
}: {
  qr: QrState;
  copied: boolean;
  onCopy: () => void;
  onRetry: () => void;
}) {
  if (qr.kind === 'loading') {
    return (
      <div className={styles.stack} aria-busy="true">
        <span className="visually-hidden">Loading the QR code</span>
        <span className={styles.qrSkeleton} aria-hidden="true" />
        <span className={styles.keySkeleton} aria-hidden="true" />
      </div>
    );
  }
  if (qr.kind === 'failed') {
    // The manual key stays hidden until the QR loads.
    return (
      <Banner
        tone="danger"
        icon={CircleAlert}
        urgent
        title="We couldn't load the QR code. Try again."
        action={
          <button type="button" className={styles.link} onClick={onRetry}>
            Try again
          </button>
        }
      />
    );
  }
  return (
    <div className={styles.stack}>
      <div className={styles.qr}>
        {/* eslint-disable-next-line @next/next/no-img-element -- a generated data URL */}
        <img
          src={qr.src}
          alt="QR code for two-step verification. The same key is written below."
          width={176}
          height={176}
        />
      </div>
      <div className={styles.titled}>
        <p className={styles.small}>Can&apos;t scan? Enter this key:</p>
        <div className={styles.key}>
          <span className={styles.keyText}>{groupKey(qr.key)}</span>
          <button
            type="button"
            className={styles.copy}
            aria-label={copied ? 'Copied' : 'Copy key'}
            onClick={onCopy}
          >
            {copied ? (
              <Check size={20} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
            ) : (
              <Copy size={20} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
            )}
          </button>
          <span className={styles.copied} role="status">
            {copied ? 'Copied' : ''}
          </span>
        </div>
      </div>
    </div>
  );
}

/**
 * ADM-23 enrol as drawn: "Set up two-step verification", two numbered steps (scan, then enter
 * the code), "Turn on" (full width, "Turning on") and "Use a different account". No authenticator
 * product is named and there are no recovery codes.
 */
export function EnrolPanel({
  notice,
  qr,
  copied,
  code,
  otpState,
  otpMessage,
  busy,
  disabled,
  onCopy,
  onRetry,
  onCode,
  onComplete,
  onSubmit,
  onDifferentAccount,
  otpRef,
}: {
  notice: ReactNode;
  qr: QrState;
  copied: boolean;
  code: string;
  otpState: OtpState;
  otpMessage: string;
  busy: boolean;
  disabled: boolean;
  onCopy: () => void;
  onRetry: () => void;
  onCode: (v: string) => void;
  onComplete: (v: string) => void;
  onSubmit: (e: FormEvent) => void;
  onDifferentAccount: () => void;
  otpRef?: Ref<HTMLInputElement>;
}) {
  return (
    <>
      {notice}
      <h1 className={`t-title-1 ${styles.title}`}>Set up two-step verification</h1>
      <div className={styles.stack}>
        <p className={styles.body}>1. Scan this QR code with an authenticator app.</p>
        <QrBlock qr={qr} copied={copied} onCopy={onCopy} onRetry={onRetry} />
      </div>
      <hr className={styles.divider} />
      <form className={styles.stack} onSubmit={onSubmit} noValidate>
        <p className={styles.body}>2. Enter the 6-digit code it shows.</p>
        <OtpField
          ref={otpRef}
          value={code}
          onChange={onCode}
          onComplete={onComplete}
          state={qr.kind === 'failed' ? 'locked' : otpState}
          message={qr.kind === 'failed' ? '' : otpMessage}
        />
        <Button
          type="submit"
          full
          loading={busy}
          loadingLabel="Turning on"
          disabled={disabled || qr.kind !== 'ready'}
        >
          Turn on
        </Button>
      </form>
      <CodeLinks
        lost={false}
        lostOpen={false}
        onToggleLost={() => undefined}
        onDifferentAccount={onDifferentAccount}
      />
    </>
  );
}

/** ADM-23 enrol (/setup-2fa): first sign-in, or the first after a reset (08 §4.2.3, §4.2.4). */
export default function EnrolView() {
  const step = useCodeStep({
    endpoint: '/auth/2fa/enrol/confirm',
    successToast: 'Two-step verification is on.',
  });
  const [qr, setQr] = useState<QrState>({ kind: 'loading' });
  const [copied, setCopied] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [startExpired, setStartExpired] = useState(false);

  const load = useCallback(() => {
    setQr({ kind: 'loading' });
    setAttempt((n) => n + 1);
  }, []);

  useEffect(() => {
    const challenge = challengeStore.get();
    if (!challenge) return;
    let active = true;
    adminPost('/auth/2fa/enrol', { challenge_id: challenge }, AdminEnrolment).then(
      async (e) => {
        const src = await QRCode.toDataURL(e.otpauth_uri, {
          margin: 1, // token-lint-ignore: QR quiet zone in modules
          width: 400, // token-lint-ignore: QR image pixels
          errorCorrectionLevel: 'M',
        });
        if (active) setQr({ kind: 'ready', src, key: e.secret_base32 });
      },
      (err: unknown) => {
        if (!active) return;
        if (codeProblem(err).kind === 'expired') setStartExpired(true);
        else setQr({ kind: 'failed' });
      },
    );
    return () => {
      active = false;
    };
  }, [attempt]);

  useEffect(() => {
    if (!copied) return;
    const t = setTimeout(() => setCopied(false), TOAST_MS);
    return () => clearTimeout(t);
  }, [copied]);

  if (step.expired || startExpired)
    return <ExpiredPanel title="Set up two-step verification" onBack={step.restart} />;
  return (
    <EnrolPanel
      notice={step.notice}
      qr={qr}
      copied={copied}
      code={step.code}
      otpState={step.otpState}
      otpMessage={step.otpMessage}
      busy={step.busy}
      disabled={step.disabled}
      onCopy={() => {
        if (qr.kind !== 'ready') return;
        void navigator.clipboard?.writeText(qr.key).then(
          () => setCopied(true),
          () => setCopied(false),
        );
      }}
      onRetry={load}
      onCode={step.setCode}
      onComplete={(v) => step.submit(v)}
      onSubmit={(e) => {
        e.preventDefault();
        step.submit();
      }}
      onDifferentAccount={step.restart}
      otpRef={step.otpRef}
    />
  );
}
