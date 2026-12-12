import {
  PART_SPEC_MAX_MM,
  PART_SPEC_MAX_PARTS,
  type PartCheckFinding,
  type PartOp,
  type PartSpecParams,
  type PartSpecPart,
  partBoxMm,
  partOpBoxMm,
  partSpecUnionMm,
} from '@tatva/contracts';
import { finding } from './errors';
import type { FamilyGenerator, ParamDef, PartJoin } from './families/types';

/**
 * AHS-P05.6 (doc 23 section 5.7): the four Professional modelling operations, held as family
 * params on the part spec (never a free-form op list) and turned into the spec's own `PartOp`s by
 * code after the family generator runs. Round edges become a `vertical` bevel on each board,
 * a cut-out a `cut_box` or `cut_cyl` through the top, a mirror a reflection of the part frames
 * (and the cuts inside them), and an array copies of every part side by side. The compiler and
 * the Manifold executor then build them like any other op; nothing new reaches the executor.
 *
 * Every key starts `op_`, so the family keys and these never clash, the inspector's Parameters
 * list leaves them to the Operations panel, and Tatva AI does not propose them (`PartParamName`
 * holds family lengths only; AHS-P05.9 may add them). With none of these keys in the params, a
 * family's parts, resolved params and goldens are byte-for-byte what they were.
 */

export const PART_OP_KEYS = [
  'op_round_edges',
  'op_array_count',
  'op_array_gap',
  'op_cutout_shape',
  'op_cutout_width',
  'op_cutout_depth',
  'op_cutout_x',
  'op_cutout_y',
  'op_mirror',
] as const;
export type PartOpKey = (typeof PART_OP_KEYS)[number];

export const isPartOpKey = (key: string): key is PartOpKey =>
  (PART_OP_KEYS as readonly string[]).includes(key);

export const CUTOUT_SHAPES = ['none', 'rectangle', 'round'] as const;
export type CutoutShape = (typeof CUTOUT_SHAPES)[number];
/** `x` mirrors left to right (across the width), `y` front to back (across the depth). */
export const MIRROR_AXES = ['none', 'x', 'y'] as const;
export type MirrorAxis = (typeof MIRROR_AXES)[number];

/** Every figure here is a Tatva estimate for drawing, not a sourced or manufacturing figure. */
export const PART_OP_FIGURES = {
  round_max_mm: 25,
  array_max: 6,
  array_gap_max_mm: 2_000,
  cutout_min_mm: 20,
  cutout_max_mm: 1_200,
  /** A cut-out stays at least this far inside the top's edges. */
  cutout_edge_mm: 20,
} as const;

const SOURCE = 'AHS-P05.6 modelling operation (Tatva estimate, drawing only)';
const def = (
  key: PartOpKey,
  unit: ParamDef['unit'],
  min: number | null,
  max: number | null,
  dflt: number | string | null,
  choices?: readonly string[],
): ParamDef => ({
  key,
  unit,
  min,
  max,
  default: dflt,
  ...(choices ? { choices } : {}),
  basis: 'A',
  source: SOURCE,
  label: 'estimate',
});

/** The ranges the server and the panel both check (one source, doc 21 `ParamDef`). */
export const PART_OP_DEFS: readonly ParamDef[] = [
  def('op_round_edges', 'mm', 0, PART_OP_FIGURES.round_max_mm, 0),
  def('op_array_count', 'count', 1, PART_OP_FIGURES.array_max, 1),
  def('op_array_gap', 'mm', 0, PART_OP_FIGURES.array_gap_max_mm, 0),
  def('op_cutout_shape', 'choice', null, null, 'none', CUTOUT_SHAPES),
  def('op_cutout_width', 'mm', PART_OP_FIGURES.cutout_min_mm, PART_OP_FIGURES.cutout_max_mm, 200),
  def('op_cutout_depth', 'mm', PART_OP_FIGURES.cutout_min_mm, PART_OP_FIGURES.cutout_max_mm, 100),
  // Null: the centre of the top.
  def('op_cutout_x', 'mm', 0, PART_SPEC_MAX_MM, null),
  def('op_cutout_y', 'mm', 0, PART_SPEC_MAX_MM, null),
  def('op_mirror', 'choice', null, null, 'none', MIRROR_AXES),
];
const DEF_BY_KEY = new Map(PART_OP_DEFS.map((d) => [d.key, d]));

