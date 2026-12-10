import { type VariantModel, VariantModelList } from '@tatva/contracts';
import { memberFetch } from '../../../lib/member-api';

/**
 * MVP-T52: the parts of the real-model feature (Scenario 2 W2.09) that need no three.js: the words
 * and the one read of the plan's variant models. The catalogue panels read models through here, so
 * three.js stays in the 3D view's own bundle, loaded when the 3D view opens. furniture-models.ts
 * re-exports all of it.
 */

export const MODEL_COPY = {
  real: 'Real model',
  failed: '3D model could not load',
  timeout: '3D model took too long',
  budget: 'Shown as a box to keep 3D smooth on this device',
  sizeOff: '3D model does not match the listed size',
} as const;

export interface VariantModels {
  models: ReadonlyMap<string, VariantModel>;
  /** Variant id to the reason its model is not shown (size check). */
  refused: ReadonlyMap<string, string>;
}

export const NO_VARIANT_MODELS: VariantModels = { models: new Map(), refused: new Map() };

/** One read for the plan's variants (at most 50 at a time). A failed read means boxes only. */
export async function readVariantModels(
  ids: readonly string[],
  fetcher?: typeof fetch,
): Promise<VariantModels> {
  const models = new Map<string, VariantModel>();
  const refused = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 50) {
    const res = await memberFetch(
      `/catalogue/variants/models?ids=${ids.slice(i, i + 50).join(',')}`,
      VariantModelList,
      {},
      fetcher,
    );
    if (!res.ok) continue;
    for (const m of res.data.data) models.set(m.variant_id, m);
    for (const r of res.data.refused) refused.set(r.variant_id, MODEL_COPY.sizeOff);
  }
  return { models, refused };
}
