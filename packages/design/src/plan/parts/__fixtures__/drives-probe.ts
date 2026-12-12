import type { PartSpec, PartSpecParams } from '@tatva/contracts';
import { buildWithGenerator } from '../build';
import { type PartAxis, partMeasure } from '../dimension';
import type { FamilyGenerator, ParamDrive } from '../families/types';
import { isPartOpKey } from '../part-ops';

/**
 * AHS-P04.4 test helper: checks a family's `drives` both ways, as `dimension.test.ts` does for
 * `table@1`. For each key and each probe step, the param moves by the step from its resolved
 * value; on the parts present before and after, nothing undeclared may move, and every declared
 * measure must move for at least one step. Returns the problems found (empty when it holds).
 */
const AXES: PartAxis[] = ['x', 'y', 'z'];
const MEASURES: ParamDrive['measure'][] = ['size', 'position'];

function moved(a: PartSpec, b: PartSpec): Set<string> {
  const out = new Set<string>();
  for (const p of a.parts) {
    const q = b.parts.find((x) => x.id === p.id);
    if (!q) continue;
    for (const axis of AXES)
      for (const m of MEASURES)
        if (partMeasure(p, axis, m) !== partMeasure(q, axis, m)) out.add(`${p.id}.${axis}.${m}`);
  }
  return out;
}

function declared(gen: FamilyGenerator, a: PartSpec, b: PartSpec, param: string): Set<string> {
  const ids = a.parts.map((p) => p.id).filter((id) => b.parts.some((q) => q.id === id));
  const out = new Set<string>();
  for (const d of gen.drives?.[param] ?? [])
    for (const id of ids)
      if (new RegExp(d.part_id_pattern).test(id)) out.add(`${id}.${d.axis}.${d.measure}`);
  return out;
}

export function drivesProblems(
  gen: FamilyGenerator,
  base: PartSpecParams,
  steps: Readonly<Record<string, readonly number[]>>,
): string[] {
  const problems: string[] = [];
  const resolved = gen.resolve(base).params!;
  const before = buildWithGenerator(gen, base).spec;
  // AHS-P05.6: the modelling operations move many parts by design; they drive no part size.
  for (const key of gen.keys.filter((k) => !isPartOpKey(k))) {
    if (!gen.drives?.[key]) {
      problems.push(`${key} declares no drives`);
      continue;
    }
    const seen = new Set<string>();
    let want = new Set<string>();
    for (const step of steps[key] ?? []) {
      const value = (typeof resolved[key] === 'number' ? resolved[key] : 0) + step;
      const after = buildWithGenerator(gen, { ...base, [key]: value }).spec;
      const m = moved(before, after);
      m.forEach((x) => seen.add(x));
      want = new Set([...want, ...declared(gen, before, after, key)]);
      for (const x of m)
        if (!declared(gen, before, after, key).has(x))
          problems.push(`${key} +${step} moves ${x}, which it does not declare`);
    }
    for (const x of want)
      if (!seen.has(x)) problems.push(`${key} declares ${x}, which never moves`);
  }
  return problems;
}
