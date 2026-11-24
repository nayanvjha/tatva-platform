import type { ReactNode } from 'react';
import { siteFeatures } from '@/lib/site-features';
import { SiteFooter } from './SiteFooter';
import { SiteHeader } from './SiteHeader';
import styles from './public-shell.module.css';

/**
 * The public host frame (prompt 52.1 SHELL; G-03 front door): the top navigation with only live
 * destinations, the main column and the footer. Which links are live is read per request from the
 * one flags route and this server's switches (`siteFeatures`), so a feature switched off while a
 * page is open drops out of the navigation on the next request.
 */
export async function PublicShell({ children }: { children: ReactNode }) {
  const features = await siteFeatures();
  return (
    <>
      <a className="skip-link" href="#content">
        Skip to content
      </a>
      <SiteHeader features={features} />
      <main id="content" className={`${styles.column} ${styles.main}`} tabIndex={-1}>
        {children}
      </main>
      <SiteFooter features={features} />
    </>
  );
}

export { styles as publicStyles };
