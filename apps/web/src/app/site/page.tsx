import { Icon } from '@tatva/icons/web';
import type { Metadata } from 'next';
import { EditorialHome } from '@/components/site/EditorialHome';
import { HOME_COPY } from '@/content/site/home';
import { siteMetadata } from '@/lib/site-meta';
import { publicStyles as shell } from '@/components/public/PublicShell';
import { SiteNavLink } from '@/components/public/SiteNavLink';
import { siteFeatures } from '@/lib/site-features';
import { homeChoices } from '@/lib/site-nav';
import styles from './home.module.css';

export const dynamic = 'force-dynamic';

export function generateMetadata(): Metadata {
  return siteMetadata('/', HOME_COPY.metaTitle, HOME_COPY.metaDescription);
}

/**
 * G-03 task 6: the interim homepage. One question and the live choices of spec 002 section 3.1,
 * each a link to a working page; a switched-off choice is absent and the rest reflow. The editorial
 * homepage (G-04) replaces this; no sections of it are built here.
 */
export default async function SiteHome() {
  const features = await siteFeatures();
  // G-04: with `site_editorial` on, the editorial homepage; off, this interim home stays.
  if (features.editorial) return <EditorialHome features={features} />;
  const choices = homeChoices(features);
  return (
    <>
      <section className={shell.hero} aria-labelledby="site-title">
        <span className={shell.rule} aria-hidden="true" />
        <h1 id="site-title" className="t-display">
          What would you like to design today?
        </h1>
        <p className={`${shell.lede} t-body-lg`}>
          Plan a home, find ideas and products, and work with home professionals in Gurugram whose
          documents Tatva has checked.
        </p>
      </section>
      <ul
        id="start"
        className={styles.choices}
        data-testid="home-choices"
        aria-label="Start designing"
      >
        {choices.map((c) => (
          <li key={c.key}>
            <SiteNavLink item={c.key} placement="home" href={c.href} className={styles.choice}>
              <span className={styles.icon} aria-hidden="true">
                <Icon name={c.icon} size={24} />
              </span>
              <span className={styles.text}>
                <span className="t-title-3">{c.label}</span>
                <span className={styles.body}>{c.body}</span>
              </span>
            </SiteNavLink>
          </li>
        ))}
      </ul>
    </>
  );
}
