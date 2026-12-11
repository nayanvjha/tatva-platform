import type { GeometryJobInput } from '@tatva/contracts';
import { canonicalJson } from '../../generate-v2/rng';
import { engineName } from '../name-map';
import { COMPILER_VERSION } from '../spec-hash';

export const TS_BOX_FORMAT = 'tatva-ts-box@1';

/**
 * AHS-P02.3 back end for the `ts-box` fallback executor (AHS-P02.1). That executor draws one
 * true-size box per part from `job.expected` and ignores booleans and bevels, so its program is
 * only the part list with each box in frame L. Kept so the fallback runs the same job shape.
 */
export function emitTsBox(
  expected: GeometryJobInput['expected'],
  order: readonly string[],
): string {
  return canonicalJson({
    format: TS_BOX_FORMAT,
    compiler: COMPILER_VERSION,
    units: 'mm',
    frame: 'L',
    parts: order.map((id) => ({ name: engineName(id), box: expected[id] })),
  });
}
