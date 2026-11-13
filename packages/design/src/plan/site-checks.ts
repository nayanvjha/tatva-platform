import type { PlanBrief, PlanFinding, PlanScene, PlanSite } from '@tatva/contracts';
import type { Point } from '../geometry';
import { analysePlan, type PlanAnalysis } from './analyse';
import { builtUpArea, planFootprint } from './areas';
import { columnPolygon } from './columns';
import { wallFaces } from './faces';
import { briefNeedOnSite, type CannotFit, cannotFitForArea, FIT_SHARE } from './cannot-fit';
import { checkBrief, generatePlans, type GenerateResult } from './generate';
import { levelHeight } from './levels';
import { EXTERIOR_WALL_MM, levelView, planLength } from './model';
import {
  buildableEnvelope,
  COLLAPSED_ENVELOPE,
  type EnvelopeRect,
  insideWithSlack,
  resolveSiteRules,
  type ResolvedSiteRules,
  ruleSetIsOld,
  SCREENING_NOTE,
  setbackList,
  siteArea,
  type SiteEnvelope,
  type SiteLimit,
  YOUR_NUMBERS_SOURCE,
} from './site';
import { allowedFootprint } from './site-limits';
import { SITE_RULES_VERSION } from './site-rules';

/**
 * Site screening checks (DS-018 sub-task 7, D-DS-148) and the brief and generator hand-off
 * (sub-tasks 9 and 10). Every message ends with `SCREENING_NOTE`. No finding claims a plan is
 * allowed: these are screening warnings and notes, never errors, so they never move a plan up or
 * down the status ladder. `basis` is `regulation` only for a verified statutory row, `guideline`
 * for national guidance, and `assumption` for the person's own numbers.
 */

/** Points within this distance of the envelope's edge count as on it (as PL-GEO-05's slack). */
export const SITE_SLACK_MM = 2;

const fmtM = (mm: number) =>
  `${(mm / 1000).toLocaleString('en-IN', { maximumFractionDigits: 2 })} m`;
const fmtM2 = (mm2: number) =>
  `${(mm2 / 1_000_000).toLocaleString('en-IN', { maximumFractionDigits: 1 })} m²`;
const pct = (v: number) => v.toLocaleString('en-IN', { maximumFractionDigits: 1 });
const say = (text: string) => `${text} ${SCREENING_NOTE}`;

const basisOf = (lim: SiteLimit) =>
  lim.basis === 'regulation'
    ? 'regulation'
    : lim.basis === 'guideline'
      ? 'guideline'
      : 'assumption';
const sourceOf = (lim: SiteLimit) =>
  lim.source === YOUR_NUMBERS_SOURCE ? `${YOUR_NUMBERS_SOURCE}.` : lim.source;
const limitWords = (lim: SiteLimit) =>
  lim.basis === 'assumption'
    ? 'your number'
    : lim.basis === 'guideline'
      ? 'national guidance'
      : 'the local rule';

export interface SiteScreening {
  rules: ResolvedSiteRules;
  envelope: SiteEnvelope;
  plot_area_mm2: number;
  /** The largest floor footprint (upper overhangs count), or null when a floor is not closed. */
  footprint_mm2: number | null;
  /** Built-up area of every floor at or above the ground, or null when one is not closed. */
  built_up_mm2: number | null;
  /** Top of the highest floor's walls above the datum (a Tatva estimate). */
  height_mm: number | null;
  floors: number;
}