/** The operations a spec's params ask for, with defaults filled. */
export interface PartOpValues {
  round_mm: number;
  array_count: number;
  array_gap_mm: number;
  cutout: {
    shape: Exclude<CutoutShape, 'none'>;
    width_mm: number;
    depth_mm: number;
    /** From the piece's left edge and back edge to the cut-out's centre; null is the centre. */
    x_mm: number | null;
    y_mm: number | null;
  } | null;
  mirror: MirrorAxis;
}

export const NO_PART_OPS: PartOpValues = {
  round_mm: 0,
  array_count: 1,
  array_gap_mm: 0,
  cutout: null,
  mirror: 'none',
};

/** Splits params into the family's own and the operations'. */
export function splitOpParams(params: PartSpecParams): {
  family: PartSpecParams;
  ops: PartSpecParams;
} {
  const family: PartSpecParams = {};
  const ops: PartSpecParams = {};
  for (const [k, v] of Object.entries(params)) (isPartOpKey(k) ? ops : family)[k] = v;
  return { family, ops };
}

/** Reads the operation params (PS-01 for a bad word or a fraction, PS-03 outside a range). */
export function resolvePartOps(raw: PartSpecParams): {
  values: PartOpValues | null;
  findings: PartCheckFinding[];
} {
  const f: PartCheckFinding[] = [];
  const got: Record<string, number | string | null> = {};
  for (const d of PART_OP_DEFS) got[d.key] = d.default;
  for (const [k, v] of Object.entries(raw)) {
    const d = DEF_BY_KEY.get(k);
    if (!d) continue;
    if (d.unit === 'choice') {
      if (typeof v !== 'string' || !(d.choices ?? []).includes(v))
        f.push(finding('PS-01', `${k} must be one of ${(d.choices ?? []).join(', ')}`));
      else got[k] = v;
      continue;
    }
    if (typeof v !== 'number' || !Number.isInteger(v)) {
      f.push(finding('PS-01', `${k} must be a whole number`));
      continue;
    }
    if ((d.min !== null && v < d.min) || (d.max !== null && v > d.max)) {
      f.push(
        finding(
          'PS-03',
          `${k} ${v}${d.unit === 'mm' ? ' mm' : ''} is outside ${d.min ?? 'any'} to ${d.max ?? 'any'}${d.unit === 'mm' ? ' mm' : ''}`,
        ),
      );
      continue;
    }
    got[k] = v;
  }
  if (f.length) return { values: null, findings: f };
  const shape = got.op_cutout_shape as CutoutShape;
  return {
    values: {
      round_mm: got.op_round_edges as number,
      array_count: got.op_array_count as number,
      array_gap_mm: got.op_array_gap as number,
      cutout:
        shape === 'none'
          ? null
          : {
              shape,
              width_mm: got.op_cutout_width as number,
              depth_mm:
                shape === 'round'
                  ? (got.op_cutout_width as number)
                  : (got.op_cutout_depth as number),
              x_mm: got.op_cutout_x as number | null,
              y_mm: got.op_cutout_y as number | null,
            },
      mirror: got.op_mirror as MirrorAxis,
    },
    findings: [],
  };
}

/** Roles that are boards or legs a person sees; backs, glass, drawer boxes and hardware are not rounded. */
const ROUNDED_ROLES: ReadonlySet<string> = new Set([
  'top',
  'side',
  'front',
  'door',
  'leg',
  'shelf',
  'bottom',
  'plinth',
  'rail',
]);
/** Roles that face the room, so front to back would turn them to the wall. */
const FACING_ROLES: ReadonlySet<string> = new Set(['front', 'door', 'drawer_box', 'handle']);
const PROFILE_OPS: ReadonlySet<string> = new Set(['sweep', 'loft', 'revolve']);
const MAX_OPS = 12;

type V3 = [number, number, number];
const v3 = (a: readonly number[]): V3 => [a[0]!, a[1]!, a[2]!];

/** A part id in words, for a refusal ("side l"). */
const words = (id: string) => id.replace(/_/g, ' ');

/** The solid extent of a part's own ops on one local axis (cuts and bevels never count). */
function localExtent(ops: readonly PartOp[], axis: number): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (const op of ops) {
    const b = partOpBoxMm(op);
    if (!b) continue;
    lo = Math.min(lo, b.min[axis]!);
    hi = Math.max(hi, b.max[axis]!);
  }
  return lo === Infinity ? null : [lo, hi];
}

