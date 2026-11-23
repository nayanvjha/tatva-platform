'use client';

/*
 * Guest preview frame (D-ARD-14): `AiFrame`'s data loading (member, flags, AI status, consent
 * dialog) drawn bare, so the workspace draws its own frame, and a signed-out visitor gets the
 * guest view with the public flags instead of a sign-in wall. Homeowners only: a professional or a
 * suspended account is told why; a switched-off workspace is "not available".
 */

import type { AppFeatures } from '@tatva/contracts';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { AiFrame, type AiContext } from '@/components/ai-helpers/AiFrame';
import { featureState } from '@/components/ai-helpers/ai-model';
import { FRAME } from '@/components/ai-helpers/copy';
import { StatePanel } from '@/components/ai-helpers/parts';
import { NotAvailable } from '@/components/states/NotAvailable';
import { ToastProvider } from '@/components/ui/Toast';
import { NOT_AVAILABLE_COPY } from '@/lib/web-features';
import styles from './workspace.module.css';

export type WorkspaceCtx =
  { guest: true; features: AppFeatures } | { guest: false; features: AppFeatures; ai: AiContext };

function Unavailable() {
  return (
    <NotAvailable
      title={NOT_AVAILABLE_COPY.title}
      code={NOT_AVAILABLE_COPY.code}
      action={<Link href="/">{NOT_AVAILABLE_COPY.action}</Link>}
    >
      {NOT_AVAILABLE_COPY.body}
    </NotAvailable>
  );
}

export function WorkspaceFrame({
  title,
  here,
  allowGuest,
  children,
}: {
  title: string;
  here: string;
  allowGuest: boolean;
  children: (ctx: WorkspaceCtx) => ReactNode;
}) {
  return (
    <ToastProvider>
      {/* The scoped theme also reaches the dialogs (consent, share, download) drawn beside the app. */}
      <div data-tatva-theme="workspace">
        <AiFrame
          title={title}
          here={here}
          bare
          guest={
            allowGuest
              ? (features) =>
                  featureState(features, 'ai_workspace') === 'off' ? (
                    <Unavailable />
                  ) : (
                    children({ guest: true, features })
                  )
              : undefined
          }
        >
          {(ai) => {
            if (featureState(ai.features, 'ai_workspace') === 'off') return <Unavailable />;
            if (ai.suspended)
              return (
                <div className={styles.home} data-tatva-theme="workspace">
                  <StatePanel state="account_restricted" />
                </div>
              );
            if (ai.role === 'professional')
              return (
                <section
                  className={styles.home}
                  data-tatva-theme="workspace"
                  aria-labelledby="ws-pro"
                >
                  <h1 id="ws-pro" className="t-title-2">
                    {FRAME.professionalTitle}
                  </h1>
                  <p className={styles.lede}>{FRAME.professionalBody}</p>
                </section>
              );
            return children({ guest: false, features: ai.features, ai });
          }}
        </AiFrame>
      </div>
    </ToastProvider>
  );
}
