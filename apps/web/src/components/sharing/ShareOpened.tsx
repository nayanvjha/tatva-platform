'use client';

import { usePathname } from 'next/navigation';
import { useEffect } from 'react';
import { shareKindOf } from '@/lib/hosts';
import { webEvent } from '@/lib/web-events';

/** G-03: records `share_link_opened` once per page: the kind and the result, never the token. */
export function ShareOpened({ result }: { result: 'shown' | 'gone' }) {
  const path = usePathname();
  const kind = shareKindOf(path ?? '');
  useEffect(() => {
    if (kind) webEvent('share_link_opened', { kind, result });
  }, [kind, result]);
  return null;
}
