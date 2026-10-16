import { AppStatus } from '@tatva/contracts';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { AppState } from 'react-native';
import { api, onApiError } from './api';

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
  /** Asks again and resolves with the new state (A-15 "Try again", A-23 "Check again"). */
  refresh: () => Promise<AppStatusState>;
}

const AppStatusContext = createContext<AppStatusValue | null>(null);

/**
 * One GET /app/status on launch and on every return to the foreground (A-23; the force-update
 * floor, MVP-D-118). A 503 MAINTENANCE from any other request asks again at once, so the
 * maintenance screen opens mid-session (global-states flow "While using the app"). Screens read
 * the shared result instead of fetching again.
 */
export function AppStatusProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AppStatusState>({ kind: 'loading' });
  const active = useRef(true);

  const refresh = useCallback(
    () =>
      fetchStatus().then((next) => {
        if (active.current) setState(next);
        return next;
      }),
    [],
  );

  useEffect(() => {
    active.current = true;
    void refresh();
    const sub = AppState.addEventListener('change', (appState) => {
      if (appState === 'active') void refresh();
    });
    const off = onApiError((err) => {
      if (err.code === 'MAINTENANCE') void refresh();
    });
    return () => {
      active.current = false;
      sub.remove();
      off();
    };
  }, [refresh]);

  return (
    <AppStatusContext.Provider value={{ state, refresh }}>{children}</AppStatusContext.Provider>
  );
}

export function useAppStatus(): AppStatusValue {
  const value = useContext(AppStatusContext);
  if (!value) throw new Error('useAppStatus must be used inside AppStatusProvider');
  return value;
}