const SWAP: Record<'x' | 'y', Readonly<Record<string, string>>> = {
  x: { l: 'r', r: 'l', fl: 'fr', fr: 'fl', bl: 'br', br: 'bl', left: 'right', right: 'left' },
  y: { f: 'b', b: 'f', fl: 'bl', bl: 'fl', fr: 'br', br: 'fr', front: 'back', back: 'front' },
};

/**
 * A part id after a mirror: its side words swap (`side_l` to `side_r`, `leg_fl` to `leg_fr`), so a
 * part's name still says where it is. The swap is one to one, so ids stay unique, and finishes stay
 * with the named place (the left side keeps the left side's finish).
 */
export function mirroredPartId(id: string, axis: 'x' | 'y'): string {
  const map = SWAP[axis];
  return id
    .split('_')
    .map((t) => map[t] ?? t)
    .join('_');
}

/** One op reflected across its part's own solid extent on local axis `a` (null: it cannot be). */
function mirrorOp(op: PartOp, a: 0 | 1, lo: number, hi: number): PartOp | null {
  const flip = (at: number, len: number) => lo + hi - at - len;
  switch (op.op) {
    case 'box':
      return op.size[a] === hi - lo && lo === 0 ? op : null;
    case 'cyl': {
      const len = op.axis === 'xyz'[a] ? op.h : 2 * op.r;
      return len === hi - lo && lo === 0 ? op : null;
    }
    case 'tube':
      return {
        ...op,
        path: op.path.map((p) => {
          const q = v3(p);
          q[a] = lo + hi - q[a];
          return q;
        }),
      };
    case 'cut_box': {
      const at = v3(op.at);
      at[a] = flip(at[a], op.size[a]);
      return { ...op, at };
    }
    case 'cut_cyl': {
      const at = v3(op.at);
      at[a] = flip(at[a], op.axis === 'xyz'[a] ? op.h : 2 * op.r);
      return { ...op, at };
    }
    case 'bevel':
      return op;
    default:
      // `array` repeats one way only, and profile ops carry a handedness (AHS-P09.4 decision 5).
      return null;
  }
}

function mirrorParts(
  parts: readonly PartSpecPart[],
  axis: 'x' | 'y',
  f: PartCheckFinding[],
): PartSpecPart[] {
  const i: 0 | 1 = axis === 'x' ? 0 : 1;
  const u = partSpecUnionMm(parts);
  if (!u) return [...parts];
  if (axis === 'y') {
    const facing = parts.find((p) => FACING_ROLES.has(p.role));
    if (facing) {
      f.push(
        finding(
          'PS-18',
          `Mirror front to back would turn ${words(facing.id)} to face the wall; turn the piece instead`,
          'error',
          facing.id,
        ),
      );
      return [...parts];
    }
  }
  const out: PartSpecPart[] = [];
  for (const p of parts) {
    const b = partBoxMm(p);
    // Local axis that runs along the piece's mirror axis for this part's quarter turn.
    const a: 0 | 1 = p.frame.rot_z_deg % 180 === 0 ? i : i === 0 ? 1 : 0;
    const ext = localExtent(p.ops, a);
    const ops: PartOp[] = [];
    for (const op of p.ops) {
      const m = ext ? mirrorOp(op, a, ext[0], ext[1]) : op;
      if (!m) {
        f.push(
          finding(
            'PS-18',
            PROFILE_OPS.has(op.op)
              ? `${words(p.id)} has a moulding or turned shape, which cannot be mirrored`
              : `${words(p.id)} cannot be mirrored as it is built`,
            'error',
            p.id,
          ),
        );
        return [...parts];
      }
      ops.push(m);
    }
    const at = v3(p.frame.at);
    if (b) at[i] = u.min[i]! + u.max[i]! - b.max[i]!;
    out.push({
      ...p,
      id: mirroredPartId(p.id, axis),
      ...(p.parent ? { parent: mirroredPartId(p.parent, axis) } : {}),
      frame: { ...p.frame, at },
      ops,
    });
  }
  return out;
}

