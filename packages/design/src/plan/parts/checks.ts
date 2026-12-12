import {
  type GeometryBBoxMm,
  type InspectionReport,
  type PartCheckFinding,
  type PartCheckReport,
  type PartCheckStatus,
  type PartFinding,
  type PartSpec,
  type PartSpecPart,
  type PlanFinding,
  type PlanScene,
  partBoxMm,
} from '@tatva/contracts';
import { validatePlan } from '../validate';
import { PART_FAMILIES } from './commands';
import { compilePart } from './compile';
import { type AssemblySkip, assemblyFindings, frontSwingFindings } from './assembly-checks';
import { assemblyMeetings, partPairKey } from './contacts';
import type { PartSpecError } from './errors';
import { containmentFindings } from './hierarchy';
import { profileVolumeMm3 } from './profiles';

/**
 * AHS-P02.8: the part checks (doc 20 layers 1 to 3) as one pure function, `partChecks`. Layer 1 is
 * the spec rules (the family's own `resolve`, the compiler's PS-06 to PS-10 and the contract
 * rules, PS-14 containment); layer 2 reads the executor inspection of a built preview (G-02 to
 * G-09); layer 3 is the plan's own checks on the piece (`validatePlan`, whose furniture findings
 * use `clearanceZones` on the piece's size, which is the spec envelope) and PART-PLAN-01, which
 * checks that size against the envelope.
 *
 * Every tolerance is a proposal from doc 20 section 8b, not a calibrated gate (D-AHS-10, AHS-P04.7
 * and AHS-P10.1 calibrate them). A report that passes never says a piece is strong, stable,
 * buildable or safe (P5): the label stays "Geometry preview, not manufacturing-ready".
 * `runEngineeringChecks` is not run here: it reads a design project's room, not a plan, and its
 * shelf span review is already a layer 1 warning in the shelf families.
 */

/**
 * `part-checks-2` (AHS-P04.6): adds the assembly rules AS-01 to AS-08 (`assembly-checks.ts`); the
 * preview's G-06 to G-08 no longer repeat a pair or part AS already reported.
 */
export const PART_CHECKS_VERSION = 'part-checks-2';

/** Doc 20 section 8b, all proposed (D-AHS-10). */
export const PART_CHECK_TOLERANCES = {
  /** G-03: per bbox face, mm. */
  bbox_mm: 0.01,
  /** G-04: envelope, mm. */
  envelope_mm: 0.01,
  /** G-04: merge scale, |scale - 1|. */
  scale: 1e-6,
  /** G-05: relative volume on planar parts. */
  volume_rel: 1e-9,
  /** G-06: unintended intersection, mm³. */
  intersection_mm3: 1,
  /** G-07: declared contact gap, mm. */
  contact_gap_mm: 0.5,
  /** G-09: faces per part. */
  faces: 20_000,
} as const;

const SOURCE_L1 = 'AHS doc 20 section 2';
const SOURCE_L2 = 'AHS doc 20 section 3 (proposed tolerance)';
const SOURCE_L3 = 'AHS doc 20 section 4';

type Draft = Omit<PartFinding, 'id' | 'other_part_id' | 'measured' | 'allowed' | 'unit'> &
  Partial<Pick<PartFinding, 'other_part_id' | 'measured' | 'allowed' | 'unit'>>;

/** Gives each finding a stable id: rule, piece, parts, and an ordinal when the same id repeats. */
function withIds(drafts: readonly Draft[]): PartFinding[] {
  const seen = new Map<string, number>();
  return drafts.map((d) => {
    const base = [d.rule_id, d.object_id, d.part_id ?? '-', d.other_part_id ?? '']
      .filter((x, i) => i < 3 || x)
      .join(':')
      .replace(/[^A-Za-z0-9_.:-]/g, '_')
      .slice(0, 150);
    const n = (seen.get(base) ?? 0) + 1;
    seen.set(base, n);
    return {
      id: n === 1 ? base : `${base}:${n}`,
      rule_id: d.rule_id.slice(0, 40),
      layer: d.layer,
      severity: d.severity,
      object_id: d.object_id,
      part_id: d.part_id,
      other_part_id: d.other_part_id ?? null,
      measured: d.measured ?? null,
      allowed: d.allowed ?? null,
      unit: d.unit ?? null,
      basis: d.basis,
      source: d.source,
      message: d.message.slice(0, 200),
    };
  });
}

