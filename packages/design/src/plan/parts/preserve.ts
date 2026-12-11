import type { PartSpec } from '@tatva/contracts';
import { partGeometryKey } from './spec-hash';

/**
 * The preserved part ids whose geometry differs between two specs, or that the new spec drops
 * (compile.py's preserve rule). Empty means every preserved part is unchanged.
 */
export function preserveViolations(
  before: PartSpec,
  after: PartSpec,
  preserve: readonly string[],
): string[] {
  const next = new Map(after.parts.map((p) => [p.id, partGeometryKey(p)]));
  return preserve.filter((id) => {
    const was = before.parts.find((p) => p.id === id);
    return !was || next.get(id) !== partGeometryKey(was);
  });
}