function roundParts(parts: readonly PartSpecPart[], r: number, f: PartCheckFinding[]) {
  const out: PartSpecPart[] = [];
  let worst: { id: string; limit: number } | null = null;
  for (const p of parts) {
    const first = p.ops[0];
    if (
      !ROUNDED_ROLES.has(p.role) ||
      first?.op !== 'box' ||
      p.ops.some((o) => o.op === 'bevel') ||
      p.ops.length >= MAX_OPS
    ) {
      out.push(p);
      continue;
    }
    // The executor rounds the vertical edges of a box (Manifold `rounded_box`); the radius must be
    // under half the board's thinner side on plan (PS-07, the compiler's own rule).
    const limit = Math.min(first.size[0], first.size[1]);
    if (2 * r >= limit && (!worst || limit < worst.limit)) worst = { id: p.id, limit };
    out.push({
      ...p,
      ops: [first, { op: 'bevel', edges: 'vertical', r }, ...p.ops.slice(1)],
    });
  }
  if (worst)
    f.push(
      finding(
        'PS-07',
        `Round edges of ${r} mm are larger than half the ${worst.limit} mm board of ${words(worst.id)}`,
        'error',
        worst.id,
      ),
    );
  return out;
}

function cutParts(
  parts: readonly PartSpecPart[],
  c: NonNullable<PartOpValues['cutout']>,
  f: PartCheckFinding[],
): PartSpecPart[] {
  const top =
    parts.find((p) => p.id === 'top' && p.role === 'top') ?? parts.find((p) => p.role === 'top');
  const box = top?.ops[0];
  if (!top || box?.op !== 'box' || top.frame.rot_z_deg !== 0) {
    f.push(finding('PS-18', 'This piece has no flat top to cut a hole in', 'error'));
    return [...parts];
  }
  if (top.ops.length >= MAX_OPS) {
    f.push(
      finding('PS-18', 'The top already has as many operations as it can take', 'error', top.id),
    );
    return [...parts];
  }
  const [tw, td, tt] = box.size;
  const m = PART_OP_FIGURES.cutout_edge_mm;
  const cx = (c.x_mm ?? top.frame.at[0] + Math.round(tw / 2)) - top.frame.at[0];
  const cy = (c.y_mm ?? top.frame.at[1] + Math.round(td / 2)) - top.frame.at[1];
  const hw = Math.floor(c.width_mm / 2);
  const hd = Math.floor(c.depth_mm / 2);
  if (
    cx - hw < m ||
    cx - hw + c.width_mm > tw - m ||
    cy - hd < m ||
    cy - hd + c.depth_mm > td - m
  ) {
    f.push(
      finding(
        'PS-18',
        `The cut-out must stay at least ${m} mm inside the edges of the ${tw} by ${td} mm top`,
        'error',
        top.id,
      ),
    );
    return [...parts];
  }
  // Through the whole board, overshooting both faces by 1 mm (PS-06).
  const cut: PartOp =
    c.shape === 'round'
      ? { op: 'cut_cyl', at: [cx - hw, cy - hw, -1], r: hw, h: tt + 2, axis: 'z' }
      : { op: 'cut_box', at: [cx - hw, cy - hd, -1], size: [c.width_mm, c.depth_mm, tt + 2] };
  return parts.map((p) => (p === top ? { ...p, ops: [...p.ops, cut] } : p));
}

/** The id of a part's copy in an array (`copy2_leg_fl`); copy 1 is the piece itself. */
export const arrayCopyId = (id: string, k: number) => `copy${k}_${id}`;
const COPY_ID = /^copy(\d+)_(.+)$/;

function arrayParts(
  parts: readonly PartSpecPart[],
  n: number,
  gap: number,
  f: PartCheckFinding[],
): PartSpecPart[] {
  const u = partSpecUnionMm(parts);
  if (!u || n <= 1) return [...parts];
  const width = u.max[0] - u.min[0];
  const total = n * width + (n - 1) * gap;
  if (u.min[0] + total > PART_SPEC_MAX_MM) {
    f.push(
      finding(
        'PS-05',
        `An array of ${n} would be ${total} mm wide; a piece can be at most ${PART_SPEC_MAX_MM} mm`,
      ),
    );
    return [...parts];
  }
  if (parts.length * n > PART_SPEC_MAX_PARTS) {
    f.push(
      finding(
        'PS-01',
        `An array of ${n} would have ${parts.length * n} parts; a piece can have at most ${PART_SPEC_MAX_PARTS}`,
      ),
    );
    return [...parts];
  }
  const out = [...parts];
  for (let k = 2; k <= n; k++)
    for (const p of parts) {
      const id = arrayCopyId(p.id, k);
      if (id.length > 40) {
        f.push(finding('PS-01', `${words(p.id)} has too long a name to copy`, 'error', p.id));
        return [...parts];
      }
      const at = v3(p.frame.at);
      at[0] += (k - 1) * (width + gap);
      out.push({
        ...p,
        id,
        ...(p.parent ? { parent: arrayCopyId(p.parent, k) } : {}),
        frame: { ...p.frame, at },
      });
    }
  return out;
}