/** What the site checks measure, for the checks and the setup screen's result step. */
export function siteScreening(
  plan: PlanScene,
  analyses?: Map<string, PlanAnalysis>,
): SiteScreening | null {
  const site = plan.site;
  if (!site) return null;
  const rules = resolveSiteRules(site);
  const envelope = buildableEnvelope(site, rules);
  const above = plan.levels.filter((l) => l.order >= 0);
  const an = (id: string) => analyses?.get(id) ?? analysePlan(plan, id);
  let footprint: number | null = 0;
  let built: number | null = 0;
  let any = false;
  for (const l of plan.levels) {
    const hasWalls = plan.nodes.some((n) => n.level_id === l.id);
    if (!hasWalls) continue;
    any = true;
    const f = planFootprint(plan, an(l.id), l.id).value_mm2;
    footprint = f === null || footprint === null ? null : Math.max(footprint, f);
    if (l.order >= 0) {
      const b = builtUpArea(plan, an(l.id), l.id).value_mm2;
      built = b === null || built === null ? null : built + b;
    }
  }
  const tops = above
    .filter((l) => plan.nodes.some((n) => n.level_id === l.id))
    .map((l) => l.elevation.value_mm + levelHeight(plan, l));
  return {
    rules,
    envelope,
    plot_area_mm2: siteArea(site),
    footprint_mm2: any ? footprint : null,
    built_up_mm2: any ? built : null,
    height_mm: tops.length ? Math.max(...tops) : null,
    floors: above.filter((l) => plan.nodes.some((n) => n.level_id === l.id)).length,
  };
}

