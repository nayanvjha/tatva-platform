import { Icon } from '@tatva/icons/web';
import type { Metadata } from 'next';
import { SiteNavLink } from '@/components/public/SiteNavLink';
import { siteFeatures } from '@/lib/site-features';
import { homeChoices } from '@/lib/site-nav';
import styles from '../../home.module.css';

export const metadata: Metadata = { title: { absolute: 'Home | Tatva' } };

/** G-03: member home: the same question as the app and the live choices. */
export default async function MemberHome() {
  const choices = homeChoices(await siteFeatures());
  return (
    <>
      <h1 className="t-title-1">What would you like to design today?</h1>
      <ul className={styles.choices} data-testid="member-home-choices">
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