/**
 * The family's parts with the operations applied, in a fixed order: mirror the piece, round the
 * edges, cut the hole (its position is where the person sees it, after the mirror), then repeat
 * the result. Errors refuse the whole change; nothing is applied in part.
 */
export function applyPartOps(
  parts: readonly PartSpecPart[],
  v: PartOpValues,
): { parts: PartSpecPart[]; findings: PartCheckFinding[] } {
  const f: PartCheckFinding[] = [];
  let out = [...parts];
  if (v.mirror !== 'none') out = mirrorParts(out, v.mirror, f);
  if (v.round_mm > 0) out = roundParts(out, v.round_mm, f);
  if (v.cutout) out = cutParts(out, v.cutout, f);
  if (v.array_count > 1) out = arrayParts(out, v.array_count, v.array_gap_mm, f);
  return { parts: out, findings: f };
}

/** The family's joins, repeated for each array copy with its own prefix (pairs never cross copies). */
function copyJoins(joins: readonly PartJoin[] | undefined): PartJoin[] | undefined {
  if (!joins) return undefined;
  const out = [...joins];
  for (let k = 2; k <= PART_OP_FIGURES.array_max; k++)
    for (const j of joins)
      out.push({
        ...j,
        a: `^${arrayCopyId(j.a.slice(1), k)}`,
        b: `^${arrayCopyId(j.b.slice(1), k)}`,
      });
  return out;
}

/**
 * The roots an assembly check walks from: the piece's first root and the same root in each array
 * copy, so a copy standing apart is not reported as floating.
 */
export function assemblyRoots(parts: readonly Pick<PartSpecPart, 'id' | 'parent'>[]): string[] {
  const root = parts.find((p) => (p.parent ?? null) === null)?.id;
  if (!root) return [];
  return [
    root,
    ...parts
      .filter((p) => (p.parent ?? null) === null && COPY_ID.exec(p.id)?.[2] === root)
      .map((p) => p.id),
  ];
}

/**
 * Wraps a family generator so its params also take the operations. Without any `op_` key the
 * family's own `resolve` and `parts` answer unchanged.
 */
export function withPartOps(gen: FamilyGenerator): FamilyGenerator {
  const joins = copyJoins(gen.joins);
  return {
    ...gen,
    keys: [...gen.keys, ...PART_OP_KEYS],
    counts: [...(gen.counts ?? []), 'op_array_count'],
    choices: [...(gen.choices ?? []), 'op_cutout_shape', 'op_mirror'],
    ...(gen.params ? { params: [...gen.params, ...PART_OP_DEFS] } : {}),
    ...(joins ? { joins } : {}),
    resolve(params) {
      const { family, ops } = splitOpParams(params);
      const base = gen.resolve(family);
      if (!Object.keys(ops).length || !base.params) return base;
      const o = resolvePartOps(ops);
      if (!o.values) return { params: null, findings: [...base.findings, ...o.findings] };
      const tried = applyPartOps(gen.parts(base.params), o.values);
      const errors = tried.findings.filter((x) => x.severity === 'error');
      if (errors.length) return { params: null, findings: [...base.findings, ...tried.findings] };
      return {
        params: { ...base.params, ...ops },
        findings: [...base.findings, ...tried.findings],
      };
    },
    parts(params) {
      const { family, ops } = splitOpParams(params);
      const parts = gen.parts(family);
      if (!Object.keys(ops).length) return parts;
      const o = resolvePartOps(ops);
      return o.values ? applyPartOps(parts, o.values).parts : parts;
    },
  };
}

/** The operations a spec carries now (defaults where its params say nothing). */
export function partOpValues(params: PartSpecParams): PartOpValues {
  return resolvePartOps(splitOpParams(params).ops).values ?? NO_PART_OPS;
}
