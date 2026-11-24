'use client';

import { Icon, type IconName } from '@tatva/icons/web';
import { usePathname } from 'next/navigation';
import { SiteNavLink } from '@/components/public/SiteNavLink';
import type { NavItem } from '@/lib/site-nav';
import styles from './member-shell.module.css';

type Item = NavItem & { icon: IconName };

const isCurrent = (path: string, href: string) => path === href || path.startsWith(`${href}/`);

/**
 * G-03 task 7 (06_APPLICATION section 3.1): the member rail. From 1024 px a labelled rail (places,
 * then live module launchers); from 768 to 1023 px the same rail as icons, the label kept as the
 * accessible name and shown on hover and focus; below 768 px a bottom bar of Home, Projects, Start,
 * Library and Account, with Notifications behind the header bell.
 */
export function MemberRail({ places, modules }: { places: Item[]; modules: Item[] }) {
  const path = usePathname() ?? '';
  const link = (i: Item) => (
    <li key={i.key}>
      <SiteNavLink
        item={i.key}
        placement="member_rail"
        href={i.href}
        className={styles.railLink}
        current={isCurrent(path, i.href)}
      >
        <Icon name={i.icon} size={20} />
        <span className={styles.railLabel}>{i.label}</span>
      </SiteNavLink>
    </li>
  );
  return (
    <nav aria-label="Your Tatva" className={styles.rail} data-testid="member-rail">
      <ul className={styles.railList}>{places.map(link)}</ul>
      {modules.length > 0 ? (
        <ul className={styles.railList} aria-label="Tools">
          {modules.map(link)}
        </ul>
      ) : null}
    </nav>
  );
}

export function MemberBar({ items }: { items: Item[] }) {
  const path = usePathname() ?? '';
  return (
    <nav aria-label="Your Tatva" className={styles.bar} data-testid="member-bar">
      <ul className={styles.barList}>
        {items.map((i) => (
          <li key={i.key}>
            <SiteNavLink
              item={i.key}
              placement="member_bar"
              href={i.href}
              className={styles.barLink}
              current={isCurrent(path, i.href)}
            >
              <Icon name={i.icon} size={20} />
              <span>{i.label}</span>
            </SiteNavLink>
          </li>
        ))}
      </ul>
    </nav>
  );
}
