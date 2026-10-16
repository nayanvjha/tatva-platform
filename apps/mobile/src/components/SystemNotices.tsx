import { Me } from '@tatva/contracts';
import { router } from 'expo-router';
import { useEffect, useRef } from 'react';
import { api, onApiError } from '@/lib/api';
import { useAppStatus } from '@/lib/app-status';
import { useAuth } from '@/lib/auth';
import { useToast } from './Overlays';

/**
 * App-wide reactions that need the toast and the session (mounted inside both providers):
 * - A-23: when maintenance ends, one toast "Tatva is back." over the preserved screen.
 * - A-17: a write answered 403 ACCOUNT_SUSPENDED refreshes the account and opens A-17
 *   (global-states flow "While using the app").
 */
export function SystemNotices() {
  const { state } = useAppStatus();
  const { setMe } = useAuth();
  const toast = useToast();
  const wasMaintenance = useRef(false);

  const inMaintenance = state.kind === 'ready' && state.status.maintenance.enabled;
  useEffect(() => {
    if (inMaintenance) {
      wasMaintenance.current = true;
    } else if (state.kind === 'ready' && wasMaintenance.current) {
      wasMaintenance.current = false;
      toast('Tatva is back.');
    }
  }, [inMaintenance, state.kind, toast]);

  useEffect(
    () =>
      onApiError((err) => {
        if (err.code !== 'ACCOUNT_SUSPENDED') return;
        api
          .request('/me', { schema: Me })
          .then((me) => {
            setMe(me);
            if (me.status === 'suspended') router.replace('/suspended');
          })
          .catch(() => router.replace('/suspended'));
      }),
    [setMe],
  );

  return null;
}
