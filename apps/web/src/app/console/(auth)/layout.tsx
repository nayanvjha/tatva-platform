import type { ReactNode } from 'react';
import { Wordmark } from '@/components/Wordmark';
import styles from './auth.module.css';

/**
 * The door to the console (ADM-01, ADM-23): one quiet panel on the empty ivory page, so the two
 * steps feel like one door. Brand block: wordmark 112 and the eyebrow "Operations".
 */
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <main id="content" className={styles.page}>
      <div className={styles.panel}>
        <div className={styles.brand}>
          <Wordmark width={112} />
          <span className="t-eyebrow t-tertiary">Operations</span>
        </div>
        {children}
      </div>
    </main>
  );
}
