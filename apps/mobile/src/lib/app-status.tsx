import { AppStatus } from '@tatva/contracts';
import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { api } from './api';

export type AppStatusState =
  { kind: 'loading' } | { kind: 'ready'; status: AppStatus } | { kind: 'error'; error: unknown };

function fetchStatus(): Promise<AppStatusState> {
  return api.request('/app/status', { schema: AppStatus }).then(
    (status): AppStatusState => ({ kind: 'ready', status }),
    (error: unknown): AppStatusState => ({ kind: 'error', error }),
  );
}

interface AppStatusValue {
  state: AppStatusState;
  refresh: () => Promise<void>;
}

const AppStatusContext = createContext<AppStatusValue | null>(null);

/**
 * One GET /app/status on launch and on every return to the foreground (A-23; the force-update
 * floor joins in P3, MVP-D-118). Screens read the shared result instead of fetching again.
 */
export function AppStatusProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AppStatusState>({ kind: 'loading' });

  const refresh = useCallback(() => fetchStatus().then(setState), []);

  useEffect(() => {
    let active = true;
    const load = () =>
      fetchStatus().then((next) => {
        if (active) setState(next);
      });
    void load();
    const sub = AppState.addEventListener('change', (appState) => {
      if (appState === 'active') void load();
    });
    return () => {
      active = false;
      sub.remove();
    };
  }, []);

  return (
    <AppStatusContext.Provider value={{ state, refresh }}>{children}</AppStatusContext.Provider>
  );
}

export function useAppStatus(): AppStatusValue {
  const value = useContext(AppStatusContext);
  if (!value) throw new Error('useAppStatus must be used inside AppStatusProvider');
  return value;
}
