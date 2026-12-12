import type { PartCheckFinding, PartOp, PartSpecPart, ProfileOpKind } from '@tatva/contracts';
import { partOpBoxMm, partProfile, sweepLegBox, sweepLegs } from '@tatva/contracts';
import { canonicalJson } from '../../generate-v2/rng';
import { finding } from '../errors';
import { engineName } from '../name-map';
import { COMPILER_VERSION } from '../spec-hash';

/**
 * AHS-P02.3 back end for the chosen executor (D-AHS-02: Manifold, recorded 11 Dec 2026).
 *
 * Manifold is a library, not a language, so the program is a typed operation list as canonical
 * JSON (format `tatva-solid-ops@1`), which the AHS-P02.4 runner turns into Manifold calls. Every
 * number is an integer (millimetres, counts, 0 to 255 colour channels): no trigonometry runs
 * here, so the bytes are the same on every machine. A rounded top is sent as `rounded_box` with
 * its radius and the fixed `ARC_SEGS`; the runner builds the outline.
 *
 * Frame S (doc 19 section 4): `M_LS` exactly, origin at L's origin, y negated, so the front
 * faces -y and min and max swap on y. No mesh flip happens afterwards.
 */
export const ARC_SEGS = 8;
export const RAIL_SEGS = 32;
export const SOLID_OPS_FORMAT = 'tatva-solid-ops@1';

type V3 = [number, number, number];
type Rec =
  | { op: 'box' | 'cut_box'; min: V3; max: V3 }
  | { op: 'rounded_box'; min: V3; max: V3; r: number; arc_segs: number }
  | { op: 'cylinder' | 'cut_cylinder'; axis: 'x' | 'y' | 'z'; min: V3; max: V3; segs: number }
  | { op: 'tube'; path: V3[]; r: number; segs: number }
  | { op: 'bevel_visual'; edges: 'top_rim' | 'vertical' | 'all'; r: number }
  /** AHS-P09.4: a turning about z inside its box; `profile` is (radius, height from the box's base). */
  | { op: 'revolve'; min: V3; max: V3; profile: V2[]; segs: number }
  /** AHS-P09.4: the hull of each pair of neighbouring convex sections, each at a height z. */
  | { op: 'loft'; sections: { z: number; pts: V2[] }[] }
  /**
   * AHS-P09.4: an edge profile along straight legs; `frames[i]` gives leg i's u and v axes, so
   * the profile's handedness after the L to S reflection is explicit, never a runner rule.
   */
  | { op: 'sweep'; profile: V2[]; path: V3[]; frames: { u: V3; v: V3 }[] };
type V2 = [number, number];

const AX = { x: 0, y: 1, z: 2 } as const;
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const SOLID = new Set(['box', 'rounded_box', 'cylinder', 'tube', 'revolve', 'loft', 'sweep']);
const PROFILE_OPS = new Set<string>(['sweep', 'loft', 'revolve']);

/** AHS-P09.4: the profile op as program records in the part's own frame. */
function profileRecs(op: PartOp & { op: ProfileOpKind }): Rec[] {
  switch (op.op) {
    case 'revolve': {
      const prof = partProfile(op.profile_id)!;
      const b = partOpBoxMm(op)!;
      return [
        {
          op: 'revolve',
          min: b.min,
          max: b.max,
          profile: prof.points.map((p) => [p[0], p[1] - b.min[2]] as V2),
          segs: op.segments,
        },
      ];
    }
    case 'loft':
      return [
        {
          op: 'loft',
          sections: op.profile_ids.map((id, i) => ({
            z: op.stations_mm[i]!,
            pts: partProfile(id)!.points.map((p) => [p[0], p[1]] as V2),
          })),
        },
      ];
    case 'sweep': {
      const prof = partProfile(op.profile_id)!;
      const legs = sweepLegs(op.path, prof).legs!;
      return [
        {
          op: 'sweep',
          profile: prof.points.map((p) => [p[0], p[1]] as V2),
          path: op.path.map((p) => [...p] as V3),
          frames: legs.map((l) => ({ u: l.u, v: l.v })),
        },
      ];
    }
  }
}

