import { EventsBatch, EventsResult, type ClientEvent } from '@tatva/contracts';
import { uuidV4 } from '@tatva/core';
import * as SecureStore from 'expo-secure-store';
import { useEffect } from 'react';
import { Platform } from 'react-native';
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
const SESSION_ID = uuidV4();

/** Schema versions per event name (13 §2.1); every P8 event is at version 1. */
const SCHEMA_VERSION: Record<string, number> = {};

let queue: ClientEvent[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let anonymousId: string | null = null;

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
export function track(name: string, props: Record<string, unknown>, screenId?: string): void {
  queue.push({
    event_id: uuidV4(),
    name,
    schema_version: SCHEMA_VERSION[name] ?? 1,
    occurred_at: new Date().toISOString(),
    ...(screenId ? { screen_id: screenId } : {}),
    platform: Platform.OS === 'ios' ? 'ios' : Platform.OS === 'android' ? 'android' : 'web',
    client_session_id: SESSION_ID,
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
 * MB-7 (prompt 08 section 5.4): one `screen_viewed` per screen visit for the Canvas and Boards
 * screens (C-01, C-02, C-03, B-01, B-02, B-05, B-06). No props: the screen id is the whole event.
 */
export function useScreenViewed(screenId: string): void {
  useEffect(() => {
    track('screen_viewed', {}, screenId);
  }, [screenId]);
}
