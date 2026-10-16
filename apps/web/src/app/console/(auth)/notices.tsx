'use client';

import { CircleAlert, Info, Lock, WifiOff } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Banner } from '@/components/ui/Status';
import type { SessionEnd } from '@/lib/admin-paths';
import { clock } from '@/lib/admin-client';

/** ADM-01 notices after a session ends (admin shell 31.4, 31.6). */
export const ENDED_COPY: Record<SessionEnd, string> = {
  idle: 'You were signed out after 30 minutes without activity. Sign in again to continue.',
  absolute: 'You were signed out after 8 hours. Sign in again to continue.',
  revoked: 'You were signed out. Sign in again to continue.',
};

/** Staff during app maintenance (global states, A-23 edge case on ADM-01). */
export function MaintenanceNotice() {
  return (
    <Banner
      tone="info"
      icon={Info}
      title="The member app is in maintenance"
      message="Members see the maintenance screen. The admin console is working as usual."
    />
  );
}

export function EndedNotice({ ended }: { ended: SessionEnd }) {
  return <Banner tone="info" icon={Info} title={ENDED_COPY[ended]} urgent />;
}

/** A danger notice above the heading, announced at once (assertive on ADM-01 and ADM-23). */
export function ErrorNotice({ text }: { text: string }) {
  return <Banner tone="danger" icon={CircleAlert} title={text} urgent />;
}

export function OfflineNotice({ text }: { text: string }) {
  return <Banner tone="warning" icon={WifiOff} title={text} urgent />;
}

/** Seconds left until `until` (ms), ticking each second; 0 once it has passed. */
export function useCountdown(until: number | null): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (until === null) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [until]);
  return until === null ? 0 : Math.max(0, Math.ceil((until - now) / 1000));
}

/**
 * The lock notice with its countdown in tabular numerals. The visible text ticks each second
 * outside any live region; a hidden status line says the time once a minute.
 */
export function LockNotice({ seconds }: { seconds: number }) {
  const minutes = Math.ceil(seconds / 60);
  return (
    <>
      <Banner
        tone="danger"
        icon={Lock}
        live={false}
        title={`This account is locked after 5 failed attempts. Try again in ${clock(seconds)}.`}
      />
      <span className="visually-hidden" role="alert">
        {`This account is locked after 5 failed attempts. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`}
      </span>
    </>
  );
}