/** PL-SITE-01 to PL-SITE-06 for a plan with a site; none without one. */
export function siteFindings(plan: PlanScene, analyses?: Map<string, PlanAnalysis>): PlanFinding[] {
  const site = plan.site;
  if (!site) return [];
  const s = siteScreening(plan, analyses)!;
  const { rules, envelope } = s;
  const out: PlanFinding[] = [];
  const f = (x: Omit<PlanFinding, 'message'> & { message: string }) =>
    out.push({ ...x, message: say(x.message) });

  // PL-SITE-01: walls or columns outside the buildable envelope.
  const setbackLimits = Object.values(rules.setbacks).filter((x): x is SiteLimit => x !== null);
  const noSetbacks = envelope.edges.every((e) => e.setback_mm === 0);
  const setbackBasis = noSetbacks
    ? 'geometric'
    : setbackLimits.every((l) => l.basis === 'regulation')
      ? 'regulation'
      : 'assumption';
  const setbackSource = noSetbacks
    ? null
    : [...new Set(setbackLimits.map(sourceOf))].join('; ') || null;
  if (!envelope.ok) {
    f({
      rule_id: 'PL-SITE-01',
      severity: 'warning',
      basis: setbackBasis,
      message: envelope.reason,
      element_ids: [],
      source: setbackSource,
    });
  } else if (plan.nodes.length || plan.columns.length) {
    const ring = envelope.polygon;
    const out1 = new Set<string>();
    for (const level of plan.levels) {
      const view = levelView(plan, level.id);
      if (!view.nodes.length && !view.columns.length) continue;
      const an = analyses?.get(level.id) ?? analysePlan(plan, level.id);
      for (const face of wallFaces(plan, an, level.id).faces)
        if (face.polygon.some((p: Point) => !insideWithSlack(p, ring, SITE_SLACK_MM)))
          out1.add(face.wall_id);
      for (const n of view.nodes) {
        if (!insideWithSlack({ x: n.x_mm, y: n.y_mm }, ring, SITE_SLACK_MM)) {
          for (const w of view.walls) if (w.a === n.id || w.b === n.id) out1.add(w.id);
        }
      }
      for (const c of view.columns)
        if (columnPolygon(c).some((p) => !insideWithSlack(p, ring, SITE_SLACK_MM))) out1.add(c.id);
    }
    if (out1.size) {
      const ids = [...out1].sort();
      const cols = ids.filter((id) => plan.columns.some((c) => c.id === id)).length;
      const walls = ids.length - cols;
      const what = [
        walls ? `${walls} wall${walls === 1 ? '' : 's'}` : '',
        cols ? `${cols} column${cols === 1 ? '' : 's'}` : '',
      ]
        .filter(Boolean)
        .join(' and ');
      f({
        rule_id: 'PL-SITE-01',
        severity: 'warning',
        basis: setbackBasis,
        message: noSetbacks
          ? `${what} go${ids.length === 1 ? 'es' : ''} outside the plot.`
          : `${what} go${ids.length === 1 ? 'es' : ''} past the setback line (${setbackList(envelope.edges)}; ${setbackLimits.every((l) => l.basis === 'assumption') ? 'your numbers' : 'see source'}).`,
        element_ids: ids,
        source: setbackSource,
      });
    }
  }

  const ambiguous = (p: string) => rules.ambiguities.find((a) => a.parameter === p);
  const ambiguityFinding = (ruleId: string, p: string, what: string) => {
    const a = ambiguous(p);
    if (!a) return false;
    f({
      rule_id: ruleId,
      severity: 'info',
      basis: 'guideline',
      message: `Two rules could apply here for ${what}: ${a.rows.map((r) => `${r.rule_id} (${r.value})`).join(' and ')}. This check is skipped until you choose one.`,
      element_ids: [],
      source: a.rows.map((r) => r.source).join('; '),
    });
    return true;
  };

  // PL-SITE-02: ground coverage over the limit.
  const cov = rules.ground_coverage_pct;
  if (
    !ambiguityFinding('PL-SITE-02', 'ground_coverage_pct', 'ground coverage') &&
    cov &&
    s.footprint_mm2 !== null &&
    s.plot_area_mm2 > 0
  ) {
    const used = (s.footprint_mm2 / s.plot_area_mm2) * 100;
    if (used > cov.value + 1e-9)
      f({
        rule_id: 'PL-SITE-02',
        severity: 'warning',
        basis: basisOf(cov),
        message: `Ground coverage is about ${pct(used)} per cent of the plot (largest floor footprint ${fmtM2(s.footprint_mm2)}); the limit used is ${pct(cov.value)} per cent (${limitWords(cov)}).`,
        element_ids: [],
        source: sourceOf(cov),
      });
  }

  // PL-SITE-03: FAR over the limit (every floor at or above the ground).
  const far = rules.far;
  if (
    !ambiguityFinding('PL-SITE-03', 'far', 'FAR') &&
    far &&
    s.built_up_mm2 !== null &&
    s.plot_area_mm2 > 0
  ) {
    const used = s.built_up_mm2 / s.plot_area_mm2;
    if (used > far.value + 1e-9)
      f({
        rule_id: 'PL-SITE-03',
        severity: 'warning',
        basis: basisOf(far),
        message: `FAR is about ${used.toLocaleString('en-IN', { maximumFractionDigits: 2 })} (built-up ${fmtM2(s.built_up_mm2)} on every floor at or above the ground, over a ${fmtM2(s.plot_area_mm2)} plot); the limit used is ${far.value.toLocaleString('en-IN', { maximumFractionDigits: 2 })} (${limitWords(far)}).`,
        element_ids: [],
        source: sourceOf(far),
      });
  }

  // PL-SITE-04: height or floors over the limit.
  const h = rules.max_height_mm;
  if (
    !ambiguityFinding('PL-SITE-04', 'max_height_mm', 'height') &&
    h &&
    s.height_mm !== null &&
    s.height_mm > h.value
  )
    f({
      rule_id: 'PL-SITE-04',
      severity: 'warning',
      basis: basisOf(h),
      message: `The home is about ${fmtM(s.height_mm)} tall to the top of its highest floor's walls (a Tatva estimate; slabs and parapets not counted); the limit used is ${fmtM(h.value)} (${limitWords(h)}).`,
      element_ids: [],
      source: sourceOf(h),
    });
  const fl = rules.max_floors;
  if (
    !ambiguityFinding('PL-SITE-04', 'max_floors', 'the number of floors') &&
    fl &&
    s.floors > fl.value
  )
    f({
      rule_id: 'PL-SITE-04',
      severity: 'warning',
      basis: basisOf(fl),
      message: `The home has ${s.floors} floors at or above the ground; the limit used is ${fl.value} (${limitWords(fl)}).`,
      element_ids: [],
      source: sourceOf(fl),
    });

  // PL-SITE-05: no road edge.
  if (!site.road_edges.length)
    f({
      rule_id: 'PL-SITE-05',
      severity: 'info',
      basis: 'geometric',
      message:
        'No road side is set for this plot, so front and rear setbacks cannot be told apart.',
      element_ids: [],
      source: null,
    });

  // PL-SITE-06: an older or missing rule set.
  if (rules.unavailable)
    f({
      rule_id: 'PL-SITE-06',
      severity: 'info',
      basis: 'guideline',
      message: rules.unavailable,
      element_ids: [],
      source: null,
    });
  else if (ruleSetIsOld(site.rule_set))
    f({
      rule_id: 'PL-SITE-06',
      severity: 'info',
      basis: 'guideline',
      message: `This plot's rules were chosen from an older Tatva rule list (${rules.version}); the checks use the current list (${SITE_RULES_VERSION}).`,
      element_ids: [],
      source: null,
    });
  return out;
}

