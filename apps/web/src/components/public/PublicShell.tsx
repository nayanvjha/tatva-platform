import Link from 'next/link';
import type { ReactNode } from 'react';
import { Wordmark } from '../Wordmark';
import styles from './public-shell.module.css';

export function PublicShell({ children }: { children: ReactNode }) {
  return (
    <>
      <a className="skip-link" href="#content">
        Skip to content
      </a>
      <header className={styles.header}>
        <div className={`${styles.column} ${styles.headerInner}`}>
          <Link href="/" className={styles.homeLink} aria-label="Tatva home">
            <Wordmark width={104} />
          </Link>
        </div>
      </header>
      <main id="content" className={`${styles.column} ${styles.main}`} tabIndex={-1}>
        {children}
      </main>
      <footer className={`${styles.column} ${styles.footer}`}>Tatva Environment · Gurugram</footer>
    </>
  );
}

export { styles as publicStyles };
