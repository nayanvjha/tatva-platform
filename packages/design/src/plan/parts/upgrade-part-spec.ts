import type { PartSpec, PlanScene } from '@tatva/contracts';

/**
 * AHS-P02.2: part spec versions. `part-spec-1` is the only version, so this is the identity and
 * returns the same object. A later `part-spec-2` adds a pure, lossless branch here; `upgradePlan`
 * already routes every plan-2 through `upgradePlanPartSpecs`.
 */
export function upgradePartSpec(spec: PartSpec): PartSpec {
  // `part-spec-1`: nothing to do.
  return spec;
}

/**
 * Every furniture part spec of a plan-2 upgraded. Returns the same plan object when nothing
 * changed, so plans without a spec (every plan today) come back untouched, byte for byte.
 */
export function upgradePlanPartSpecs(scene: PlanScene): PlanScene {
  let changed = false;
  const furniture = scene.furniture.map((f) => {
    if (!f.part_spec) return f;
    const next = upgradePartSpec(f.part_spec);
    if (next === f.part_spec) return f;
    changed = true;
    return { ...f, part_spec: next };
  });
  return changed ? { ...scene, furniture } : scene;
}
