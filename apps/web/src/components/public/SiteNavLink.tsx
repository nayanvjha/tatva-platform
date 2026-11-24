'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { webEvent } from '@/lib/web-events';
import type { NavKey } from '@/lib/site-nav';

type Placement = 'header' | 'menu' | 'footer' | 'home' | 'member_rail' | 'member_bar';
type EventItem = NavKey | 'privacy' | 'terms' | 'app_store' | 'google_play';

/**
 * A navigation link that records `site_nav_clicked` (G-03): which item by key and where it sat.
 * Internal paths use Next's Link; outside addresses a plain anchor.
 */
export function SiteNavLink({
  item,
  placement,
  href,
  className,
  children,
  onNavigate,
  current,
}: {
  item: EventItem;
  placement: Placement;
  href: string;
  className?: string;
  children: ReactNode;
  onNavigate?: () => void;
  current?: boolean;
}) {
  const onClick = () => {
    webEvent('site_nav_clicked', { item, placement });
    onNavigate?.();
  };
  const aria = current ? ('page' as const) : undefined;
  if (/^https?:\/\//.test(href))
    return (
      <a href={href} className={className} onClick={onClick} rel="noopener">
        {children}
      </a>
    );
  return (
    // No prefetch: on a 404 page Next retried every prefetch in a loop (seen in G-03), and the
    // navigation links many pages a visitor may never open.
    <Link href={href} className={className} onClick={onClick} aria-current={aria} prefetch={false}>
      {children}
    </Link>
  );
}
