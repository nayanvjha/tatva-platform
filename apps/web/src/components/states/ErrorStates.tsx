'use client';

import * as Sentry from '@sentry/nextjs';
import { Icon } from '@tatva/icons/web';
import { buttonClass } from '@tatva/ui-web';
import { useEffect } from 'react';
import styles from './error-states.module.css';

/** Spec 002 section 7.3: the words every web error state uses. */
export const ERROR_COPY = {
  server: 'Something went wrong on our side.',
  serverBody: 'Nothing you did caused this. Try again in a moment.',
  tryAgain: 'Try again',
  goBack: 'Go back',
  goHome: 'Go home',
  private: 'This link is private or has expired.',
  privateBody: 'Ask the person who sent it for a new link.',
} as const;

/**
 * G-03 task 10: the server-problem state for an `error.tsx` boundary. It reports the error to
 * Sentry (inert without a DSN; scrubbed) and offers Try again (the boundary's `reset`) and Go back.
 * Icon plus words, never colour alone.
 */
export function ServerErrorState({
  error,
  reset,
  homeHref = '/',
}: {
  error: Error & { digest?: string };
  reset: () => void;
  homeHref?: string;
}) {
  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);
  return (
    <section className={styles.state} role="alert" data-testid="error-state">
      <span className={styles.icon} aria-hidden="true">
        <Icon name="status-attention" size={24} />
      </span>
      <h1 className="t-title-2">{ERROR_COPY.server}</h1>
      <p className={styles.body}>{ERROR_COPY.serverBody}</p>
      <div className={styles.actions}>
        <button type="button" className={buttonClass('primary', 'md')} onClick={() => reset()}>
          {ERROR_COPY.tryAgain}
        </button>
        <a className={buttonClass('secondary', 'md')} href={homeHref}>
          {ERROR_COPY.goHome}
        </a>
      </div>
      {error.digest ? <p className={styles.code}>Code: {error.digest}</p> : null}
    </section>
  );
}
