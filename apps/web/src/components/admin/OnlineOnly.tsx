'use client';

import { useEffect, type ReactNode } from 'react';
import { ButtonLink } from '../ui/Button';
import { useOnline } from '../ui/useOnline';

/** A header or table action that opens a page; disabled while offline (admin shell 38.3). */
export function ActionLink({
  href,
  icon,
  variant = 'primary',
  children,
}: {
  href: string;
  icon?: ReactNode;
  variant?: 'primary' | 'secondary';
  children: ReactNode;
}) {
  const online = useOnline();
  return (
    <ButtonLink href={href} variant={variant} size="sm" icon={icon} disabled={!online}>
      {children}
    </ButtonLink>
  );
}

/**
 * After a save the list is opened with `?changed=<id>` so the row holds the subtle ground for
 * the toast's 4 seconds. The parameter is then dropped from the address, so a reload or a shared
 * link does not highlight it again.
 */
export function DropChangedParam() {
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('changed')) return;
    url.searchParams.delete('changed');
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}`);
  }, []);
  return null;
}
