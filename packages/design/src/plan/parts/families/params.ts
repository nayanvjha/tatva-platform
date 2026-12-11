import type { PartCheckFinding, PartSpecParams } from '@tatva/contracts';
import { finding } from '../errors';
import type { FrontSwing, ParamDef } from './types';

/**
 * AHS-P04.1: the shared first step of a family's `resolve` from its `ParamDef` list (doc 21
 * section 2). Unknown keys and non-integer lengths or counts are PS-01; a word outside
 * `choices` is PS-01; a value outside `min`/`max` is PS-03 (refused); a value outside the
 * `advised` range is a PS-12 warning naming its rule. Defaults fill what is not given.
 */
export function resolveDefs(
  family: string,
  defs: readonly ParamDef[],
  raw: PartSpecParams,
): { values: Record<string, number | string>; findings: PartCheckFinding[] } {
  const f: PartCheckFinding[] = [];
  const byKey = new Map(defs.map((d) => [d.key, d]));
  const values: Record<string, number | string> = {};
  for (const d of defs) if (d.default !== null) values[d.key] = d.default;
  for (const [k, v] of Object.entries(raw)) {
    const d = byKey.get(k);
    if (!d) {
      f.push(finding('PS-01', `${k} is not a ${family} parameter`));
      continue;
    }
    if (d.unit === 'choice') {
      if (typeof v !== 'string' || !(d.choices ?? []).includes(v))
        f.push(finding('PS-01', `${k} must be one of ${(d.choices ?? []).join(', ')}`));
      else values[k] = v;
      continue;
    }
    if (typeof v !== 'number' || !Number.isInteger(v)) {
      f.push(
        finding(
          'PS-01',
          d.unit === 'mm'
            ? `${k} must be a whole number of millimetres`
            : `${k} must be a whole number`,
        ),
      );
      continue;
    }
    if ((d.min !== null && v < d.min) || (d.max !== null && v > d.max))
      f.push(
        finding(
          'PS-03',
          `${k} ${v}${d.unit === 'mm' ? ' mm' : ''} is outside ${d.min ?? 'any'} to ${d.max ?? 'any'}${d.unit === 'mm' ? ' mm' : ''}`,
        ),
      );
    values[k] = v;
  }
  for (const d of defs)
    if (values[d.key] === undefined) f.push(finding('PS-01', `${d.key} is required`));
  if (f.length) return { values, findings: f };
  for (const d of defs) {
    const a = d.advised;
    const v = values[d.key];
    if (!a || typeof v !== 'number') continue;
    if ((a.min !== null && v < a.min) || (a.max !== null && v > a.max))
      f.push(
        finding(
          'PS-12',
          `${d.key} ${v} mm is outside the ${d.basis === 'S' ? 'sourced' : 'assumed'} range ${a.min ?? 'any'} to ${a.max ?? 'any'} mm (${a.rule}); a professional should review it`,
          'warning',
        ),
      );
  }
  return { values, findings: f };
}

/**
 * Doc 21 section 8: chair pull-back is "to be sourced", so no room is added for it and the
 * person is told. A warning, never an error.
 */
export const pullBackNotSourced = (): PartCheckFinding =>
  finding(
    'PS-12',
    'chair pull-back is not sourced yet, so no room for it is added in front of this piece',
    'warning',
  );

export const noFrontSwing = (basis: string): FrontSwing => ({
  mm: 0,
  basis,
  findings: [pullBackNotSourced()],
});
