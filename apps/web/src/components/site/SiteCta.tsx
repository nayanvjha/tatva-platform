'use client';

import type { SiteCtaId, SitePageKey } from '@tatva/contracts';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { webEvent } from '@/lib/web-events';

/** G-04 task 12: a call to action that records `site_cta_clicked` with its fixed id. */
export function SiteCta({
  page,
  cta,
  href,
  className,
  children,
}: {
  page: SitePageKey;
  cta: SiteCtaId;
  href: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      className={className}
      prefetch={false}
      data-cta={cta}
      onClick={() => webEvent('site_cta_clicked', { page, cta })}
    >
      {children}
    </Link>
  );
}