// ---------------------------------------------------------------------------------------------
// The brief against the plot (sub-task 9) and the generator hand-off (sub-task 10)

export const NON_RECTANGLE_ENVELOPE =
  'This plot shape needs the next layout engine. For now, enter a rectangle inside the buildable area.';

/**
 * The outer size the generator may use inside a rectangular envelope: the envelope less one
 * outer wall's thickness on each side (the generator draws outer walls on its outer size's
 * centre lines), rounded down to the generator's 50 mm step; and where that size sits.
 */
export function outerSizeForEnvelope(rect: EnvelopeRect): EnvelopeRect {
  const half = EXTERIOR_WALL_MM / 2;
  return {
    x_mm: rect.x_mm + half,
    y_mm: rect.y_mm + half,
    width_mm: Math.floor((rect.width_mm - EXTERIOR_WALL_MM) / 50) * 50,
    depth_mm: Math.floor((rect.depth_mm - EXTERIOR_WALL_MM) / 50) * 50,
  };
}

export type BriefOnSiteResult =
  | { ok: true; envelope: SiteEnvelope | null; outer: EnvelopeRect | null }
  | { ok: false; reason: string; suggestion: string; cannot_fit?: CannotFit };

/**
 * `checkBrief` against the plot (sub-task 9): the area allowed is the envelope's area, capped by
 * the coverage and FAR limits (the generator lays out one floor). A brief that needs more is
 * refused with the reason and the smallest change; the plot size suggested is worked out by
 * scaling the plot by the shortfall (an estimate, said as "about"). Without a site, `checkBrief`.
 */
export function checkBriefOnSite(
  brief: PlanBrief,
  site?: PlanSite | null,
  rules?: ResolvedSiteRules,
): BriefOnSiteResult {
  if (!site) {
    const c = checkBrief(brief);
    return c.ok ? { ok: true, envelope: null, outer: null } : c;
  }
  const r = rules ?? resolveSiteRules(site);
  const env = buildableEnvelope(site, r);
  if (!env.ok)
    return {
      ok: false,
      reason: env.reason.startsWith(COLLAPSED_ENVELOPE)
        ? `${env.reason} ${SCREENING_NOTE}`
        : env.reason,
      suggestion: 'Lower the setbacks, or choose a larger plot.',
    };
  const plotArea = siteArea(site);
  // BF-042: the cap is `allowedFootprint` on one floor (the same min of envelope, coverage and FAR).
  const fp = allowedFootprint(site, r, 1);
  const cap = {
    area: fp.allowed_mm2,
    why:
      fp.limiting === 'coverage'
        ? `the ${pct(fp.coverage!.value)} per cent coverage limit`
        : fp.limiting === 'far'
          ? `the FAR limit of ${fp.far!.value}`
          : 'the buildable area after setbacks',
  };
  const need = briefNeedOnSite(brief, env);
  if (need > cap.area * FIT_SHARE) {
    const plotNeed = Math.ceil((plotArea * need) / (cap.area * FIT_SHARE) / 1_000_000);
    return {
      ok: false,
      reason: `These rooms need at least about ${fmtM2(need)} at their minimum sizes, and this plot allows about ${fmtM2(cap.area)} on one floor (${cap.why}). ${SCREENING_NOTE}`,
      suggestion:
        brief.bedrooms > 1
          ? `Remove a bedroom, or choose a plot of at least about ${plotNeed.toLocaleString('en-IN')} m².`
          : `Choose a plot of at least about ${plotNeed.toLocaleString('en-IN')} m².`,
      cannot_fit: cannotFitForArea(brief, site, r, 1, need),
    };
  }
  return {
    ok: true,
    envelope: env,
    outer: env.rectangle ? outerSizeForEnvelope(env.rectangle) : null,
  };
}

