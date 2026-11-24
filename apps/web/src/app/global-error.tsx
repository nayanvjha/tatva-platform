'use client';

import '@tatva/tokens/css';
import './globals.css';
import { ServerErrorState } from '@/components/states/ErrorStates';
import styles from './not-found.module.css';

/**
 * G-03 task 10: the last boundary, when the root layout itself fails. It replaces the whole
 * document, so it draws its own html and body; reported to Sentry (scrubbed, inert without a DSN).
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en-IN" data-theme="light">
      <body>
        <main id="content" className={styles.main}>
          <ServerErrorState error={error} reset={reset} />
        </main>
      </body>
    </html>
  );
}
