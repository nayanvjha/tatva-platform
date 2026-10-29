import type { Me } from '@tatva/contracts';
import type { Href } from 'expo-router';
import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';

/**
 * Sign-in state that lives in memory only (sign-in sheet, guest pattern note): the number being
 * signed in, the gated action to resume, and one-off notes for A-02 and A-03. The phone number is
 * never put in a route, a log or analytics; it is forgotten on sign-in and on app restart.
 */
interface FlowState {
  /** 10-digit national number typed on A-03, for A-04 and "Change number". */
  phone: string;
  /** Seconds A-04 waits before "Resend code", from the last request. */
  resendAfterS: number;
  /** A-03 context line naming the action that resumes, e.g. "Sign in to message Kavya". */
  context: string | null;
  /** A-03 "You were signed out" banner, set when a stored session turned out expired. */
  sessionExpired: boolean;
  /** A-02 note after a deletion request: the date the account is deleted. */
  deletionOn: string | null;
  /** The guest chose "Browse without signing in" this session. */
  browsing: boolean;
  /** H-04 "My area isn't listed": the Home prompt card stays hidden this session. */
  areaPromptHidden: boolean;
  /**
   * AUTH-014: the screen a gated action came from ("/professionals/kavya-rao"). Sign-in, consent
   * and onboarding end there instead of Home; the action is offered again, never sent by itself.
   */
  returnTo: string | null;
}

const initial: FlowState = {
  phone: '',
  resendAfterS: 30,
  context: null,
  sessionExpired: false,
  deletionOn: null,
  browsing: false,
  areaPromptHidden: false,
  returnTo: null,
};

let state: FlowState = { ...initial };
const listeners = new Set<() => void>();

function set(patch: Partial<FlowState>) {
  state = { ...state, ...patch };
  listeners.forEach((l) => l());
}

const get = (): FlowState => state;
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

export const signInFlow = {
  get,
  set,
  subscribe,
  /** A gated action sends the guest to A-03 with its context line, and back to `returnTo`. */
  startGated(context: string, returnTo?: string) {
    set({ context, returnTo: returnTo && isReturnPath(returnTo) ? returnTo : null });
  },
  /** The screen to end on after sign-in and onboarding, once; then it is forgotten. */
  takeReturn(): string | null {
    const to = state.returnTo;
    if (to) set({ returnTo: null });
    return to;
  },
  /** Signed in: forget the number and the one-off notes. */
  finish() {
    set({ phone: '', context: null, sessionExpired: false, deletionOn: null, browsing: false });
  },
  /** Tests only. */
  reset() {
    state = { ...initial };
    listeners.forEach((l) => l());
  },
};

export function useSignInFlow(): FlowState {
  return useSyncExternalStore(subscribe, get, get);
}

export interface Countdown {
  /** Whole seconds left; 0 when not running or finished. */
  left: number;
  start: (seconds: number) => void;
  stop: () => void;
}

/**
 * A countdown that ticks once a second (rate limits, locks, resend). Callers derive their state
 * from `left` ("waiting while left > 0"), so nothing has to be reset when it reaches zero.
 */
export function useCountdown(initialSeconds = 0): Countdown {
  const [clock, setClock] = useState<{ until: number; now: number } | null>(() => {
    const at = Date.now();
    return initialSeconds > 0 ? { until: at + initialSeconds * 1000, now: at } : null;
  });
  const until = clock?.until ?? null;
  useEffect(() => {
    if (until === null) return;
    const t = setInterval(() => {
      const at = Date.now();
      setClock((c) => (c ? { ...c, now: at } : c));
      if (at >= until) clearInterval(t);
    }, 1000);
    return () => clearInterval(t);
  }, [until]);
  const start = useCallback((seconds: number) => {
    const at = Date.now();
    setClock({ until: at + seconds * 1000, now: at });
  }, []);
  const stop = useCallback(() => setClock(null), []);
  const left = clock ? Math.max(0, Math.ceil((clock.until - clock.now) / 1000)) : 0;
  return { left, start, stop };
}

/** The server's retry_after_s from an error's details, or a fallback in seconds. */
export function retryAfterS(details: Record<string, unknown>, fallback: number): number {
  const s = details.retry_after_s;
  return typeof s === 'number' && s > 0 ? s : fallback;
}

/** "0:24", "12:40", "14:59" (tabular minutes and seconds, as the sheet prints countdowns). */
export function countdown(totalSeconds: number): string {
  const s = Math.max(0, Math.ceil(totalSeconds));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** "Thu 1 Oct 2026" in India time, the date form the sign-in sheet uses. */
export function shortDate(iso: string): string {
  const d = new Date(new Date(iso).getTime() + 330 * 60 * 1000);
  return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/**
 * Only in-app discovery screens may be returned to (D-P8-35b): a profile, a project or, since P9,
 * M-03 for one professional (AUTH-014: the guest lands on the action they asked for), and since
 * A1 the Amendment A links that need a session (70.10: an idea, a board, an AI design), and since
 * A2 the Canvas tab itself (T-G01: "Create a board" and a tile save from C-01). Never a full URL
 * or another flow, so a crafted link cannot send someone elsewhere after sign-in.
 */
export function isReturnPath(path: string): boolean {
  return /^\/(canvas|professionals\/[a-z0-9-]+(\/work\/[0-9a-f-]{36})?|projects\/[0-9a-f-]{36}|messages\/new\/[a-z0-9-]+|(ideas|boards|ai\/designs)\/[0-9a-f-]{36})$/.test(
    path,
  );
}

/** Where a signed-in person belongs when they open the app (A-02 session check). */
export function homeFor(me: Me): Href {
  if (me.status === 'suspended') return '/suspended';
  if (me.status === 'deletion_pending') return '/account/delete';
  if (me.consent.required) return '/onboarding/consent';
  if (!me.onboarding.name_done) return '/onboarding/name?resumed=1';
  if (!me.onboarding.role_done) return '/onboarding/role';
  return '/home';
}
