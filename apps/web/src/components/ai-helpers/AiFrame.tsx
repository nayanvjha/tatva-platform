'use client';

import type { AiStatus, AppFeatures, Me } from '@tatva/contracts';
import Link from 'next/link';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { readMember } from '@/components/plan-studio/account/member-client';
import { signInHref } from '@/components/sharing/return-path';
import { NotAvailable } from '@/components/states/NotAvailable';
import { Button } from '@/components/ui/Button';
import { buttonClass } from '@/components/ui/button-class';
import { Dialog } from '@/components/ui/Dialog';
import { Banner } from '@/components/ui/Status';
import { NOT_AVAILABLE_COPY } from '@/lib/web-features';
import { aiError, giveAiConsent, readAiStatus, readFeatures } from './ai-client';
import { featureState, isSuspended, needsConsent, roleOf, type AiRole } from './ai-model';
import { CONSENT, FRAME, HUB } from './copy';
import { AI_HUB_PATH } from './paths';
import styles from './ai.module.css';

export interface AiContext {
  me: Me;
  role: AiRole;
  suspended: boolean;
  features: AppFeatures;
  status: AiStatus | null;
  /** True when `GET /ai/status` could not be read (the page still works; actions may fail). */
  statusFailed: boolean;
  reloadStatus: () => void;
  /** "Not now" was chosen on this visit. */
  declined: boolean;
  /** Runs `action` at once when consent is given, or after the person agrees in the dialog. */
  withConsent: (action: () => void) => void;
  openConsent: () => void;
}

type Load =
  | { kind: 'loading' }
  | { kind: 'unavailable' }
  | { kind: 'signed_out' }
  | { kind: 'failed' }
  /** ARD 04A: a signed-out visitor on a page that allows a guest preview (D-ARD-14). */
  | { kind: 'guest'; features: AppFeatures }
  | { kind: 'ready'; me: Me; features: AppFeatures };

/**
 * The frame of every web AI helper page. It reads the member (`/auth/web/status`, `/me`), the flags
 * (`/app/features`) and the AI status (`/ai/status`), then shows the page only for a signed-in
 * member with the AI area on; otherwise it says plainly why. The AI processing consent comes
 * before anything is sent, as on the phone (AIConsentSheet, prompt 68.4). The API checks every
 * call again, so this is a courtesy, not the guard.
 */
