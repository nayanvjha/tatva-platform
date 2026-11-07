import {
  type MeasurementState,
  PLAN_SCHEMA,
  type PlanLength,
  type PlanScene,
  type PlanSource,
  type Provenance,
} from '@tatva/contracts';

/**
 * Plan model helpers (D-PS-05). The six provenance sources map onto the three measurement states
 * the room designer already uses, so readiness reads the same everywhere:
 *   user, ai_estimate, extracted -> estimated; calibrated, sensor -> calibrated;
 *   site_verified -> site_verified (only through a named review, which the API enforces).
 */

export function stateOfSource(source: PlanSource): MeasurementState {
  switch (source) {
    case 'calibrated':
    case 'sensor':
      return 'calibrated';
    case 'site_verified':
      return 'site_verified';
    default:
      return 'estimated';
  }
}

/** Default plus-or-minus, in mm, for a length of `valueMm` from `source` (ASSUMPTION values,
 * the same scale as `defaultUncertainty` in scene.ts). */
export function defaultPlanUncertainty(source: PlanSource, valueMm: number): number {
  switch (source) {
    case 'site_verified':
      return 5;
    case 'sensor':
      return 10;
    case 'calibrated':
      return Math.max(10, Math.ceil(valueMm * 0.01));
    case 'user':
      return Math.max(25, Math.ceil(valueMm * 0.02));
    case 'extracted':
      return Math.max(50, Math.ceil(valueMm * 0.05));
    default:
      return Math.ceil(valueMm * 0.1);
  }
}

/** Provenance notes that mark a length traced or checked on a plan image with no scale (DS-002-A).
 * Such a length stays `ai_estimate` until the scale is set, then becomes `calibrated`. */
export const UNSCALED_TRACED_NOTE = 'Traced on an image with no scale';
export const UNSCALED_CHECKED_NOTE = 'Checked on an image with no scale';

/** True when the plan has an image under it whose scale is not set. */
export function isUnscaled(plan: Pick<PlanScene, 'underlay'>): boolean {
  return plan.underlay !== null && plan.underlay.calibrated !== true;
}

/** The source for a length a person draws now (DS-002-A): `user` with no image, `calibrated` over a
 * scaled image, and `ai_estimate` over an image with no scale. */
export function tracedSource(plan: Pick<PlanScene, 'underlay'>): PlanSource {
  if (!plan.underlay) return 'user';
  return plan.underlay.calibrated ? 'calibrated' : 'ai_estimate';
}

/** A length traced or checked on the unscaled image (`ai_estimate` with a marker note). */
export function isUnscaledEstimate(p: Provenance): boolean {
  return (
    p.source === 'ai_estimate' &&
    (p.note === UNSCALED_TRACED_NOTE || p.note === UNSCALED_CHECKED_NOTE)
  );
}

/** Lengths that setting the scale upgrades to `calibrated`: hand-traced `user` lengths (PS-1
 * behaviour) and the unscaled estimates above. */
export function isTracedOnUnderlay(p: Provenance): boolean {
  return p.source === 'user' || isUnscaledEstimate(p);
}

export function provenance(
  source: PlanSource,
  valueMm: number,
  options: { confidence?: number | null; note?: string | null } = {},
): Provenance {
  return {
    source,
    confidence: options.confidence ?? null,
    uncertainty_mm: Math.min(5_000, defaultPlanUncertainty(source, valueMm)),
    note: options.note ?? null,
  };
}

export function planLength(valueMm: number, source: PlanSource): PlanLength {
  const v = Math.max(1, Math.round(valueMm));
  return { value_mm: v, provenance: provenance(source, v) };
}

export const DEFAULT_WALL_HEIGHT_MM = 3_000;
/** 230 mm (9 inch) brick for outer walls and 115 mm (4.5 inch) for partitions: common Indian
 * practice, a Tatva ASSUMPTION used as the default only; every wall's thickness is editable. */
export const EXTERIOR_WALL_MM = 230;
export const INTERIOR_WALL_MM = 115;

export function createBlankPlan(
  name: string,
  plot: { width_mm: number; depth_mm: number; source: PlanSource } | null = null,
): PlanScene {
  return {
    schema: PLAN_SCHEMA,
    units: 'mm',
    name,
    plot: plot
      ? {
          width: planLength(plot.width_mm, plot.source),
          depth: planLength(plot.depth_mm, plot.source),
        }
      : null,
    facing: null,
    wall_height: planLength(DEFAULT_WALL_HEIGHT_MM, 'user'),
    nodes: [],
    walls: [],
    openings: [],
    rooms: [],
    underlay: null,
    brief: null,
    origin: { kind: 'blank', variant: null, seed: null, edited: false },
    style: { floor: 'tile-vitrified-ivory', wall: 'paint-ivory' },
    reviews: [],
  };
}

/** A fresh id with a prefix that is not used in the plan yet (stable, url-safe). */
export function nextPlanId(plan: PlanScene, prefix: string): string {
  const used = new Set<string>([
    ...plan.nodes.map((n) => n.id),
    ...plan.walls.map((w) => w.id),
    ...plan.openings.map((o) => o.id),
    ...plan.rooms.map((r) => r.id),
  ]);
  let i = 1;
  while (used.has(`${prefix}${i}`)) i++;
  return `${prefix}${i}`;
}

/** Every length's provenance in the plan (walls, plot, wall height, openings). */
export function allProvenance(plan: PlanScene): Provenance[] {
  return [
    ...plan.walls.map((w) => w.length),
    ...plan.openings.map((o) => o.provenance),
    plan.wall_height.provenance,
    ...(plan.plot ? [plan.plot.width.provenance, plan.plot.depth.provenance] : []),
  ];
}

/**
 * The server-side trust step (mirrors `normaliseSceneStates`, D-TB-03): a client may not claim
 * `site_verified`. Lengths marked so are downgraded to `sensor` unless a site-verification review
 * on `version` exists, and uncertainty is never below the source's default.
 */
export function normalisePlanProvenance(plan: PlanScene, version: number): PlanScene {
  const verified = plan.reviews.some((r) => r.step === 'site_verified' && r.version === version);
  const fix = (p: Provenance, valueMm: number): Provenance => {
    const source: PlanSource = p.source === 'site_verified' && !verified ? 'sensor' : p.source;
    return {
      ...p,
      source,
      uncertainty_mm: Math.max(
        p.uncertainty_mm,
        Math.min(5_000, defaultPlanUncertainty(source, valueMm)),
      ),
      confidence: source === 'extracted' || source === 'ai_estimate' ? p.confidence : null,
    };
  };
  const nodes = new Map(plan.nodes.map((n) => [n.id, n]));
  return {
    ...plan,
    walls: plan.walls.map((w) => {
      const a = nodes.get(w.a);
      const b = nodes.get(w.b);
      const len = a && b ? Math.hypot(a.x_mm - b.x_mm, a.y_mm - b.y_mm) : 1;
      return { ...w, length: fix(w.length, len) };
    }),
    openings: plan.openings.map((o) => ({ ...o, provenance: fix(o.provenance, o.width_mm) })),
    wall_height: {
      ...plan.wall_height,
      provenance: fix(plan.wall_height.provenance, plan.wall_height.value_mm),
    },
    plot: plan.plot
      ? {
          width: {
            ...plan.plot.width,
            provenance: fix(plan.plot.width.provenance, plan.plot.width.value_mm),
          },
          depth: {
            ...plan.plot.depth,
            provenance: fix(plan.plot.depth.provenance, plan.plot.depth.value_mm),
          },
        }
      : null,
  };
}
