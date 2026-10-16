'use client';

import { WifiOff } from 'lucide-react';
import { Banner } from '../ui/Status';
import { useOnline } from '../ui/useOnline';

/** The copy as the admin shell sheet writes it. */
export const OFFLINE_COPY = "You're offline. Actions are disabled until you reconnect.";

/**
 * Console offline banner (admin shell sheet): one global warning strip under the top bar while
 * the browser reports no connection. Nothing is queued while offline.
 */
export function OfflineBanner() {
  const online = useOnline();
  if (online) return null;
  return <OfflineBannerView />;
}

export function OfflineBannerView() {
  return <Banner tone="warning" icon={WifiOff} global title={OFFLINE_COPY} />;
}
