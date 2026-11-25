'use client';

import { ServerErrorState } from '@/components/states/ErrorStates';
import styles from '../not-found.module.css';

/** G-03 task 10: a console failure (admin host) with Try again; reported, scrubbed. */
export default function ConsoleError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main id="content" className={styles.main}>
      <ServerErrorState error={error} reset={reset} />
    </main>
  );
}
