import { partBoxMm, type PartSpec, type PartSpecPart } from '@tatva/contracts';
import { PartSpecError } from './errors';
import type { FamilyGenerator, ParamDrive } from './families/types';

/** AHS-P03.2: the axes of a piece's local frame, as indexes into a box corner. */
export const AXIS_INDEX = { x: 0, y: 1, z: 2 } as const;
export type PartAxis = keyof typeof AXIS_INDEX;

/** A part's measure on one axis of the piece's local frame, from its generated box. */
export function partMeasure(
  part: PartSpecPart,
  axis: PartAxis,
  measure: ParamDrive['measure'],
): number | null {
  const b = partBoxMm(part);
  if (!b) return null;
  const i = AXIS_INDEX[axis];
  return measure === 'size' ? b.max[i] - b.min[i] : b.min[i];
}

/** The params a family declares as driving one part (any axis and measure, or the ones given). */
export function paramsDriving(
  gen: FamilyGenerator,
  partId: string,
  match: Partial<Pick<ParamDrive, 'axis' | 'measure'>> = {},
): string[] {
  return Object.entries(gen.drives ?? {})
    .filter(([, ds]) =>
      ds.some(
        (d) =>
          (match.axis === undefined || d.axis === match.axis) &&
          (match.measure === undefined || d.measure === match.measure) &&
          new RegExp(d.part_id_pattern).test(partId),
      ),
    )
    .map(([k]) => k);
}

/**
 * AHS-P03.2 `set_part_dimension` as a params edit. The part's size on `axis` is changed only
 * through the single param the family declares as driving that part, axis and size (doc 19
 * rule 5: the spec never drifts from its generator). None or several is refused with
 * `part.no_driving_param`. Returns null when the part already has that size (nothing to do).
 *
 * Every declared size drive in `table@1` moves the size one for one, so the new param is the
 * current resolved value plus the change asked for; the caller regenerates and refuses with
 * `part.dimension_unreachable` if the generator did not produce exactly `value_mm`.
 */
export function partDimensionEdit(
  spec: PartSpec,
  gen: FamilyGenerator,
  partId: string,
  axis: PartAxis,
  valueMm: number,
): { param: string; value: number } | null {
  const part = spec.parts.find((p) => p.id === partId);
  if (!part) throw new PartSpecError('PS-02', `This piece has no part ${partId}.`, 'part_id');
  const drivers = paramsDriving(gen, partId, { axis, measure: 'size' });
  if (drivers.length !== 1)
    throw new PartSpecError(
      'part.no_driving_param',
      drivers.length
        ? `The ${axis} size of ${partId} follows ${drivers.join(' and ')}; change one of those instead.`
        : `The ${axis} size of ${partId} is not set by any one measurement of this piece.`,
      'axis',
    );
  const param = drivers[0]!;
  const now = partMeasure(part, axis, 'size');
  if (now === null)
    throw new PartSpecError('part.no_driving_param', `${partId} has no solid to size.`, 'axis');
  if (now === valueMm) return null;
  const { params } = gen.resolve(spec.params);
  const current = params?.[param];
  if (typeof current !== 'number')
    throw new PartSpecError('part.no_driving_param', `${param} has no value to change.`, 'axis');
  return { param, value: current + (valueMm - now) };
}
