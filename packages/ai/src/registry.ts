import {
  AiProviderError,
  type AiCapability,
  type AiProvider,
  type AiProvidersSetting,
  type AiRoute,
  type AiRoutesSetting,
} from '@tatva/contracts';

/**
 * LIVE-02 (F-5): the route that can actually run. When the primary adapter cannot run here (no key,
 * switched off, or not allowed member photos) but the fallback can, the fallback serves as the
 * primary with its own model, and there is no further fallback. Null when neither can run. A route
 * with a runnable primary is returned unchanged.
 */
export function effectiveRoute(
  route: AiRoute | undefined,
  runnable: (adapter: string) => boolean,
): AiRoute | null {
  if (!route) return null;
  if (runnable(route.primary)) return route;
  if (route.fallback && runnable(route.fallback))
    return {
      primary: route.fallback,
      model_id: route.fallback_model_id ?? route.model_id,
      region: route.region,
    };
  return null;
}

/**
 * Routing (prompt 09 section 7): `ai.routes` names the primary and optional fallback adapter per
 * capability; `ai.providers` says which adapters may run. Only adapters registered here exist: in
 * MB-8 that is `fake` (OD-02 and OD-03 unsigned, D-MB8-01).
 */
export interface ResolvedRoute {
  primary: AiProvider;
  fallback?: AiProvider;
  modelId: string;
  /** ARD 03B: the fallback's model (`AiRoute.fallback_model_id`, else `model_id`). */
  fallbackModelId?: string;
  region: string;
}

/**
 * ARD 03B (D-ARD-09): capabilities that send member photos. An adapter whose terms allow training
 * on inputs (`features.trains_on_inputs`) is never resolved for these.
 */
export const PHOTO_CAPABILITIES: ReadonlySet<AiCapability> = new Set<AiCapability>([
  'room_redesign',
  'room_edit',
  'room_segment',
  'room_analysis',
  'reference_analysis',
  // G-11: outpaint, enhance and upscale send the member's picture too.
  'image_outpaint',
  'image_enhance',
  'image_upscale',
]);

/** Whether an adapter with these features may serve a capability (member photos never go to training). */
export function featuresAllow(
  features: { trains_on_inputs: boolean } | undefined,
  capability: AiCapability,
): boolean {
  return !(features?.trains_on_inputs && PHOTO_CAPABILITIES.has(capability));
}

export class AiRegistry {
  private readonly adapters = new Map<string, AiProvider>();

  constructor(adapters: AiProvider[]) {
    for (const a of adapters) this.adapters.set(a.name, a);
  }

  names(): string[] {
    return [...this.adapters.keys()];
  }

  /**
   * G-25 gap: the console's provider check. Each adapter's own `health()` looks a model up (no
   * prompt, no member data, no tokens). Null for a name that is not registered here.
   */
  async health(name: string): Promise<{ ok: boolean; latency_ms: number } | null> {
    const a = this.adapters.get(name);
    return a ? a.health() : null;
  }

  /** Throws `AiProviderError('refused', 'no_adapter')` when the route or its adapter is missing or disabled. */
  resolve(
    capability: AiCapability,
    routes: AiRoutesSetting,
    providers: AiProvidersSetting,
  ): ResolvedRoute {
    const route = routes[capability];
    if (!route) throw new AiProviderError('refused', 'no_route');
    const pick = (name: string | undefined): AiProvider | undefined => {
      if (!name) return undefined;
      if (!providers[name]?.enabled) return undefined;
      const a = this.adapters.get(name);
      // ARD 03B: an adapter that may train on inputs never receives member photos.
      return a && featuresAllow(a.features, capability) ? a : undefined;
    };
    const primary = pick(route.primary);
    const fallback = pick(route.fallback);
    // LIVE-02: a set-up fallback serves when the primary cannot run (with the fallback's model).
    if (!primary) {
      if (!fallback) throw new AiProviderError('refused', 'no_adapter');
      return {
        primary: fallback,
        modelId: route.fallback_model_id ?? route.model_id,
        region: route.region,
      };
    }
    return {
      primary,
      ...(fallback ? { fallback, fallbackModelId: route.fallback_model_id ?? route.model_id } : {}),
      modelId: route.model_id,
      region: route.region,
    };
  }
}

/** Regions that keep processing inside India (21/05 section 9). Anything else sets `data_left_india`. */
const IN_INDIA = new Set(['asia-south1', 'ap-south-1', 'local']);

export function dataLeavesIndia(region: string): boolean {
  return !IN_INDIA.has(region);
}
