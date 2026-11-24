import { Icon } from '@tatva/icons/web';
import { buttonClass } from '@tatva/ui-web';
import Link from 'next/link';
import type { SiteFeatures } from '@/lib/site-features';
import { navItems, signInItem, START_DESIGNING } from '@/lib/site-nav';
import { AiNavLink } from '../ai-helpers/AiNavLink';
import { Wordmark } from '../Wordmark';
import { SiteNavSheet } from './SiteNavSheet';
import { SiteNavLink } from './SiteNavLink';
import styles from './site-nav.module.css';

/**
 * G-03 task 4: the public top navigation. Wordmark, then only live destinations (a switched-off
 * feature is absent, never greyed), Sign in where the web has member sign-in, and one primary
 * "Start designing". Below 768 px: wordmark, search (when product search is on) and a menu sheet.
 */
export function SiteHeader({ features }: { features: SiteFeatures }) {
  const items = navItems(features);
  const signIn = signInItem(features);
  return (
    <header className={styles.header}>
      <div className={styles.inner}>
        <Link href="/" className={styles.home} aria-label="Tatva home" prefetch={false}>
          <Wordmark width={104} />
        </Link>
        <nav aria-label="Main" className={styles.wide} data-testid="site-nav">
          <ul className={styles.links}>
            {items.map((i) => (
              <li key={i.key}>
                <SiteNavLink
                  item={i.key}
                  placement="header"
                  href={i.href}
                  className={styles.link}
                >
                  {i.label}
                </SiteNavLink>
              </li>
            ))}
          </ul>
        </nav>
        <div className={styles.actions}>
          {/* Web AI helpers: signed-in members only (read from the CSRF cookie in the browser). */}
          {features.signIn ? (
            <span className={styles.wide}>
              <AiNavLink />
            </span>
          ) : null}
          {signIn ? (
            <span className={styles.wide}>
              <SiteNavLink
                item="sign_in"
                placement="header"
                href={signIn.href}
                className={styles.link}
              >
                {signIn.label}
              </SiteNavLink>
            </span>
          ) : null}
          <span className={styles.wide}>
            <SiteNavLink
              item="start_designing"
              placement="header"
              href={START_DESIGNING.href}
              className={buttonClass('primary', 'md')}
            >
              {START_DESIGNING.label}
            </SiteNavLink>
          </span>
          {features.productSearch ? (
            <Link
              href="/products/search"
              className={styles.narrowIcon}
              aria-label="Search products"
              prefetch={false}
            >
              <Icon name="search" size={20} />
            </Link>
          ) : null}
          <span className={styles.narrow}>
            <SiteNavSheet items={items} signIn={signIn} start={START_DESIGNING} />
          </span>
        </div>
      </div>
    </header>
  );
}