export function AiFrame({
  title,
  here,
  back = true,
  bare = false,
  guest,
  children,
}: {
  title: string;
  /** This page's address, for sign-in to come back to. */
  here: string;
  back?: boolean;
  /**
   * ARD 04A: the page draws its own frame (the AI Redesign workspace); the title, privacy line and
   * status banner are left to it (the context still says `statusFailed`).
   */
  bare?: boolean;
  /**
   * ARD 04A (D-ARD-14): a signed-out visitor sees this instead of the sign-in prompt, with the
   * public flags (`GET /app/features`). Only public routes may be called from it.
   */
  guest?: (features: AppFeatures) => ReactNode;
  children: (ctx: AiContext) => ReactNode;
}) {
  const allowGuest = guest !== undefined;
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [status, setStatus] = useState<AiStatus | null>(null);
  const [statusFailed, setStatusFailed] = useState(false);
  const [statusAttempt, setStatusAttempt] = useState(0);
  const [consentOpen, setConsentOpen] = useState(false);
  const [declined, setDeclined] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The action waiting for consent (a function in state, so it is set with an updater).
  const [pending, setPending] = useState<{ run: () => void } | null>(null);

  useEffect(() => {
    let live = true;
    void (async () => {
      const member = await readMember();
      if (!live) return;
      if (member.kind === 'loading' || member.kind === 'unavailable')
        return setLoad({ kind: 'unavailable' });
      if (member.kind === 'signed_out' && !allowGuest) return setLoad({ kind: 'signed_out' });
      const features = await readFeatures();
      if (!live) return;
      if (member.kind === 'signed_out')
        return setLoad(
          features.ok ? { kind: 'guest', features: features.data } : { kind: 'failed' },
        );
      if (!live) return;
      if (!features.ok) return setLoad({ kind: 'failed' });
      setLoad({ kind: 'ready', me: member.me, features: features.data });
    })();
    return () => {
      live = false;
    };
  }, [attempt, allowGuest]);

  const ready = load.kind === 'ready';
  useEffect(() => {
    if (!ready) return;
    let live = true;
    void readAiStatus().then((r) => {
      if (!live) return;
      setStatus(r.ok ? r.data : null);
      setStatusFailed(!r.ok);
    });
    return () => {
      live = false;
    };
  }, [ready, statusAttempt]);

  const reloadStatus = useCallback(() => setStatusAttempt((a) => a + 1), []);

  const withConsent = useCallback(
    (action: () => void) => {
      if (!needsConsent(status)) return action();
      setPending({ run: action });
      setError(null);
      setConsentOpen(true);
    },
    [status],
  );

  async function agree() {
    const noticeId = status?.consent.notice_id;
    if (!noticeId) return setError(CONSENT.failed);
    setBusy(true);
    setError(null);
    const r = await giveAiConsent(noticeId);
    setBusy(false);
    if (!r.ok) return setError(r.code === 'NETWORK' ? aiError(r) : CONSENT.failed);
    setDeclined(false);
    setConsentOpen(false);
    // The consent is recorded; the status is read again and the waiting action runs now.
    setStatus((s) =>
      s
        ? { ...s, consent: { ...s.consent, required: false, given_at: new Date().toISOString() } }
        : s,
    );
    reloadStatus();
    const next = pending;
    setPending(null);
    next?.run();
  }

  function notNow() {
    setPending(null);
    setConsentOpen(false);
    setError(null);
    setDeclined(true);
  }

  const shell = (body: ReactNode) => (
    <div className={styles.page}>
      {back ? (
        <p>
          <Link href={AI_HUB_PATH}>{FRAME.back}</Link>
        </p>
      ) : null}
      {body}
    </div>
  );

  if (load.kind === 'loading') return shell(<p role="status">{FRAME.loading}</p>);
  if (load.kind === 'unavailable')
    return shell(
      <NotAvailable
        title={NOT_AVAILABLE_COPY.title}
        code={NOT_AVAILABLE_COPY.code}
        action={<Link href="/">{NOT_AVAILABLE_COPY.action}</Link>}
      >
        {NOT_AVAILABLE_COPY.body}
      </NotAvailable>,
    );
  if (load.kind === 'signed_out')
    return shell(
      <section className={styles.header} aria-labelledby="ai-sign-in">
        <h1 id="ai-sign-in" className="t-title-1">
          {FRAME.signInTitle}
        </h1>
        <p className={styles.lede}>{FRAME.signInBody}</p>
        <p>
          <Link className={buttonClass('primary')} href={signInHref(here)}>
            {FRAME.signIn}
          </Link>
        </p>
      </section>,
    );
  if (load.kind === 'failed')
    return shell(
      <div role="alert" className={styles.section}>
        <p>{FRAME.failed}</p>
        <div>
          <Button variant="secondary" onClick={() => setAttempt((a) => a + 1)}>
            {FRAME.retry}
          </Button>
        </div>
      </div>,
    );
  if (load.kind === 'guest')
    return featureState(load.features, 'ai') === 'off'
      ? shell(
          <NotAvailable
            title={NOT_AVAILABLE_COPY.title}
            code={NOT_AVAILABLE_COPY.code}
            action={<Link href="/">{NOT_AVAILABLE_COPY.action}</Link>}
          >
            {NOT_AVAILABLE_COPY.body}
          </NotAvailable>,
        )
      : guest!(load.features);
  if (featureState(load.features, 'ai') === 'off')
    return shell(
      <NotAvailable
        title={NOT_AVAILABLE_COPY.title}
        code={NOT_AVAILABLE_COPY.code}
        action={<Link href="/">{NOT_AVAILABLE_COPY.action}</Link>}
      >
        {NOT_AVAILABLE_COPY.body}
      </NotAvailable>,
    );

  const ctx: AiContext = {
    me: load.me,
    role: roleOf(load.me),
    suspended: isSuspended(load.me),
    features: load.features,
    status,
    statusFailed,
    reloadStatus,
    declined,
    withConsent,
    openConsent: () => withConsent(() => undefined),
  };

  const consentDialog = (
    <Dialog
      open={consentOpen}
      title={CONSENT.title}
      confirmLabel={CONSENT.agree}
      confirmLoadingLabel={CONSENT.agreeing}
      submitting={busy}
      error={error}
      onConfirm={() => void agree()}
      onClose={notNow}
      footnote={CONSENT.cancelIsNotNow}
    >
      <ConsentBody />
    </Dialog>
  );

  if (bare)
    return (
      <>
        {children(ctx)}
        {consentDialog}
      </>
    );

  return shell(
    <>
      <header className={styles.header}>
        <h1 className="t-title-1">{title}</h1>
        <p className={styles.privacy}>{HUB.privacy}</p>
      </header>
      {statusFailed ? (
        <Banner
          tone="neutral"
          title={HUB.statusFailed}
          action={
            <div>
              <Button variant="tertiary" size="sm" onClick={reloadStatus}>
                {HUB.retry}
              </Button>
            </div>
          }
        />
      ) : null}
      {children(ctx)}
      {consentDialog}
    </>,
  );
}

/** The AIConsentSheet's homeowner sections (68.4), word for word. */
export function ConsentBody() {
  return (
    <div className={styles.consent}>
      <h3 className="t-title-3">{CONSENT.sentTitle}</h3>
      <p>{CONSENT.sentHomeowner}</p>
      <p>{CONSENT.sentNever}</p>
      <h3 className="t-title-3">{CONSENT.whoTitle}</h3>
      <p>{CONSENT.whoProvider}</p>
      <p>{CONSENT.whoWhere}</p>
      <h3 className="t-title-3">{CONSENT.keptTitle}</h3>
      <p>{CONSENT.keptRetention}</p>
      <h3 className="t-title-3">{CONSENT.choicesTitle}</h3>
      <p>{CONSENT.choicesBody}</p>
    </div>
  );
}
