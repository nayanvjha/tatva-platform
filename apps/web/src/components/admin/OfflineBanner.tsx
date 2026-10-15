'use client';

import { WifiOff } from 'lucide-react';
import { useSyncExternalStore } from 'react';
import { Banner } from '../ui/Status';

function subscribe(onChange: () => void) {
  window.addEventListener('online', onChange);
  window.addEventListener('offline', onChange);
  return () => {
    window.removeEventListener('online', onChange);
    window.removeEventListener('offline', onChange);
  };
}

/** The copy as the admin shell sheet writes it. */
export const OFFLINE_COPY = "You're offline. Actions are disabled until you reconnect.";

/**
 * Console offline banner (admin shell sheet): one global warning strip under the top bar while
 * the browser reports no connection. Nothing is queued while offline.
 */
export function OfflineBanner() {
  const online = useSyncExternalStore(
    subscribe,
    () => navigator.onLine,
    () => true,
  );
  if (online) return null;
  return <OfflineBannerView />;
}

export function OfflineBannerView() {
  return <Banner tone="warning" icon={WifiOff} global title={OFFLINE_COPY} />;
}
