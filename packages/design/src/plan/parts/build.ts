import {
  PART_SPEC_SCHEMA,
  type PartCheckFinding,
  PartSpec,
  type PartSpecParams,
  partSpecUnionMm,
} from '@tatva/contracts';
import { PartSpecError, finding } from './errors';
import type { FamilyGenerator } from './families/types';
import { containmentFindings } from './hierarchy';

/** Throws the error findings as one `PartSpecError` (the first error's rule). */
export function refusePart(findings: readonly PartCheckFinding[]): never {
  const first = findings.find((x) => x.severity === 'error')!;
  throw new PartSpecError(
    first.rule,
    findings
      .filter((x) => x.severity === 'error')
      .map((x) => x.message)
      .join('; '),
    /^([a-z_]+) /.exec(first.message)?.[1] ?? null,
    findings,
  );
}

/**
 * Builds and checks a spec with one generator; refuses with the findings when any is an error.
 * `finishes` carries per-part overrides by id (AHS-P03.1); PS-14 runs on the result.
 */
export function buildWithGenerator(
  gen: FamilyGenerator,
  params: PartSpecParams,
  finishes: ReadonlyMap<string, string | null> = new Map(),
): { spec: PartSpec; warnings: PartCheckFinding[] } {
  const { params: resolved, findings } = gen.resolve(params);
  if (!resolved) refusePart(findings);
  const parts = gen
    .parts(resolved)
    .map((p) => ({ ...p, finish_id: finishes.get(p.id) ?? p.finish_id }));
  // The envelope is the union of the part boxes, computed once, by the contract's own rule.
  const u = partSpecUnionMm(parts);
  const draft = {
    schema: PART_SPEC_SCHEMA,
    family: gen.family,
    family_version: gen.version,
    params,
    parts,
    envelope: u ? [u.max[0], u.max[1], u.max[2]] : [1, 1, 1],
  };
  const parsed = PartSpec.safeParse(draft);
  if (!parsed.success)
    refusePart(
      parsed.error.issues.map((i) =>
        finding(/^PS-\d\d/.exec(i.message)?.[0] ?? 'PS-01', i.message),
      ),
    );
  const contained = containmentFindings(parsed.data, gen);
  if (contained.some((x) => x.severity === 'error')) refusePart(contained);
  return {
    spec: parsed.data,
    warnings: [...findings.filter((x) => x.severity === 'warning'), ...contained],
  };
}

/**
 * AHS-P03.1: regenerates a spec after a params change. Per-part overrides (`finish_id`) move from
 * the old spec to the new one by part id; a part that disappears takes its override with it, and
 * that is reported as a PS-15 warning, never silently. `params` are merged over the stored ones.
 */
export function regenerate(
  spec: PartSpec,
  params: PartSpecParams,
  gen: FamilyGenerator,
): { spec: PartSpec; warnings: PartCheckFinding[]; dropped: PartCheckFinding[] } {
  const finishes = new Map(spec.parts.map((p) => [p.id, p.finish_id]));
  const built = buildWithGenerator(gen, { ...spec.params, ...params }, finishes);
  const kept = new Set(built.spec.parts.map((p) => p.id));
  const dropped = spec.parts
    .filter((p) => !kept.has(p.id) && p.finish_id !== null)
    .map((p) =>
      finding(
        'PS-15',
        `part ${p.id} is no longer in the piece, so its finish ${p.finish_id} is dropped`,
        'warning',
        p.id,
      ),
    );
  return { ...built, dropped };
}