/** The corners of a record's solid in its current frame (empty for a cut or a visual bevel). */
function solidCorners(r: Rec): V3[] {
  const out: V3[] = [];
  const boxCorners = (min: V3, max: V3) => {
    for (const x of [min[0], max[0]])
      for (const y of [min[1], max[1]]) for (const z of [min[2], max[2]]) out.push([x, y, z]);
  };
  if (!SOLID.has(r.op)) return out;
  if ('min' in r) boxCorners(r.min, r.max);
  else if (r.op === 'tube')
    for (const p of r.path)
      for (const d of [-r.r, r.r])
        for (const e of [-r.r, r.r])
          for (const f of [-r.r, r.r]) out.push([p[0] + d, p[1] + e, p[2] + f]);
  else if (r.op === 'loft')
    for (const s of r.sections) for (const p of s.pts) out.push([p[0], p[1], s.z]);
  else if (r.op === 'sweep') {
    const prof = { id: 'p', kind: 'edge' as const, points: r.profile, source: '' };
    r.frames.forEach((f, i) => {
      const b = sweepLegBox({ from: r.path[i]!, to: r.path[i + 1]!, d: [0, 0, 0], ...f }, prof);
      boxCorners(b.min, b.max);
    });
  }
  return out;
}

function axisBox(at: V3, r: number, h: number, axis: 'x' | 'y' | 'z'): { min: V3; max: V3 } {
  const max: V3 = [at[0] + 2 * r, at[1] + 2 * r, at[2] + 2 * r];
  max[AX[axis]] = at[AX[axis]] + h;
  return { min: at, max };
}

/** The part's operations in its own frame, arrays expanded and a vertical bevel on a box folded in. */
function lower(
  part: PartSpecPart,
  findings: PartCheckFinding[],
  boxOnly: ReadonlySet<string>,
): Rec[] {
  let recs: Rec[] = [];
  for (const op of part.ops) {
    if (PROFILE_OPS.has(op.op) && boxOnly.has(op.op)) {
      // AHS-P09.4 fallback: the op's own box, labelled "profile not shown" by the compiler.
      const b = partOpBoxMm(op)!;
      recs.push({ op: 'box', min: b.min, max: b.max });
      continue;
    }
    switch (op.op) {
      case 'sweep':
      case 'loft':
      case 'revolve':
        recs.push(...profileRecs(op));
        break;
      case 'box':
        recs.push({ op: 'box', min: [0, 0, 0], max: [...op.size] });
        break;
      case 'cyl':
        recs.push({
          op: 'cylinder',
          axis: op.axis,
          segs: op.segments,
          ...axisBox([0, 0, 0], op.r, op.h, op.axis),
        });
        break;
      case 'tube':
        recs.push({ op: 'tube', path: op.path.map((p) => [...p] as V3), r: op.r, segs: RAIL_SEGS });
        break;
      case 'cut_box':
        recs.push({ op: 'cut_box', min: [...op.at], max: add(op.at, op.size) });
        break;
      case 'cut_cyl':
        recs.push({
          op: 'cut_cylinder',
          axis: op.axis,
          segs: RAIL_SEGS,
          ...axisBox([...op.at], op.r, op.h, op.axis),
        });
        break;
      case 'bevel': {
        const last = recs.at(-1);
        if (op.edges === 'vertical' && last?.op === 'box') {
          recs[recs.length - 1] = {
            op: 'rounded_box',
            min: last.min,
            max: last.max,
            r: op.r,
            arc_segs: ARC_SEGS,
          };
        } else {
          findings.push(
            finding(
              'PS-07',
              `a ${op.edges} bevel on ${part.id} is drawn visual only (the executor has no edge bevel)`,
              'warning',
              part.id,
            ),
          );
          recs.push({ op: 'bevel_visual', edges: op.edges, r: op.r });
        }
        break;
      }
      case 'array': {
        const base = recs;
        recs = [...base];
        for (let k = 1; k < op.n; k++) {
          const d: V3 = [k * op.step[0], k * op.step[1], k * op.step[2]];
          for (const r of base) recs.push(shift(r, d));
        }
        break;
      }
    }
  }
  return recs;
}

function shift(r: Rec, d: V3): Rec {
  if ('min' in r) return { ...r, min: add(r.min, d), max: add(r.max, d) };
  if (r.op === 'tube' || r.op === 'sweep') return { ...r, path: r.path.map((p) => add(p, d)) };
  if (r.op === 'loft')
    return {
      ...r,
      sections: r.sections.map((s) => ({
        z: s.z + d[2],
        pts: s.pts.map((p) => [p[0] + d[0], p[1] + d[1]] as V2),
      })),
    };
  return r;
}

