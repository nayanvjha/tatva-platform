'use client';

import { AdminMe } from '@tatva/contracts';
import { Clock } from 'lucide-react';
import { usePathname } from 'next/navigation';
import { useCallback, useEffect, useRef, useState } from 'react';
import { adminRead } from '@/lib/admin-client';
import { Banner } from '../ui/Status';

export const IDLE_COPY =
  "You'll be signed out in 2 minutes. Move the pointer or press a key to stay signed in.";
const WARN_MS = 2 * 60_000;

/**
 * The idle warning (admin shell 31.6 frame 3, D-P14-08, C-6 REVIEW): a non-modal banner two
 * minutes before the 30-minute idle sign-out, never a dialog. Moving the pointer or pressing a
 * key while it shows reads `GET /admin/me`, which counts as activity and returns the new expiry.
 * When the time runs out the same read finds the session ended and the console goes to ADM-01
 * with the idle notice. Each navigation re-reads the expiry, since the page's own requests have
 * already moved it.
 */
export function IdleWarning({ idleExpiresAt }: { idleExpiresAt: string }) {
  const pathname = usePathname();
  const [deadline, setDeadline] = useState(() => Date.parse(idleExpiresAt));
  const [warning, setWarning] = useState(false);
  const busy = useRef(false);

  const sync = useCallback(() => {
    if (busy.current) return;
    busy.current = true;
    adminRead('/me', AdminMe)
      .then((me) => {
        setDeadline(Date.parse(me.idle_expires_at));
        setWarning(false);
      })
      .catch(() => undefined)
      .finally(() => {
        busy.current = false;
      });
  }, []);

  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    sync();
  }, [pathname, sync]);

  useEffect(() => {
    if (!Number.isFinite(deadline)) return;
    const left = deadline - Date.now();
    if (left > 2_147_000_000) return;
    const warn = setTimeout(() => setWarning(true), Math.max(0, left - WARN_MS));
    const end = setTimeout(sync, Math.max(0, left + 1000));
    return () => {
      clearTimeout(warn);
      clearTimeout(end);
    };
  }, [deadline, sync]);

  useEffect(() => {
    if (!warning) return;
    window.addEventListener('pointermove', sync);
    window.addEventListener('keydown', sync);
    return () => {
      window.removeEventListener('pointermove', sync);
      window.removeEventListener('keydown', sync);
    };
  }, [warning, sync]);

  if (!warning) return null;
  return <Banner tone="warning" icon={Clock} global title={IDLE_COPY} />;
}