/** Moves every position in a plan by (dx, dy). Opening offsets run along walls and stay. */
export function translatePlan(plan: PlanScene, dx: number, dy: number): PlanScene {
  const pt = <T extends { x_mm: number; y_mm: number }>(p: T): T => ({
    ...p,
    x_mm: p.x_mm + dx,
    y_mm: p.y_mm + dy,
  });
  return {
    ...plan,
    nodes: plan.nodes.map(pt),
    rooms: plan.rooms.map((r) => ({ ...r, anchor: pt(r.anchor) })),
    columns: plan.columns.map(pt),
    stairs: plan.stairs.map(pt),
    voids: plan.voids.map((v) => ({ ...v, outline: v.outline.map(pt) })),
    furniture: plan.furniture.map(pt),
    annotations: plan.annotations.map((a) => ({ ...a, at: pt(a.at) })),
    dimensions: plan.dimensions.map((d) => ({
      ...d,
      a: d.a.type === 'point' ? pt(d.a) : d.a,
      b: d.b.type === 'point' ? pt(d.b) : d.b,
    })),
  };
}

/**
 * Generator v1 on a site (sub-task 10): only into a rectangular envelope. The brief's outer size
 * must fit inside it (the wizard pre-fills the largest that does); each plan is generated as
 * before and moved so its outer walls' faces sit inside the envelope, then given the site and a
 * plot rectangle the size of the site's bounding box.
 */
export function generatePlansOnSite(
  brief: PlanBrief,
  site: PlanSite,
  onStage?: Parameters<typeof generatePlans>[1],
): GenerateResult {
  const check = checkBriefOnSite(brief, site);
  // v1 keeps its words-only refusal (its CannotFit arrives with BF-043).
  if (!check.ok) return { ok: false, reason: check.reason, suggestion: check.suggestion };
  if (!check.outer)
    return {
      ok: false,
      reason: NON_RECTANGLE_ENVELOPE,
      suggestion: 'Generation inside other shapes comes with the next layout engine.',
    };
  const o = check.outer;
  if (brief.plot_width_mm > o.width_mm || brief.plot_depth_mm > o.depth_mm)
    return {
      ok: false,
      reason: `The outer size ${fmtM(brief.plot_width_mm)} by ${fmtM(brief.plot_depth_mm)} is larger than the buildable area allows (${fmtM(o.width_mm)} by ${fmtM(o.depth_mm)} inside the setbacks).`,
      suggestion: `Use at most ${fmtM(o.width_mm)} by ${fmtM(o.depth_mm)}, or lower the setbacks.`,
    };
  const res = generatePlans(brief, onStage);
  if (!res.ok) return res;
  const xs = site.plot.map((p) => p.x_mm);
  const ys = site.plot.map((p) => p.y_mm);
  return {
    ok: true,
    variants: res.variants.map((v) => {
      const moved = translatePlan(v.scene, o.x_mm, o.y_mm);
      return {
        ...v,
        scene: {
          ...moved,
          site,
          plot: {
            outline: null,
            road_sides: [],
            rule_set_id: null,
            ...moved.plot,
            width: planLength(Math.max(...xs), 'user'),
            depth: planLength(Math.max(...ys), 'user'),
          },
        },
      };
    }),
  };
}
