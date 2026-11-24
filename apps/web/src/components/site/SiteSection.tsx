'use client';

import type { SitePageKey, SiteSectionKey } from '@tatva/contracts';
import { useEffect, useRef, type ReactNode } from 'react';
import { webEvent } from '@/lib/web-events';

/**
 * G-04 task 12: a section of an editorial page that records `site_section_viewed` once, when at
 * least a third of it is on screen. Fixed keys only. Without IntersectionObserver nothing is sent.
 */
export function SiteSection({
  page,
  section,
  labelledBy,
  className,
  children,
  id,
}: {
  page: SitePageKey;
  section: SiteSectionKey;
  labelledBy?: string;
  className?: string;
  children: ReactNode;
  id?: string;
}) {
  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    let sent = false;
    const io = new IntersectionObserver(
      (entries) => {
        if (sent || !entries.some((e) => e.isIntersecting)) return;
        sent = true;
        webEvent('site_section_viewed', { page, section });
        io.disconnect();
      },
      { threshold: 0.33 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, [page, section]);
  return (
    <section
      ref={ref}
      id={id}
      className={className}
      aria-labelledby={labelledBy}
      data-section={section}
    >
      {children}
    </section>
  );
}
