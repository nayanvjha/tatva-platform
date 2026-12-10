import type { VariantModel } from '@tatva/contracts';
import { modelPlacement, type ModelBounds, type ModelPlacement } from '@tatva/design';

export { planVariantIds } from '@tatva/design';
import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { MODEL_COPY } from './variant-models';

export {
  MODEL_COPY,
  NO_VARIANT_MODELS,
  readVariantModels,
  type VariantModels,
} from './variant-models';

/**
 * Scenario 2 W2.09: real 3D models of catalogue variants in the plan's 3D view. The box of every
 * piece is drawn first; a usable model (published, validated, right in force, within the size
 * tolerance: the server decides) is loaded and swapped in. Anything that fails keeps the box and
 * says why. Models are cached by asset id (links expire in five minutes, the asset does not), and
 * cached geometry is never disposed with a scene rebuild.
 */

/** Real models drawn per room before the rest stay boxes (ESTIMATES, to tune on the phone). */
export const MODELS_PER_ROOM = 8;
export const MODELS_PER_ROOM_LOW_END = 3;
/** A model that has not loaded by then stays a box. */
export const MODEL_TIMEOUT_MS = 15_000;

/**
 * Which pieces may show a real model: those with a model, in plan order, at most `perRoom` per
 * room (a piece outside every room counts against its own "room" of null).
 */
export function withinBudget(
  pieces: readonly { id: string; variant: string | null; room: string | null }[],
  models: ReadonlyMap<string, unknown>,
  perRoom: number,
): { shown: Set<string>; over: Set<string> } {
  const used = new Map<string | null, number>();
  const shown = new Set<string>();
  const over = new Set<string>();
  for (const p of pieces) {
    if (!p.variant || !models.has(p.variant)) continue;
    const n = used.get(p.room) ?? 0;
    if (n >= perRoom) {
      over.add(p.id);
      continue;
    }
    used.set(p.room, n + 1);
    shown.add(p.id);
  }
  return { shown, over };
}

const cache = new Map<string, Promise<THREE.Object3D>>();

/** Loads a model once per asset id (with a timeout); rejects with 'timeout' or 'failed'. */
export function loadModel(
  m: Pick<VariantModel, 'asset_id' | 'url'>,
  timeoutMs = MODEL_TIMEOUT_MS,
  loader: { loadAsync: (url: string) => Promise<{ scene: THREE.Object3D }> } = new GLTFLoader(),
): Promise<THREE.Object3D> {
  let p = cache.get(m.asset_id);
  if (!p) {
    p = new Promise<THREE.Object3D>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
      loader.loadAsync(m.url).then(
        (g) => {
          clearTimeout(timer);
          resolve(g.scene);
        },
        () => {
          clearTimeout(timer);
          reject(new Error('failed'));
        },
      );
    });
    // A failure is not cached, so a later open tries again with a fresh link.
    p.catch(() => cache.delete(m.asset_id));
    cache.set(m.asset_id, p);
  }
  return p;
}

/** For tests: forget the loaded models. */
export function resetModelCache(): void {
  cache.clear();
}

/** The reason words for a failed load. */
export function failWords(err: unknown): string {
  return err instanceof Error && err.message === 'timeout' ? MODEL_COPY.timeout : MODEL_COPY.failed;
}

/** The model's own box (its file units), from the loaded scene. */
export function boundsOf(obj: THREE.Object3D): ModelBounds {
  const b = new THREE.Box3().setFromObject(obj);
  return {
    min: { x: b.min.x, y: b.min.y, z: b.min.z },
    max: { x: b.max.x, y: b.max.y, z: b.max.z },
  };
}

/** Applies a placement as an outer group (turn, then position) holding an inner one (offset and
 * scale), the same steps `placePoint` in @tatva/design checks. */
export function placed(model: THREE.Object3D, t: ModelPlacement): THREE.Group {
  const inner = new THREE.Group();
  inner.add(model);
  inner.position.set(t.offset.x * t.scale.x, t.offset.y * t.scale.y, t.offset.z * t.scale.z);
  inner.scale.set(t.scale.x, t.scale.y, t.scale.z);
  const outer = new THREE.Group();
  outer.add(inner);
  outer.rotation.y = t.rotation_y;
  outer.position.set(t.position.x, t.position.y, t.position.z);
  return outer;
}

/** A placed copy of a cached model for one piece (shared geometry and materials), or null. */
export function placeModel(
  template: THREE.Object3D,
  f: Parameters<typeof modelPlacement>[0],
): THREE.Group | null {
  const copy = template.clone(true);
  const t = modelPlacement(f, boundsOf(copy));
  if (!t) return null;
  copy.traverse((o) => {
    o.castShadow = true;
    o.receiveShadow = true;
  });
  return placed(copy, t);
}
