import {
  AppFeatures,
  AppFlags,
  type AppFeature,
  type FeatureFlagId,
  type FeatureState,
} from '@tatva/contracts';
import { useEffect, useSyncExternalStore } from 'react';
import { AppState } from 'react-native';
import { api, NetworkError } from './api';

/**
 * EC-003: the one route the app reads every feature switch from, `GET /app/features` (the central
 * registry). Each feature is `on`, `off` or `not_set_up` (on, but an AI key or a data source is
 * missing, D-EC-02). Any failure keeps the last answer, and before the first answer everything is
 * off: a switch that cannot be read never turns a surface on.
 *
 * An API that predates the route is read through the four `GET /app/flags` switches instead, so an
 * app update that reaches a phone before the server keeps today's areas.
 */
export type Features = AppFeatures['flags'];

let features: Features = {};
let loaded = false;
let inflight: Promise<Features> | null = null;
const listeners = new Set<() => void>();

/** The four switches `GET /app/flags` answers, as registry flags. */
export function featuresFromAppFlags(f: AppFlags): Features {
  const s = (on: boolean): AppFeature => ({ state: on ? 'on' : 'off', missing: [] });
  return {
    inspiration_feed: s(f.canvas),
    collections: s(f.boards),
    canvas_prefs: s(f.canvas_prefs),
    ai: s(f.ai),
    room_upload: s(f.ai),
    sharing: s(f.boards),
  };
}

async function read(): Promise<Features> {
  try {
    const raw = await api.request('/app/features', { schema: AppFeatures });
    if (typeof raw !== 'object' || raw === null || typeof raw.flags !== 'object' || !raw.flags)
      throw new Error('no features');
    return raw.flags;
  } catch (e) {
    // Offline: keep the last answer. Any other failure (an older API without the route) asks the
    // four switches every API has.
    if (e instanceof NetworkError) throw e;
    const old = await api.request('/app/flags', { schema: AppFlags });
    if (typeof old !== 'object' || old === null) throw new Error('no flags');
    return featuresFromAppFlags(old);
  }
}

export function refreshFeatures(): Promise<Features> {
  inflight ??= read()
    .then(
      (next) => {
        features = next;
        loaded = true;
        for (const l of listeners) l();
        return next;
      },
      () => features,
    )
    .finally(() => {
      inflight = null;
    });
  return inflight;
}

export function currentFeatures(): Features {
  return features;
}

/** Whether the first answer has arrived. */
export function featuresLoaded(): boolean {
  return loaded;
}

export function featureState(f: Features, id: FeatureFlagId): FeatureState {
  return f[id]?.state ?? 'off';
}

/** On, or on but not set up: the entry point shows and the flow explains what is missing. */
export function featureOn(f: Features, id: FeatureFlagId): boolean {
  return featureState(f, id) !== 'off';
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};

/** The features, read once per launch and again on every return to the foreground. */
export function useFeatures(): Features {
  const value = useSyncExternalStore(subscribe, currentFeatures, currentFeatures);
  useEffect(() => {
    if (!loaded) void refreshFeatures();
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') void refreshFeatures();
    });
    return () => sub.remove();
  }, []);
  return value;
}

/**
 * EC-012 stage 3: the features as last read, without asking again. For screens behind a
 * `FeatureGate`, which has already read them (the design editor's `editor_2d`).
 */
export function useFeatureSnapshot(): Features {
  return useSyncExternalStore(subscribe, currentFeatures, currentFeatures);
}

/** Whether the first answer has arrived, for gates that must not redirect before it. */
export function useFeaturesLoaded(): boolean {
  useFeatures();
  return useSyncExternalStore(subscribe, featuresLoaded, featuresLoaded);
}

/** Tests only: forget the answer. */
export function resetFeatures(): void {
  features = {};
  loaded = false;
  inflight = null;
  listeners.clear();
}
