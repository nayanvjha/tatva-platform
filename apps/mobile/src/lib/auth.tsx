import { Me } from '@tatva/contracts';
import { z } from 'zod';
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { api, ApiError } from './api';
import { unregisterDevice } from './push';
import { sessionStore } from './session/store';
import { signInFlow } from './sign-in-flow';

type AuthState = { kind: 'loading' } | { kind: 'signed_out' } | { kind: 'signed_in'; me: Me };

interface AuthValue {
  state: AuthState;
  /** Store a new session token from OTP verify and adopt the returned account. */
  signIn: (token: string, me: Me) => Promise<void>;
  /** Replace the cached account after a server change (consent, name, role). */
  setMe: (me: Me) => void;
  /** Ends the session on the server (best effort) and clears the keychain. */
  signOut: () => Promise<void>;
  /** Clears local state when the server says the session or account is gone. */
  forget: () => Promise<void>;
}

const AuthContext = createContext<AuthValue | null>(null);

/** Restores the session from the keychain on launch by asking GET /me (MVP-D-114). */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<AuthState>({ kind: 'loading' });

  useEffect(() => {
    let active = true;
    void (async () => {
      const token = await sessionStore.get();
      if (!token) {
        if (active) setState({ kind: 'signed_out' });
        return;
      }
      try {
        const me = await api.request('/me', { schema: Me });
        if (active) setState({ kind: 'signed_in', me });
      } catch (err) {
        if (
          err instanceof ApiError &&
          (err.code === 'SESSION_EXPIRED' || err.code === 'UNAUTHENTICATED')
        ) {
          await sessionStore.clear();
          // A-03 / Session expired: the next sign-in screen says so once.
          if (err.code === 'SESSION_EXPIRED') signInFlow.set({ sessionExpired: true });
          if (active) setState({ kind: 'signed_out' });
        } else if (active) {
          // Offline or server trouble: keep the token, show signed out until the next launch.
          setState({ kind: 'signed_out' });
        }
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const signIn = useCallback(async (token: string, me: Me) => {
    await sessionStore.set(token);
    setState({ kind: 'signed_in', me });
  }, []);

  const setMe = useCallback((me: Me) => setState({ kind: 'signed_in', me }), []);

  const current = useRef(state);
  useEffect(() => {
    current.current = state;
  }, [state]);

  const forget = useCallback(async () => {
    // A-02 / Deletion scheduled note: shown once on Welcome after a deletion request signs out.
    const was = current.current;
    const deletionOn = was.kind === 'signed_in' ? was.me.deletion?.execute_after : null;
    if (deletionOn) signInFlow.set({ deletionOn });
    await sessionStore.clear();
    setState({ kind: 'signed_out' });
  }, []);

  const signOut = useCallback(async () => {
    // This phone stops getting pushes first, even if the logout call then fails (P11).
    await unregisterDevice();
    try {
      await api.request('/auth/logout', { method: 'POST', schema: NoContent });
    } catch {
      // Clearing the device is what matters; the server session expires on its own.
    }
    await forget();
  }, [forget]);

  const value = useMemo(
    () => ({ state, signIn, setMe, signOut, forget }),
    [state, signIn, setMe, signOut, forget],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/** W0.04: the signed-in account's name, or null outside a session (an approval sheet names who approves). */
export function useSignedInName(): string | null {
  const value = useContext(AuthContext);
  return value?.state.kind === 'signed_in' ? value.state.me.name?.trim() || null : null;
}

/** AI3-12: the signed-in account's active role, or null outside a session (never throws). */
export function useActiveRole(): 'homeowner' | 'professional' | null {
  const value = useContext(AuthContext);
  return value?.state.kind === 'signed_in' ? (value.state.me.active_role ?? null) : null;
}

export function useAuth(): AuthValue {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used inside AuthProvider');
  return value;
}

/** 204 responses carry no body. */
export const NoContent = z.undefined();
