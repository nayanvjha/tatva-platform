'use client';

import { buttonClass, IconButton, Sheet } from '@tatva/ui-web';
import { useState } from 'react';
import type { NavItem } from '@/lib/site-nav';
import { SiteNavLink } from './SiteNavLink';
import styles from './site-nav.module.css';

/** Below 768 px: the menu button and its side sheet with the same live links as the header. */
export function SiteNavSheet({
  items,
  signIn,
  start,
}: {
  items: NavItem[];
  signIn: NavItem | null;
  start: NavItem;
}) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <IconButton
        label="Menu"
        icon="menu"
        onClick={() => setOpen(true)}
        aria-expanded={open}
        aria-haspopup="dialog"
        data-testid="site-menu-button"
      />
      <Sheet open={open} title="Menu" onClose={close}>
        <nav aria-label="Main" className={styles.menuList} data-testid="site-menu">
          {items.map((i) => (
            <SiteNavLink
              key={i.key}
              item={i.key}
              placement="menu"
              href={i.href}
              className={styles.menuLink}
              onNavigate={close}
            >
              {i.label}
            </SiteNavLink>
          ))}
          {signIn ? (
            <SiteNavLink
              item="sign_in"
              placement="menu"
              href={signIn.href}
              className={styles.menuLink}
              onNavigate={close}
            >
              {signIn.label}
            </SiteNavLink>
          ) : null}
          <SiteNavLink
            item="start_designing"
            placement="menu"
            href={start.href}
            className={`${buttonClass('primary', 'md', true)} ${styles.menuStart}`}
            onNavigate={close}
          >
            {start.label}
          </SiteNavLink>
        </nav>
      </Sheet>
    </>
  );
}
