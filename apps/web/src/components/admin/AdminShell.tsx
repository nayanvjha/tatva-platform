'use client';

import { AdminDashboard, type AdminMe } from '@tatva/contracts';
import { LogOut, Menu, Wrench, X } from 'lucide-react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { adminRead } from '@/lib/admin-client';
import { dashboardCounts } from '@/lib/operations';
import { safeNext, signInHref } from '@/lib/admin-paths';
import { Wordmark } from '../Wordmark';
import { Button } from '../ui/Button';
import { Banner } from '../ui/Status';
import { ToastProvider } from '../ui/Toast';
import styles from './admin-shell.module.css';
import { ADMIN_NAV, navFor, type AdminNavItem } from './nav';
import { IdleWarning } from './IdleWarning';
import { OfflineBanner } from './OfflineBanner';

const ROLE_LABEL = { ops: 'Operations', support: 'Support', super_admin: 'Super admin' } as const;

/** Waiting items per queue, keyed by the rail item's href; `late` are past 24 hours. */
export type QueueCounts = Record<string, { count: number; late: number }>;

export const MAINTENANCE_COPY = 'Maintenance mode is on. App users see the maintenance screen.';

/**
 * Keeps the Verifications and Reports badges current: re-read on each navigation and when the
 * window regains focus (P14.1-3). Image review keeps the count the layout read.
 */
function useLiveCounts(initial: QueueCounts, pathname: string): QueueCounts {
  const [live, setLive] = useState<QueueCounts | null>(null);
  const first = useRef(true);
  const refresh = useCallback(() => {
    adminRead('/dashboard', AdminDashboard)
      .then((d) => setLive(dashboardCounts(d)))
      .catch(() => undefined);
  }, []);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    refresh();
  }, [pathname, refresh]);
  useEffect(() => {
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refresh]);
  if (!live) return initial;
  const { '/verifications': _v, '/reports': _r, ...rest } = initial;
  return { ...rest, ...live };
}

/** "Image review, 3 waiting, 1 past 24 hours" (admin shell spec, accessible names). */
export function badgeName(label: string, q: { count: number; late: number }) {
  return `${label}, ${q.count} waiting${q.late > 0 ? `, ${q.late} past 24 hours` : ''}`;
}

/** The rail item for a path: exact for Today, by section for the rest (/categories/abc). */
export function isCurrent(item: AdminNavItem, pathname: string) {
  const under = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
  if (item.href === '/') return pathname === '/';
  // A nested section (Studio, then Library under it) marks only the deepest match (TC3.5).
  return (
    under(item.href) &&
    !ADMIN_NAV.some((g) =>
      g.items.some(
        (o) =>
          o.href.length > item.href.length && o.href.startsWith(`${item.href}/`) && under(o.href),
      ),
    )
  );
}

/**
 * Admin console frame (admin shell 31.1). At 1024 px and above the SideNav is a fixed 240 rail
 * on the subtle ground; below it collapses behind a 44 menu button into a modal drawer with focus
 * moved in, Esc and the scrim to close, and focus returned to the button. The rail carries the
 * brand block, role-filtered groups with queue badges (warning tone once anything is past 24
 * hours), and the footer with name, role and Sign out ("Signing out" while it runs). Console
 * banners sit under the top bar in the order offline, then maintenance. At the absolute 8-hour
 * limit the console is replaced by ADM-01 with its notice.
 */
export function AdminShell({
  me,
  counts = {},
  maintenance = false,
  children,
}: {
  me: AdminMe;
  counts?: QueueCounts;
  maintenance?: boolean;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const queues = useLiveCounts(counts, pathname);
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

  // 8 hours absolute (08 §4.1.2): no extension, no countdown dialog; ADM-01 says why.
  useEffect(() => {
    const left = Date.parse(me.session_expires_at) - Date.now();
    if (!Number.isFinite(left) || left > 2_147_000_000) return;
    const timer = setTimeout(
      () => {
        const here = `${window.location.pathname}${window.location.search}`;
        window.location.replace(signInHref('absolute', safeNext(here)));
      },
      Math.max(0, left),
    );
    return () => clearTimeout(timer);
  }, [me.session_expires_at]);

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
                  const queue = queues[item.href];
                  return (
                    <li key={item.href}>
                      <Link
                        ref={item.href === firstHref ? firstLink : undefined}
                        href={item.href}
                        className={styles.item}
                        onClick={() => setOpen(false)}
                        aria-current={isCurrent(item, pathname) ? 'page' : undefined}
                        aria-label={queue ? badgeName(item.label, queue) : undefined}
                      >
                        <Icon size={20} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
                        {item.label}
                        {queue ? (
                          <span
                            className={styles.badge}
                            data-late={queue.late > 0 || undefined}
                            aria-hidden="true"
                          >
                            {queue.count > 99 ? '99+' : queue.count}
                          </span>
                        ) : null}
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
          <Button
            variant="tertiary"
            size="sm"
            icon={<LogOut size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />}
            loading={signingOut}
            loadingLabel="Signing out"
            onClick={() => void signOut()}
          >
            Sign out
          </Button>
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
          {maintenance ? (
            <Banner
              tone="warning"
              icon={Wrench}
              global
              title={MAINTENANCE_COPY}
              action={
                me.role === 'super_admin' ? (
                  <Link href="/#maintenance">Turn off on Today</Link>
                ) : null
              }
            />
          ) : null}
          <IdleWarning idleExpiresAt={me.idle_expires_at} />
        </div>
        <main id="content" className={styles.content} tabIndex={-1}>
          <ToastProvider>{children}</ToastProvider>
        </main>
      </div>
    </div>
  );
}
