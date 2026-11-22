import Link from 'next/link';
import type { ReactNode } from 'react';
import { AiNavLink } from '../ai-helpers/AiNavLink';
import { aiPagesEnabled } from '../ai-helpers/enabled';
import { Wordmark } from '../Wordmark';
import styles from './public-shell.module.css';

/**
 * The public host frame (prompt 52.1, tatva-public-web SHELL): the wordmark, the main column and
 * the footer line. Footer links appear only when the website address is set, since the website
 * owns its legal pages (D-P8-121); "Help" waits for A-14. With web sign-in on, signed-in members
 * also get the "Design with AI" link (web AI helpers).
 */
export function PublicShell({ children }: { children: ReactNode }) {
  const site = process.env.WEBSITE_URL?.replace(/\/+$/, '');
  const legal = site ? `${site}/legal` : null;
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
          {aiPagesEnabled(process.env) ? <AiNavLink /> : null}
        </div>
      </header>
      <main id="content" className={`${styles.column} ${styles.main}`} tabIndex={-1}>
        {children}
      </main>
      <footer className={`${styles.column} ${styles.footer}`}>
        <span>Tatva Environment · Gurugram</span>
        {legal ? (
          <nav aria-label="Legal" className={styles.footerLinks}>
            <a href={`${legal}#privacy`}>Privacy notice</a>
            <a href={`${legal}#terms`}>Terms</a>
          </nav>
        ) : null}
      </footer>
    </>
  );
}

export { styles as publicStyles };
