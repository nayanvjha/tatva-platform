import { SpatialExplainResult } from '@tatva/contracts';
import { memberFetch } from '@/lib/member-api';

/**
 * SI-008 (client): ask the server to explain one Spatial finding of an account plan in plain words.
 * The server recomputes the finding from the stored plan and answers the engine's own explanation,
 * reworded by a model only when `spatial_explain` is on (the finding itself is always the engine's).
 * Null when it could not be reached; the panel then keeps showing the engine's reason.
 */
export async function explainSpatialFindingRemote(
  planId: string,
  findingId: string,
  fetcher?: typeof fetch,
): Promise<SpatialExplainResult | null> {
  const r = await memberFetch(
    `/plans/${encodeURIComponent(planId)}/spatial-explain`,
    SpatialExplainResult,
    { method: 'POST', body: { findingId } },
    fetcher,
  );
  return r.ok ? r.data : null;
}
