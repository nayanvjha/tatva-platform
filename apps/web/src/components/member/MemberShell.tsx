import { Icon } from '@tatva/icons/web';
import Link from 'next/link';
import type { ReactNode } from 'react';
import type { SiteFeatures } from '@/lib/site-features';
import { MEMBER_ITEMS, memberModules, START_DESIGNING } from '@/lib/site-nav';
import { Wordmark } from '../Wordmark';
import { MemberBar, MemberRail } from './MemberNav';
import styles from './member-shell.module.css';

const byKey = (k: string) => MEMBER_ITEMS.find((i) => i.key === k)!;

/** G-03 task 7: the signed-in web frame (the kit AppShell pattern): header, rail, content, bar. */
export function MemberShell({
  features,
  children,
}: {
  features: SiteFeatures;
  children: ReactNode;
}) {
  const bar = [
    byKey('home'),
    byKey('projects'),
    { ...START_DESIGNING, label: 'Start', icon: 'add' as const },
    byKey('library'),
    byKey('account'),
  ];
  return (
    <div className={styles.shell} data-testid="member-shell">
      <a className="skip-link" href="#content">
        Skip to content
      </a>
      <header className={styles.header}>
        <Link href="/home" className={styles.home} aria-label="Tatva home">
          <Wordmark width={96} />
        </Link>
        <div className={styles.headerActions}>
          <Link href="/notifications" className={styles.headerIcon} aria-label="Notifications">
            <Icon name="notifications" size={20} />
          </Link>
          <Link href="/account" className={styles.headerIcon} aria-label="Account">
            <Icon name="account" size={20} />
          </Link>
        </div>
      </header>
      <div className={styles.body}>
        <MemberRail places={[...MEMBER_ITEMS]} modules={memberModules(features)} />
        <main id="content" className={styles.main} tabIndex={-1}>
          {children}
        </main>
      </div>
      <MemberBar items={bar} />
    </div>
  );
}
