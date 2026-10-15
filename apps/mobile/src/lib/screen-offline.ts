import { useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import { claimOfflineBanner, useOffline } from '@/components/States';

/**
 * For screens whose sheet draws the offline banner itself (A-02 to A-06, A-18): true when offline,
 * and the global A-15 banner stays hidden while the screen is in front so it is not drawn twice.
 */
export function useScreenOffline(): boolean {
  const offline = useOffline();
  useFocusEffect(useCallback(() => claimOfflineBanner(), []));
  return offline;
}
