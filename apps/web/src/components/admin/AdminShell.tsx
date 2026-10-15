'use client';

import type { AdminMe } from '@tatva/contracts';
import { LogOut, Menu, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { Wordmark } from '../Wordmark';
import styles from './admin-shell.module.css';
import { navFor } from './nav';
import { OfflineBanner } from './OfflineBanner';
import { ToastProvider } from '../ui/Toast';

const ROLE_LABEL = { ops: 'Operations', support: 'Support', super_admin: 'Super admin' } as const;

/**
 * Admin console frame. At 1024 px and above the SideNav is a fixed rail; below it collapses
 * behind a menu button into a modal drawer (06 §12.6) with focus moved in, Esc to close, and
 * focus returned to the button.
 */
export function AdminShell({ me, children }: { me: AdminMe; children: ReactNode }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const firstLink = useRef<HTMLAnchorElement>(null);
  const returnFocus = useRef(false);

  const close = useCallback(() => {
    returnFocus.current = true;
    setOpen(false);
  }, []);

  useEffect(() => {
    if (!open) {
      // Runs after the page behind the drawer stops being inert, so the button can take focus.
      if (returnFocus.current) menuButton.current?.focus();
      returnFocus.current = false;
      return;
    }
    firstLink.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [open, close]);

  const nav = navFor(me.role);
  const firstHref = nav[0]?.items[0]?.href;
  const [signingOut, setSigningOut] = useState(false);

  async function signOut() {
    setSigningOut(true);
    await fetch('/api/v1/admin/auth/logout', { method: 'POST', credentials: 'same-origin' }).catch(
      () => undefined,
    );
    window.location.replace('/login'); // a full load drops any client state of the signed-out session
  }
  return (
    <div className={styles.shell} data-rail-open={open}>
      <a className="skip-link" href="#content">
        Skip to content
      </a>
      {open && (
        <button type="button" className={styles.scrim} aria-label="Close menu" onClick={close} />
      )}
      <aside
        id="admin-rail"
        className={styles.rail}
        aria-label="Admin"
        {...(open ? { role: 'dialog', 'aria-modal': true } : {})}
      >
        <div className={styles.brand}>
          <Wordmark width={112} />
          <span className="t-eyebrow t-tertiary">Operations</span>
        </div>
        <nav className={styles.nav} aria-label="Admin">
          {nav.map((group) => (
            <div key={group.label} className={styles.group}>
              <h2 className={`${styles.groupLabel} t-eyebrow`}>{group.label}</h2>
              <ul className={styles.list}>
                {group.items.map((item) => {
                  const Icon = item.icon;
                  return (
                    <li key={item.href}>
                      <Link
                        ref={item.href === firstHref ? firstLink : undefined}
                        href={item.href}
                        className={styles.item}
                        onClick={() => setOpen(false)}
                        aria-current={pathname === item.href ? 'page' : undefined}
                      >
                        <Icon size={20} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
                        {item.label}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </div>
          ))}
        </nav>
        <div className={styles.railFooter}>
          <span className="t-small">{me.name}</span>
          <span className="t-caption t-tertiary">{ROLE_LABEL[me.role]}</span>
          <button
            type="button"
            className={styles.signOut}
            onClick={() => void signOut()}
            disabled={signingOut}
            aria-busy={signingOut || undefined}
          >
            <LogOut size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
            Sign out
          </button>
        </div>
      </aside>
      {/* While the drawer is open the page behind it is inert: focus cannot leave the drawer. */}
      <div className={styles.main} inert={open}>
        <div className={styles.topStack}>
          <header className={styles.topbar}>
            <button
              ref={menuButton}
              type="button"
              className={styles.menuButton}
              aria-label={open ? 'Close menu' : 'Open menu'}
              aria-expanded={open}
              aria-controls="admin-rail"
              onClick={() => (open ? close() : setOpen(true))}
            >
              {open ? (
                <X size={24} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
              ) : (
                <Menu size={24} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
              )}
            </button>
            <span className="t-small t-secondary">Tatva operations console</span>
          </header>
          <OfflineBanner />
        </div>
        <main id="content" className={styles.content} tabIndex={-1}>
          <ToastProvider>{children}</ToastProvider>
        </main>
      </div>
    </div>
  );
}