/** Quarter turns about z, then the part's min corner to `frame.at`, then L to S. */
function placer(part: PartSpecPart, recs: Rec[]) {
  const k = (part.frame.rot_z_deg / 90) % 4;
  const rot = ([x, y, z]: V3): V3 =>
    k === 0 ? [x, y, z] : k === 1 ? [-y, x, z] : k === 2 ? [-x, -y, z] : [y, -x, z];
  const corners: V3[] = recs.flatMap((r) => solidCorners(r).map(rot));
  const lo = [0, 1, 2].map((i) => Math.min(...corners.map((c) => c[i]!))) as V3;
  const toL = (p: V3): V3 => {
    const q = rot(p);
    return [
      q[0] - lo[0] + part.frame.at[0],
      q[1] - lo[1] + part.frame.at[1],
      q[2] - lo[2] + part.frame.at[2],
    ];
  };
  // L to S: y negated (M_LS); `0 - v` never writes a negative zero.
  const toS = (p: V3): V3 => [p[0], 0 - p[1] || 0, p[2]];
  const dir = (v: V3): V3 => toS(rot(v)).map((c) => c || 0) as V3;
  const boxS = (a: V3, b: V3): { min: V3; max: V3 } => {
    const p = toS(toL(a));
    const q = toS(toL(b));
    return {
      min: [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.min(p[2], q[2])],
      max: [Math.max(p[0], q[0]), Math.max(p[1], q[1]), Math.max(p[2], q[2])],
    };
  };
  const swap = (a: 'x' | 'y' | 'z') => (k % 2 === 1 && a !== 'z' ? (a === 'x' ? 'y' : 'x') : a);
  return (r: Rec): Rec => {
    if ('min' in r) {
      const b = boxS(r.min, r.max);
      return 'axis' in r ? { ...r, axis: swap(r.axis), ...b } : { ...r, ...b };
    }
    if (r.op === 'tube') return { ...r, path: r.path.map((p) => toS(toL(p))) };
    if (r.op === 'sweep')
      return {
        ...r,
        path: r.path.map((p) => toS(toL(p))),
        // Directions turn with the part and reflect with L to S; they never move.
        frames: r.frames.map((f) => ({ u: dir(f.u), v: dir(f.v) })),
      };
    if (r.op === 'loft')
      return {
        ...r,
        sections: r.sections.map((s) => {
          const pts = s.pts.map((p) => toS(toL([p[0], p[1], s.z])));
          return { z: pts[0]![2], pts: pts.map((p) => [p[0], p[1]] as V2) };
        }),
      };
    return r;
  };
}

/** One part as program records in frame S (no material), for the program and for `emitPart`. */
export function lowerPart(
  part: PartSpecPart,
  findings: PartCheckFinding[] = [],
  boxOnly: ReadonlySet<string> = new Set(),
): Rec[] {
  const recs = lower(part, findings, boxOnly);
  return recs.map(placer(part, recs));
}

/** One part's program text (canonical JSON, frame S, no material): the per-part identity. */
export const emitPart = (part: PartSpecPart): string =>
  canonicalJson({ name: engineName(part.id), ops: lowerPart(part) });

const rgb = (hex: string): V3 => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16)) as V3;

/** The whole program: materials named by the compiler (`m1`, `m2`) with finish-table colours. */
export function emitManifold(
  parts: readonly PartSpecPart[],
  colourOf: (p: PartSpecPart) => string,
  findings: PartCheckFinding[],
  /** AHS-P09.4: profile ops the executor lacks, drawn as their box (the compiler decides). */
  boxOnly: ReadonlySet<string> = new Set(),
): string {
  const mats = new Map<string, string>();
  const out = parts.map((p) => {
    const hex = colourOf(p).toUpperCase();
    if (!mats.has(hex)) mats.set(hex, `m${mats.size + 1}`);
    return {
      name: engineName(p.id),
      material: mats.get(hex)!,
      ops: lowerPart(p, findings, boxOnly),
    };
  });
  return canonicalJson({
    format: SOLID_OPS_FORMAT,
    compiler: COMPILER_VERSION,
    units: 'mm',
    frame: 'S',
    segments: { arc: ARC_SEGS, rail: RAIL_SEGS },
    materials: [...mats].map(([hex, name]) => ({ name, rgb: rgb(hex) })),
    parts: out,
  });
}
