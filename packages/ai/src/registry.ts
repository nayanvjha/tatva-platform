import {
  AiProviderError,
  type AiCapability,
  type AiProvider,
  type AiProvidersSetting,
  type AiRoutesSetting,
} from '@tatva/contracts';

/**
 * Routing (prompt 09 section 7): `ai.routes` names the primary and optional fallback adapter per
 * capability; `ai.providers` says which adapters may run. Only adapters registered here exist: in
 * MB-8 that is `fake` (OD-02 and OD-03 unsigned, D-MB8-01).
 */
export interface ResolvedRoute {
  primary: AiProvider;
  fallback?: AiProvider;
  modelId: string;
  region: string;
}

export class AiRegistry {
  private readonly adapters = new Map<string, AiProvider>();

  constructor(adapters: AiProvider[]) {
    for (const a of adapters) this.adapters.set(a.name, a);
  }

  names(): string[] {
    return [...this.adapters.keys()];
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
      return this.adapters.get(name);
    };
    const primary = pick(route.primary);
    if (!primary) throw new AiProviderError('refused', 'no_adapter');
    const fallback = pick(route.fallback);
    return {
      primary,
      ...(fallback ? { fallback } : {}),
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