const RULE_ID_RE = /^[A-Za-z0-9_.-]{1,40}$/;

/** A compiler or family finding as a layer 1 part finding. */
function fromSpecFinding(objectId: string, f: PartCheckFinding): Draft {
  return {
    rule_id: RULE_ID_RE.test(f.rule) ? f.rule : 'PS-01',
    layer: 1,
    severity: f.severity,
    object_id: objectId,
    part_id: f.part_id,
    basis: f.rule === 'PS-10' || f.rule === 'PS-12' ? 'assumption' : 'geometric',
    source: SOURCE_L1,
    message: f.message,
  };
}

/**
 * Layer 1 for one stored spec: the family's `resolve` on its params (PS-01, PS-03, PS-12, G-12),
 * the compiler (the contract rules and PS-06 to PS-10) and PS-14 containment. A finding repeated by
 * two of them is kept once.
 */
export function specRuleFindings(objectId: string, spec: PartSpec): PartFinding[] {
  const out: PartCheckFinding[] = [];
  const gen = PART_FAMILIES.get(spec.family);
  if (!gen)
    out.push({
      rule: 'PS-01',
      severity: 'error',
      part_id: null,
      message: `family ${spec.family} has no generator`,
    });
  else {
    out.push(...gen.resolve(spec.params).findings);
    out.push(...containmentFindings(spec, gen));
  }
  out.push(...compilePart({ kind: 'spec', spec }, 'manifold').findings);
  const seen = new Set<string>();
  const kept = out.filter((f) => {
    const k = `${f.rule} ${f.part_id ?? ''} ${f.message}`;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  return withIds(kept.map((f) => fromSpecFinding(objectId, f)));
}

/**
 * The layer 1 findings of a refused part command (the error `applyPartCommand` threw), for the
 * repair loop: the same shape as `specRuleFindings`.
 */
export function refusalFindings(objectId: string, err: PartSpecError): PartFinding[] {
  const list: PartCheckFinding[] = err.findings.length
    ? [...err.findings]
    : [{ rule: err.rule, severity: 'error', part_id: null, message: err.message }];
  return withIds(list.map((f) => fromSpecFinding(objectId, f)));
}

/** The boxes the compiler promises (frame L, mm), the same as the job's `expected`. */
export function expectedBoxes(spec: PartSpec): Map<string, GeometryBBoxMm> {
  const out = new Map<string, GeometryBBoxMm>();
  for (const p of spec.parts) {
    const b = partBoxMm(p);
    if (b) out.set(p.id, [b.min, b.max]);
  }
  return out;
}

const vol = (s: readonly number[]) => s[0]! * s[1]! * s[2]!;

/**
 * G-05: the analytic volume of a planar part, a box with cut boxes that do not overlap each other
 * (mm³), or null when the part has another op (a cylinder, a tube, a bevel, an array), whose
 * volume is not planar. Quarter turns do not change a volume. AHS-P09.4: a part that is one
 * `sweep` or one `revolve` has the exact volume of the faceted solid (`profileVolumeMm3`).
 */
export function analyticVolume(part: PartSpecPart): number | null {
  const [first, ...rest] = part.ops;
  // AHS-P09.4: one sweep or one revolve, from the profile and the path (`profiles.ts`).
  if (first?.op === 'sweep' || first?.op === 'revolve') return profileVolumeMm3(part);
  if (first?.op !== 'box') return null;
  if (rest.some((o) => o.op !== 'cut_box')) return null;
  const size = first.size;
  const cuts = rest.flatMap((o) => {
    if (o.op !== 'cut_box') return [];
    const lo = [0, 1, 2].map((i) => Math.max(0, o.at[i]!));
    const hi = [0, 1, 2].map((i) => Math.min(size[i]!, o.at[i]! + o.size[i]!));
    if (lo.some((v, i) => v >= hi[i]!)) return [];
    return [[lo, hi] as const];
  });
  for (let i = 0; i < cuts.length; i++)
    for (let j = i + 1; j < cuts.length; j++) {
      const [a0, a1] = cuts[i]!;
      const [b0, b1] = cuts[j]!;
      if ([0, 1, 2].every((k) => a0[k]! < b1[k]! && b0[k]! < a1[k]!)) return null;
    }
  return vol(size) - cuts.reduce((t, [lo, hi]) => t + vol(hi.map((v, i) => v - lo[i]!)), 0);
}

function unionOf(boxes: Iterable<GeometryBBoxMm>): GeometryBBoxMm | null {
  let u: GeometryBBoxMm | null = null;
  for (const b of boxes)
    u = u
      ? [
          [0, 1, 2].map((i) => Math.min(u![0][i]!, b[0][i]!)) as [number, number, number],
          [0, 1, 2].map((i) => Math.max(u![1][i]!, b[1][i]!)) as [number, number, number],
        ]
      : [[...b[0]], [...b[1]]];
  return u;
}

const maxFaceDeviation = (a: GeometryBBoxMm, b: GeometryBBoxMm) =>
  Math.max(...[0, 1].flatMap((k) => [0, 1, 2].map((i) => Math.abs(a[k]![i]! - b[k]![i]!))));

/**
 * Layer 2 (doc 20 section 3) on one inspection of one spec: G-02 to G-09. G-06 and G-07 run on the
 * separate parts' boxes, never on a union, so an edge-only join is a G-07 finding even when the
 * executor calls every part watertight (NOTES item 7). The `ts-box` fallback draws plain boxes,
 * so G-05 is not checked on its report. Sculta lint codes are never read.
 */
export function inspectionFindings(
  objectId: string,
  spec: PartSpec,
  inspection: InspectionReport,
  skip?: AssemblySkip,
): PartFinding[] {
  const T = PART_CHECK_TOLERANCES;
  const d: Draft[] = [];
  const add = (x: Omit<Draft, 'layer' | 'object_id' | 'basis' | 'source'>) =>
    d.push({ ...x, layer: 2, object_id: objectId, basis: 'geometric', source: SOURCE_L2 });
  const expected = expectedBoxes(spec);
  const got = new Map(inspection.parts.map((p) => [p.part_id, p]));
  const byId = new Map(spec.parts.map((p) => [p.id, p]));

  for (const p of inspection.parts) {
    // G-02: closed and manifold, per part.
    if (!p.watertight || p.non_manifold_edges > 0 || p.boundary_edges > 0)
      add({
        rule_id: 'G-02',
        severity: 'error',
        part_id: p.part_id,
        measured: p.non_manifold_edges + p.boundary_edges,
        allowed: 0,
        unit: 'count',
        message: `${p.part_id} is not a closed solid (${p.non_manifold_edges} non-manifold and ${p.boundary_edges} open edges)`,
      });
    // G-09: faces per part.
    if (p.faces > T.faces)
      add({
        rule_id: 'G-09',
        severity: 'error',
        part_id: p.part_id,
        measured: p.faces,
        allowed: T.faces,
        unit: 'count',
        message: `${p.part_id} has ${p.faces} faces, over the ${T.faces} limit`,
      });
    if (!expected.has(p.part_id))
      add({
        rule_id: 'G-03',
        severity: 'error',
        part_id: p.part_id,
        message: `${p.part_id} is in the preview but not in the spec`,
      });
  }

  // G-03: every promised part, at its promised box.
  for (const [id, box] of expected) {
    const p = got.get(id);
    if (!p) {
      add({
        rule_id: 'G-03',
        severity: 'error',
        part_id: id,
        message: `${id} is missing from the preview`,
      });
      continue;
    }
    const dev = maxFaceDeviation(p.bbox_mm, box);
    if (dev > T.bbox_mm)
      add({
        rule_id: 'G-03',
        severity: 'error',
        part_id: id,
        measured: dev,
        allowed: T.bbox_mm,
        unit: 'mm',
        message: `${id} is ${round(dev)} mm away from its spec box`,
      });
    // G-05: planar volume against the analytic value.
    const part = byId.get(id);
    const analytic = part && inspection.executor_id !== 'ts-box' ? analyticVolume(part) : null;
    if (analytic !== null && analytic > 0) {
      const rel = Math.abs(p.volume_mm3 - analytic) / analytic;
      if (rel > T.volume_rel)
        add({
          rule_id: 'G-05',
          severity: 'error',
          part_id: id,
          measured: rel,
          allowed: T.volume_rel,
          unit: 'ratio',
          message: `${id} volume differs from the analytic volume by a ratio of ${rel.toExponential(2)}`,
        });
    }
  }

  // G-04: the envelope, and the scale a merge would apply (must be 1).
  const promised = unionOf(expected.values());
  const env = inspection.envelope_mm;
  if (promised && env) {
    const dev = maxFaceDeviation(env, promised);
    if (dev > T.envelope_mm)
      add({
        rule_id: 'G-04',
        severity: 'error',
        part_id: null,
        measured: dev,
        allowed: T.envelope_mm,
        unit: 'mm',
        message: `the preview's outer box is ${round(dev)} mm away from the spec envelope`,
      });
    const scale = Math.max(
      ...[0, 1, 2].map((i) => Math.abs((env[1][i]! - env[0][i]!) / spec.envelope[i]! - 1)),
    );
    if (scale > T.scale)
      add({
        rule_id: 'G-04',
        severity: 'error',
        part_id: null,
        measured: 1 + scale,
        allowed: 1,
        unit: 'ratio',
        message: `fitting the preview to the plan would scale it by ${(1 + scale).toFixed(6)}, not 1`,
      });
  } else if (promised && !env)
    add({
      rule_id: 'G-04',
      severity: 'error',
      part_id: null,
      message: 'the preview has no outer box',
    });

  // G-06, G-07, G-08 on the inspected boxes of separate parts (the routine AS-01 to AS-03 use on
  // the spec's own boxes). A pair or part layer 1 already reported (`skip`) is not reported twice.
  const boxes = inspection.parts.map((p) => [p.part_id, p.bbox_mm] as const);
  const roles = new Map(spec.parts.map((p) => [p.id, p.role as string]));
  const root = spec.parts.find((p) => (p.parent ?? null) === null)?.id;
  const m = assemblyMeetings(
    boxes,
    PART_FAMILIES.get(spec.family)?.joins,
    roles,
    root && got.has(root) ? root : undefined,
    T,
  );
  const skipped = (a: string, b: string) =>
    !!skip && (skip.pairs.has(partPairKey(a, b)) || skip.parts.has(a) || skip.parts.has(b));
  for (const o of m.overlaps)
    if (!skipped(o.a, o.b))
      add({
        rule_id: 'G-06',
        severity: 'error',
        part_id: o.a,
        other_part_id: o.b,
        measured: o.mm3,
        allowed: T.intersection_mm3,
        unit: 'mm3',
        message: `${o.a} and ${o.b} overlap by ${round(o.mm3)} mm³`,
      });
  for (const c of m.contacts)
    if (!skipped(c.a, c.b))
      add({
        rule_id: 'G-07',
        severity: c.load_path ? 'error' : 'warning',
        part_id: c.a,
        other_part_id: c.b,
        measured: c.gap_mm,
        allowed: T.contact_gap_mm,
        unit: 'mm',
        message: c.edge_only
          ? `${c.a} meets ${c.b} only along an edge or a corner, not a face`
          : `${c.a} should rest on ${c.b} but is ${round(c.gap_mm)} mm away`,
      });
  for (const id of m.floating)
    if (!skip?.parts.has(id))
      add({
        rule_id: 'G-08',
        severity: 'warning',
        part_id: id,
        message: `${id} does not touch the rest of the piece`,
      });
  return withIds(d);
}

const round = (v: number) => Math.round(v * 1000) / 1000;

/** Layer 3 rule ids that are about clearances (recorded under `part.room_clearance`), AS-08 too. */
export const CLEARANCE_RULE_RE = /^(PL-FURN-|AS-08$)/;

/**
 * Layer 3 on one piece: the plan findings that name it (from one `validatePlan` run the caller
 * passes, so a report over many pieces runs it once) and PART-PLAN-01, the piece's plan size against
 * its spec envelope (the size `clearanceZones` reads).
 */
export function planCheckFindings(
  scene: PlanScene,
  objectId: string,
  plan: readonly PlanFinding[] = validatePlan(scene),
): PartFinding[] {
  const d: Draft[] = plan
    .filter((f) => f.element_ids.includes(objectId) && RULE_ID_RE.test(f.rule_id))
    .map((f) => ({
      rule_id: f.rule_id,
      layer: 3 as const,
      severity: f.severity,
      object_id: objectId,
      part_id: null,
      basis: f.basis,
      source: f.source ? f.source.slice(0, 120) : SOURCE_L3,
      message: f.message || f.rule_id,
    }));
  const piece = scene.furniture.find((f) => f.id === objectId);
  const env = piece?.part_spec?.envelope;
  if (piece && env) {
    const size = [piece.size.width_mm, piece.size.depth_mm, piece.size.height_mm];
    const dev = Math.max(...size.map((v, i) => Math.abs(v - env[i]!)));
    if (dev > PART_CHECK_TOLERANCES.envelope_mm)
      d.push({
        rule_id: 'PART-PLAN-01',
        layer: 3,
        severity: 'error',
        object_id: objectId,
        part_id: null,
        measured: dev,
        allowed: PART_CHECK_TOLERANCES.envelope_mm,
        unit: 'mm',
        basis: 'geometric',
        source: SOURCE_L3,
        message: `the piece's size on the plan differs from its parts' outer size by ${round(dev)} mm`,
      });
  }
  return withIds(d);
}

export interface PartChecksInput {
  scene: PlanScene;
  objectIds: readonly string[];
  /** The executor inspection of each piece's current spec (a built preview), by object id. */
  inspections?: Readonly<Record<string, InspectionReport | null | undefined>>;
}

const statusOf = (f: readonly PartFinding[], complete: boolean): PartCheckStatus =>
  f.some((x) => x.severity === 'error') ? 'fail' : complete ? 'pass' : 'incomplete';

/**
 * `part_checks(scene, version, object_ids, inspection?)`: the report over the named pieces of one
 * plan version. A piece with a spec is `incomplete` until its inspection is given; a piece with no
 * spec has only layer 3. An unknown piece id is skipped (the API answers 404 first).
 */
export function partChecks(input: PartChecksInput): PartCheckReport {
  const plan = validatePlan(input.scene);
  const pieces: PartCheckReport['pieces'] = [];
  const findings: PartFinding[] = [];
  for (const objectId of input.objectIds) {
    const piece = input.scene.furniture.find((f) => f.id === objectId);
    if (!piece) continue;
    const spec = piece.part_spec;
    const inspection = input.inspections?.[objectId] ?? null;
    const layers: (1 | 2 | 3)[] = [];
    const own: PartFinding[] = [];
    if (spec) {
      layers.push(1);
      const rules = specRuleFindings(objectId, spec);
      own.push(...rules);
      // AHS-P04.6: the assembly checks on the spec's boxes (PS-14's parts are left to PS-14).
      const contained = new Set(
        rules.flatMap((f) => (f.rule_id === 'PS-14' && f.part_id ? [f.part_id] : [])),
      );
      const asm = assemblyFindings(objectId, spec, PART_CHECK_TOLERANCES, contained);
      own.push(...withIds(asm.drafts));
      // Layer 2 runs in full even after a layer 1 error: the approve gate reads it (the AHS-P04.6 prompt section
      // 17's "first error stops later layers" is not applied; AHS-P04.6 decision 3).
      if (inspection) {
        layers.push(2);
        own.push(...inspectionFindings(objectId, spec, inspection, asm.skip));
      }
    }
    layers.push(3);
    own.push(...planCheckFindings(input.scene, objectId, plan));
    own.push(...withIds(frontSwingFindings(input.scene, objectId)));
    pieces.push({ object_id: objectId, status: statusOf(own, !spec || !!inspection), layers });
    findings.push(...own);
  }
  const status: PartCheckStatus = pieces.some((p) => p.status === 'fail')
    ? 'fail'
    : pieces.some((p) => p.status === 'incomplete')
      ? 'incomplete'
      : 'pass';
  return {
    status,
    checks_version: PART_CHECKS_VERSION,
    pieces: pieces.slice(0, 20),
    findings: findings.slice(0, 500),
  };
}
