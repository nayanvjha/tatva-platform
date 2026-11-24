import type { SiteFeatures } from '@/lib/site-features';
import { footerItems } from '@/lib/site-nav';
import { SiteNavLink } from './SiteNavLink';
import styles from './site-nav.module.css';

/**
 * G-03 task 5: the footer. Product links (live only, Help included), legal pages on the website
 * (`WEBSITE_URL`, D-P8-121), the city, and store links only when both store addresses exist.
 */
export function SiteFooter({
  features,
  env = process.env,
}: {
  features: SiteFeatures;
  env?: Record<string, string | undefined>;
}) {
  const site = env.WEBSITE_URL?.replace(/\/+$/, '');
  const legal = site ? `${site}/legal` : null;
  const appStore = env.APP_STORE_URL || null;
  const googlePlay = env.PLAY_STORE_URL || null;
  return (
    <footer className={styles.footer} data-testid="site-footer">
      <div className={styles.footerInner}>
        <nav aria-label="Tatva" className={styles.footerGroup}>
          {footerItems(features).map((i) => (
            <SiteNavLink
              key={i.key}
              item={i.key}
              placement="footer"
              href={i.href}
              className={styles.footerLink}
            >
              {i.label}
            </SiteNavLink>
          ))}
        </nav>
        {legal ? (
          <nav aria-label="Legal" className={styles.footerGroup}>
            <SiteNavLink
              item="privacy"
              placement="footer"
              href={`${legal}#privacy`}
              className={styles.footerLink}
            >
              Privacy notice
            </SiteNavLink>
            <SiteNavLink
              item="terms"
              placement="footer"
              href={`${legal}#terms`}
              className={styles.footerLink}
            >
              Terms
            </SiteNavLink>
          </nav>
        ) : null}
        {appStore && googlePlay ? (
          <ul className={styles.badges} aria-label="Get the app">
            <li>
              <SiteNavLink
                item="app_store"
                placement="footer"
                href={appStore}
                className={styles.badge}
              >
                Download on the App Store
              </SiteNavLink>
            </li>
            <li>
              <SiteNavLink
                item="google_play"
                placement="footer"
                href={googlePlay}
                className={styles.badge}
              >
                Get it on Google Play
              </SiteNavLink>
            </li>
          </ul>
        ) : null}
        <span className={styles.city}>Tatva Environment · Gurugram</span>
      </div>
    </footer>
  );
}
