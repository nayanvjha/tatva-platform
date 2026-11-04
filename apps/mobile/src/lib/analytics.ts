import {
  EVENT_SCHEMA_VERSION,
  EventsBatch,
  EventsResult,
  type ClientEvent,
  type ClientEventName,
} from '@tatva/contracts';
import { uuidV4 } from '@tatva/core';
import * as SecureStore from 'expo-secure-store';
import { useEffect } from 'react';
import { AppState, Platform } from 'react-native';
import { api } from './api';

/**
 * Client analytics (D-P8-39): events are queued and sent to `POST /events` in batches of at most
 * 20 (`events_per_call`), a few seconds after the first one or as soon as 20 wait. The server
 * applies consent and the forwarding rules. Only ids, counts and enums are ever properties; no
 * free text (13 §1.2). A failed send drops the batch: analytics never retries into a busy API.
 */
export const EVENTS_PER_CALL = 20;
export const FLUSH_AFTER_MS = 5_000;
const ANON_KEY = 'tatva.analytics.anonymous_id.v1';
// Made on first use, not at import: Expo Router loads the tab layout (which imports this module)
// before the root layout installs crypto, and a random id made at import time closed the app on
// launch (build 13).
let sessionId: string | null = null;
function session(): string {
  sessionId ??= uuidV4();
  return sessionId;
}

let queue: ClientEvent[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let anonymousId: string | null = null;

/**
 * The device's analytics id: random, never derived from the device. Sent with the sign-in
 * verify call so this device's guest events become the member's (D-P15-13).
 */
export function analyticsAnonymousId(): Promise<string> {
  return anonymous();
}

async function anonymous(): Promise<string> {
  if (anonymousId) return anonymousId;
  const stored = await SecureStore.getItemAsync(ANON_KEY).catch(() => null);
  anonymousId = stored ?? uuidV4();
  if (!stored) await SecureStore.setItemAsync(ANON_KEY, anonymousId).catch(() => undefined);
  return anonymousId;
}

/** Sends what is queued now (up to 20). Resolves whether or not the API accepted it. */
export async function flushEvents(): Promise<void> {
  if (timer) clearTimeout(timer);
  timer = null;
  if (queue.length === 0) return;
  const events = queue.slice(0, EVENTS_PER_CALL);
  queue = queue.slice(EVENTS_PER_CALL);
  try {
    await api.request('/events', {
      method: 'POST',
      body: EventsBatch.parse({ anonymous_id: await anonymous(), events }),
      schema: EventsResult,
    });
  } catch {
    // Dropped on purpose (see above).
  }
  if (queue.length > 0) await flushEvents();
}

/** Queues one client event. `props` must match the contracts catalogue for `name`. */
export function track(
  name: ClientEventName,
  props: Record<string, unknown>,
  screenId?: string,
): void {
  queue.push({
    event_id: uuidV4(),
    name,
    schema_version: EVENT_SCHEMA_VERSION[name],
    occurred_at: new Date().toISOString(),
    ...(screenId ? { screen_id: screenId } : {}),
    platform: Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'web',
    client_session_id: session(),
    props,
  });
  if (queue.length >= EVENTS_PER_CALL) void flushEvents();
  else timer ??= setTimeout(() => void flushEvents(), FLUSH_AFTER_MS);
}

/** Tests only: forget the queue and the cached anonymous id. */
export function resetAnalytics(): void {
  if (timer) clearTimeout(timer);
  timer = null;
  queue = [];
  anonymousId = null;
}

/**
 * One `screen_viewed` from a screen whose id depends on what it shows (Home by role, the Canvas
 * tab's Ideas and Boards segments). Every other route is recorded once by the root layout from
 * `lib/screen-ids.ts` (P15 7.9). No props: the screen id is the whole event.
 */
export function useScreenViewed(screenId: string | null): void {
  useEffect(() => {
    // Null until the screen knows which of its faces it shows: nothing is recorded yet.
    if (screenId) track('screen_viewed', {}, screenId);
  }, [screenId]);
}

/**
 * Sends what is queued when the app goes to the background (D-P15-02): a closed app would
 * otherwise lose its last few events. Still drop on failure, never a retry (D-P8-39).
 */
export function useFlushOnBackground(): void {
  useEffect(() => {
    const sub = AppState.addEventListener('change', (next) => {
      if (next === 'background') void flushEvents();
    });
    return () => sub.remove();
  }, []);
}
