import { CanvasPreferences, type RoomType } from '@tatva/contracts';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useSyncExternalStore } from 'react';
import { track } from './analytics';
import { api } from './api';
import { useAppFlags } from './boards';

/**
 * MB-7 Ideas preferences (prompt 08 sections 5.1 to 5.3). A homeowner may keep up to 3 rooms and 3
 * styles; C-01 then asks for `prefs=1` and shows a "Why these" line. Preferences never reorder the
 * feed, only narrow it. Everything here is off while `features.canvas_prefs` is off, for guests and
 * for professionals.
 */

export const NO_PREFS: CanvasPreferences = { style_ids: [], room_types: [] };

export const canvasPrefsApi = {
  get: () => api.request('/me/canvas-preferences', { schema: CanvasPreferences, screenId: 'C-01' }),
  put: (body: CanvasPreferences) =>
    api.request('/me/canvas-preferences', {
      method: 'PUT',
      body,
      schema: CanvasPreferences,
      screenId: 'C-01',
    }),
};

export const hasPrefs = (p: CanvasPreferences) => p.style_ids.length > 0 || p.room_types.length > 0;

/**
 * The first-open rule (prompt 08 section 5.1, D-MB7-06): the picker opens on a Canvas visit while
 * nothing is saved, at most once per session, and in at most two sessions in all. "Skip" stores
 * nothing on the server; only the device remembers that it asked.
 */
export const ASKED_KEY = 'tatva.canvas.prefs_asked.v1';
export const MAX_ASKS = 2;
export function shouldAsk(prefs: CanvasPreferences, asks: number, askedThisSession: boolean) {
  return !hasPrefs(prefs) && !askedThisSession && asks < MAX_ASKS;
}

type State =
  { status: 'idle' | 'loading' | 'failed' } | { status: 'ready'; prefs: CanvasPreferences };

let state: State = { status: 'idle' };
let showEverything = false;
let askedThisSession = false;
let asks: number | null = null;
const listeners = new Set<() => void>();
const emit = () => {
  for (const l of listeners) l();
};
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

async function storedAsks(): Promise<number> {
  if (asks !== null) return asks;
  const raw = await SecureStore.getItemAsync(ASKED_KEY).catch(() => null);
  asks = raw ? Number(raw) || 0 : 0;
  return asks;
}

async function load(): Promise<void> {
  if (state.status === 'loading') return;
  state = { status: 'loading' };
  emit();
  await storedAsks();
  try {
    state = { status: 'ready', prefs: await canvasPrefsApi.get() };
  } catch {
    state = { status: 'failed' };
  }
  emit();
}

/** Saves both lists; empty lists clear. Sends `prefs_set` or `prefs_cleared` (counts only). */
export async function savePrefs(next: CanvasPreferences): Promise<CanvasPreferences> {
  const saved = await canvasPrefsApi.put(next);
  state = { status: 'ready', prefs: saved };
  showEverything = false;
  if (hasPrefs(saved)) {
    track(
      'prefs_set',
      { style_count: saved.style_ids.length, room_count: saved.room_types.length },
      'C-01',
    );
  } else track('prefs_cleared', {}, 'C-01');
  emit();
  return saved;
}

/** "Skip": nothing stored on the server; this session never asks again, and one more session may. */
export async function markAsked(): Promise<void> {
  askedThisSession = true;
  const n = (await storedAsks()) + 1;
  asks = n;
  await SecureStore.setItemAsync(ASKED_KEY, String(n)).catch(() => undefined);
  emit();
}

/** "Show everything" lasts for this session; the preferences stay stored. */
export function setShowEverything(value: boolean): void {
  showEverything = value;
  emit();
}

/** Tests only. */
export function resetCanvasPrefs(): void {
  state = { status: 'idle' };
  showEverything = false;
  askedThisSession = false;
  asks = null;
  listeners.clear();
}

type Snapshot = {
  state: State;
  showEverything: boolean;
  askedThisSession: boolean;
  asks: number;
};
let snapshot: Snapshot = { state, showEverything, askedThisSession, asks: 0 };
function current(): Snapshot {
  const a = asks ?? 0;
  if (
    snapshot.state !== state ||
    snapshot.showEverything !== showEverything ||
    snapshot.askedThisSession !== askedThisSession ||
    snapshot.asks !== a
  ) {
    snapshot = { state, showEverything, askedThisSession, asks: a };
  }
  return snapshot;
}

export interface Preferences {
  /** False while the switch is off, for guests and for professionals: nothing is shown. */
  enabled: boolean;
  status: State['status'];
  prefs: CanvasPreferences;
  /** True while the feed should be filtered (preferences saved and not "Show everything"). */
  active: boolean;
  showEverything: boolean;
  /** The picker should open now (first-open rule). */
  ask: boolean;
}

/** The homeowner's preferences, loaded once per session while the feature is on. */
export function usePreferences(role: 'homeowner' | 'professional' | null): Preferences {
  const flags = useAppFlags();
  const enabled = flags.canvas_prefs === true && role === 'homeowner';
  const snap = useSyncExternalStore(subscribe, current, current);
  useEffect(() => {
    if (enabled && snap.state.status === 'idle') void load();
  }, [enabled, snap.state.status]);
  const prefs = snap.state.status === 'ready' ? snap.state.prefs : NO_PREFS;
  return {
    enabled,
    status: snap.state.status,
    prefs,
    active: enabled && hasPrefs(prefs) && !snap.showEverything,
    showEverything: snap.showEverything,
    ask:
      enabled &&
      snap.state.status === 'ready' &&
      shouldAsk(prefs, snap.asks, snap.askedThisSession),
  };
}

/** "Living room, Kitchen · Japandi", or null when nothing is saved (Account row caption). */
export function prefsCaption(
  prefs: CanvasPreferences,
  roomLabel: (r: RoomType) => string,
  styleName: (id: string) => string | undefined,
): string | null {
  const rooms = prefs.room_types.map(roomLabel);
  const styles = prefs.style_ids.map(styleName).filter((s): s is string => !!s);
  const parts = [rooms.join(', '), styles.join(', ')].filter((p) => p.length > 0);
  return parts.length > 0 ? parts.join(' · ') : null;
}
