import type { PlanScene, PlanSite } from '@tatva/contracts';
import type { Point } from '../geometry';
import { analysePlan } from './analyse';
import { planFootprint } from './areas';
import {
  buildableEnvelope,
  resolveSiteRules,
  type ResolvedSiteRules,
  siteArea,
  type SiteLimit,
  sitePoints,
} from './site';

/**
 * The allowed footprint on a plot (BF-042, `09` section 5, D-BF-0420). Every number the
 * generators use to cap a layout is worked out here and nowhere else:
 *
 *   allowed = min(buildable area after setbacks, coverage % x plot, FAR x plot / floors)
 *
 * A limit that is absent, or that two rules could set (an ambiguity), is skipped and named in
 * `not_checked`; the screening checks show it as "Not checked". All areas are the outer faces of
 * the outer walls (the footprint the PL-SITE-02 check measures).
 */

export type FootprintLimiting = 'envelope' | 'coverage' | 'far';

export interface AllowedFootprint {
  /** The smallest of the limits below (mm²). */
  allowed_mm2: number;
  /** Buildable area after setbacks (0 when the setbacks leave none). */
  envelope_mm2: number;
  plot_mm2: number;
  /** Coverage limit x plot; null when no coverage limit applies (or it is ambiguous). */
  coverage_mm2: number | null;
  /** FAR x plot / floors above ground; null when no FAR limit applies (or it is ambiguous). */
  far_per_floor_mm2: number | null;
  floors_above_ground: number;
  limiting: FootprintLimiting;
  coverage: SiteLimit | null;
  far: SiteLimit | null;
  /** Limits skipped because two rules could apply, or none is shipped for this plot. */
  not_checked: ('coverage' | 'far')[];
}

/** The allowed footprint per floor for a home of `floorsAboveGround` floors (at least 1). */
export function allowedFootprint(
  site: PlanSite,
  rules?: ResolvedSiteRules | null,
  floorsAboveGround = 1,
): AllowedFootprint {
  const r = rules ?? resolveSiteRules(site);
  const floors = Math.max(1, Math.floor(floorsAboveGround));
  const env = buildableEnvelope(site, r);
  const plot = siteArea(site);
  const envelope_mm2 = env.ok ? env.area_mm2 : 0;
  const amb = (p: string) => r.ambiguities.some((a) => a.parameter === p);
  const coverage =
    r.ground_coverage_pct && !amb('ground_coverage_pct') ? r.ground_coverage_pct : null;
  const far = r.far && !amb('far') ? r.far : null;
  const coverage_mm2 = coverage ? (coverage.value / 100) * plot : null;
  const far_per_floor_mm2 = far ? (far.value * plot) / floors : null;
  // Ties keep the earlier limit (envelope, then coverage, then FAR), as `checkBriefOnSite` did.
  let allowed = envelope_mm2;
  let limiting: FootprintLimiting = 'envelope';
  if (coverage_mm2 !== null && coverage_mm2 < allowed) {
    allowed = coverage_mm2;
    limiting = 'coverage';
  }
  if (far_per_floor_mm2 !== null && far_per_floor_mm2 < allowed) {
    allowed = far_per_floor_mm2;
    limiting = 'far';
  }
  const not_checked: ('coverage' | 'far')[] = [];
  if (!coverage) not_checked.push('coverage');
  if (!far) not_checked.push('far');
  return {
    allowed_mm2: allowed,
    envelope_mm2,
    plot_mm2: plot,
    coverage_mm2,
    far_per_floor_mm2,
    floors_above_ground: floors,
    limiting,
    coverage,
    far,
    not_checked,
  };
}

export interface OpenSpace {
  /** Plot area less the largest floor footprint (mm², never below 0). */
  area_mm2: number;
  plot_mm2: number;
  footprint_mm2: number;
  /** The plot ring and the largest floor's footprint rings, for drawing (plan mm). */
  plot: Point[];
  footprints: Point[][];
}

/**
 * The open space a plan leaves on its plot (BF-042 item 12): the plot area less the largest floor
 * footprint (`planFootprint`, upper overhangs count). Null without a site or when a floor's
 * outer walls are not closed. Labelled "Open space (garden or parking)" on screen; Tatva does not
 * design it.
 */
export function openSpaceOf(plan: PlanScene): OpenSpace | null {
  const site = plan.site;
  if (!site) return null;
  let best: { area: number; polys: Point[][] } | null = null;
  for (const l of plan.levels) {
    if (!plan.nodes.some((n) => n.level_id === l.id)) continue;
    const f = planFootprint(plan, analysePlan(plan, l.id), l.id);
    if (f.value_mm2 === null) return null;
    if (!best || f.value_mm2 > best.area) best = { area: f.value_mm2, polys: f.polygons };
  }
  if (!best) return null;
  const plot = siteArea(site);
  return {
    area_mm2: Math.max(0, plot - best.area),
    plot_mm2: plot,
    footprint_mm2: best.area,
    plot: sitePoints(site),
    footprints: best.polys,
  };
}
