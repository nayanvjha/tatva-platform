import {
  StudioCategoryList,
  StudioDesignDetail,
  StudioDesignList,
  StudioStatus,
  type RoomType,
} from '@tatva/contracts';
import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { api } from './api';

/**
 * The app's Design Studio data layer (28-DESIGN-STUDIO Phase 1). `GET /studio/status` says whether
 * the Studio is on; it is kept apart from `GET /app/flags`, which installed builds parse strictly
 * (DS-05). With `features.studio` off every other route answers 404.
 */

const enc = encodeURIComponent;

export interface StudioQuery {
  category?: string | null;
  rooms?: readonly RoomType[];
  styles?: readonly string[];
}

/** The feed query string: slugs and enums only, never text (MVP-D-077). */
export function studioPath(query: StudioQuery = {}, cursor?: string | null, limit = 20): string {
  const parts = [`limit=${limit}`];
  if (query.category) parts.push(`category=${enc(query.category)}`);
  for (const r of query.rooms ?? []) parts.push(`room=${enc(r)}`);
  for (const s of query.styles ?? []) parts.push(`style=${enc(s)}`);
  if (cursor) parts.push(`cursor=${enc(cursor)}`);
  return `/studio/designs?${parts.join('&')}`;
}

export const studioApi = {
  status: () => api.request('/studio/status', { schema: StudioStatus }),
  categories: () =>
    api.request('/studio/categories', { schema: StudioCategoryList, screenId: 'ST-01' }),
  list: (query: StudioQuery = {}, cursor?: string | null, limit?: number) =>
    api.request(studioPath(query, cursor, limit), { schema: StudioDesignList, screenId: 'ST-01' }),
  detail: (id: string) =>
    api.request(`/studio/designs/${enc(id)}`, { schema: StudioDesignDetail, screenId: 'ST-02' }),
};

// The switch, read once per launch and again on every return to the foreground (the AppFlags
// pattern). Off until the server says otherwise, so nothing shows on a failed read.
let enabled = false;
let loaded = false;
let inflight: Promise<boolean> | null = null;
const listeners = new Set<() => void>();

export function refreshStudioStatus(): Promise<boolean> {
  if (inflight) return inflight;
  inflight = studioApi
    .status()
    .then(
      (s) => {
        enabled = s.enabled;
        loaded = true;
        for (const l of listeners) l();
        return enabled;
      },
      () => enabled,
    )
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

/** Tests only: forget the answer. */
export function resetStudioStatus(): void {
  enabled = false;
  loaded = false;
  inflight = null;
  listeners.clear();
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const OFF = { enabled: false, loaded: false } as const;
const ON_LOADED = { enabled: true, loaded: true } as const;
const OFF_LOADED = { enabled: false, loaded: true } as const;
const current = () => (!loaded ? OFF : enabled ? ON_LOADED : OFF_LOADED);

/** Whether the Studio is on for this launch, and whether the server has answered yet. */
export function useStudioStatus(): { enabled: boolean; loaded: boolean } {
  const value = useSyncExternalStore(subscribe, current, current);
  useEffect(() => {
    if (!loaded) void refreshStudioStatus();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void refreshStudioStatus();
    });
    return () => sub.remove();
  }, []);
  return value;
}

/** Whether the Studio is on for this launch (false until the server says so). */
export function useStudioEnabled(): boolean {
  return useStudioStatus().enabled;
}
