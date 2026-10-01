import type { ReactNode } from 'react';
import { Wordmark } from '@/components/Wordmark';
import styles from './auth.module.css';

/** Staff sign-in frame (ADM-01 composition: wordmark, bronze rule, Spectral title, one column). */
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main id="content" className={styles.page}>
      <div className={styles.column}>
        <Wordmark width={128} />
        {children}
      </div>
    </main>
  );
}
