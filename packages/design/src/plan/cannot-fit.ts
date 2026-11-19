import type { PlanBrief, PlanExtra, PlanSite } from '@tatva/contracts';
import { briefAreaNeed } from './generate';
import { DEFAULT_WALL_HEIGHT_MM } from './model';
import {
  buildableEnvelope,
  resolveSiteRules,
  type ResolvedSiteRules,
  type SiteEnvelope,
  siteArea,
  type SiteLimit,
} from './site';
import { type AllowedFootprint, allowedFootprint } from './site-limits';

/**
 * A structured "cannot fit" answer (BF-042; `09` section 4.5). The engines still refuse with
 * words; this rides along so the screens and the regression set read the cause and the numbers
 * without parsing text. BF-043 reuses the type and adds it to contracts (`PlanCannotFit`).
 *
 * Every number is calculated (from `briefAreaNeed` and `allowedFootprint`), never typed, and a
 * relax suggestion is offered only when the relaxed brief passes the same fit precheck.
 */

/** BF-043 adds `too_long` (the time limit) and `engine_error` (an unexpected exception), so every
 * refusal has a cause; the shape matches contracts `PlanCannotFit` (0.77.0). */
export type CannotFitCause =
  | 'too_small'
  | 'too_narrow'
  | 'rule_cap'
  | 'shape_unsupported'
  | 'stair_no_space'
  | 'too_long'
  | 'engine_error';

export type CannotFitLimitKind = 'coverage' | 'far' | 'envelope' | 'height' | 'floors';

export type RelaxKind =
  | 'fewer_bedrooms'
  | 'remove_extra'
  | 'more_floors'
  | 'larger_plot'
  | 'lower_setbacks'
  // BF-044: one car instead of two, or no parking; a plot wider at the road.
  | 'fewer_cars'
  | 'wider_plot';

export interface RelaxSuggestion {
  kind: RelaxKind;
  /** Plain words for the person, numbers filled in from the engine. */
  label: string;
  /** The change to the brief (empty for a plot change). */
  brief_patch: Partial<
    Pick<PlanBrief, 'bedrooms' | 'bathrooms' | 'extras' | 'parking_cars' | 'attached_baths'>
  >;
  /** `more_floors`: the floors above the ground to build. */
  floors_above_ground?: number;
  /** `larger_plot`: the smallest plot area (whole m²) that passes the precheck. */
  min_plot_m2?: number;
  /** `lower_setbacks`: the setbacks that pass the precheck (your own numbers only). */
  setbacks_mm?: { front: number; rear: number; side: number };
  /** BF-044 `wider_plot`: the road-side width (whole mm) the car porch and a room beside it need. */
  min_frontage_mm?: number;
}

export interface CannotFit {
  cause: CannotFitCause;
  numbers: Record<string, number>;
  limit?: {
    kind: CannotFitLimitKind;
    value: number;
    basis: 'regulation' | 'guideline' | 'assumption';
    source: string;
  };
  relax_suggestions: RelaxSuggestion[];
}

/** BF-044: one car instead of two, then no parking, for a brief that asks for parking. The
 * caller keeps only those that pass its precheck. */
export function parkingRelax(brief: PlanBrief): RelaxSuggestion[] {
  const cars = brief.parking_cars ?? 0;
  const out: RelaxSuggestion[] = [];
  if (cars === 2)
    out.push({
      kind: 'fewer_cars',
      label: 'Park one car instead of two.',
      brief_patch: { parking_cars: 1 },
    });
  if (cars > 0)
    out.push({
      kind: 'fewer_cars',
      label: 'Leave out the parking.',
      brief_patch: { parking_cars: 0 },
    });
  return out;
}

/** The share of the allowed area a brief's minimum may use (as `checkBriefOnSite`). */
export const FIT_SHARE = 0.95;

/**
 * BF-198 (D-BF-1986): true when a refusal's numbers pass Tatva's own area test (the rooms' need,
 * passages included, is at most `FIT_SHARE` of what the plot allows, as `checkBrief` and
 * `fitsOnSite` test), so "the plot is too small" would not be true.
 */
export function roomToSpare(n: Readonly<Record<string, number | undefined>>): boolean {
  return (
    typeof n.need_mm2 === 'number' &&
    typeof n.available_mm2 === 'number' &&
    n.need_mm2 > 0 &&
    n.need_mm2 <= n.available_mm2 * FIT_SHARE
  );
}

const m2 = (mm2: number) => mm2 / 1_000_000;
const fmtM2 = (mm2: number) =>
  `${m2(mm2).toLocaleString('en-IN', { maximumFractionDigits: 1 })} m²`;
const fmtM = (mm: number) =>
  `${(mm / 1000).toLocaleString('en-IN', { maximumFractionDigits: 2 })} m`;
const pct = (v: number) => v.toLocaleString('en-IN', { maximumFractionDigits: 1 });

/** The long side of the buildable area (the passage allowance in `briefAreaNeed` runs along it). */
export function envelopeLongSide(env: Extract<SiteEnvelope, { ok: true }>): number {
  const xs = env.polygon.map((p) => p.x);
  const ys = env.polygon.map((p) => p.y);
  return Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
}

/** The area a brief needs at its rooms' minimum sizes on this plot (`briefAreaNeed`). */
export function briefNeedOnSite(
  brief: PlanBrief,
  env: Extract<SiteEnvelope, { ok: true }>,
): number {
  return briefAreaNeed(brief, envelopeLongSide(env));
}

/**
 * The fit precheck: the brief's minimum need is at most `FIT_SHARE` of the allowed footprint per
 * floor times the floors (one floor: exactly `checkBriefOnSite`'s test).
 */
export function fitsOnSite(
  brief: PlanBrief,
  site: PlanSite,
  rules?: ResolvedSiteRules | null,
  floorsAboveGround = 1,
): boolean {
  const r = rules ?? resolveSiteRules(site);
  const env = buildableEnvelope(site, r);
  if (!env.ok) return false;
  const fp = allowedFootprint(site, r, floorsAboveGround);
  return briefNeedOnSite(brief, env) <= fp.allowed_mm2 * fp.floors_above_ground * FIT_SHARE;
}

/** The plot scaled about its first corner so its area is `area_mm2` (setbacks and roads kept). */
export function scaleSiteToArea(site: PlanSite, area_mm2: number): PlanSite {
  const k = Math.sqrt(area_mm2 / siteArea(site));
  const o = site.plot[0]!;
  return {
    ...site,
    plot: site.plot.map((p) => ({
      ...p,
      x_mm: Math.round(o.x_mm + (p.x_mm - o.x_mm) * k),
      y_mm: Math.round(o.y_mm + (p.y_mm - o.y_mm) * k),
    })),
  };
}

const EXTRA_WORDS: Record<PlanExtra, string> = {
  pooja: 'the pooja room',
  study: 'the study',
  utility: 'the utility',
  store: 'the store',
  balcony: 'the balcony',
  foyer: 'the foyer',
};

/** Most plot sizes the larger-plot search tries (whole m² steps). */
const PLOT_TRIES = 400;
/** Setback steps for the lower-setbacks search. */
const SETBACK_STEP_MM = 250;

/**
 * Relax suggestions (BF-042 item 5): generated, then kept only if the relaxed brief passes
 * `fitsOnSite` for the same plot: one bedroom fewer; each extra removed; one more floor (only when
 * the floor and height limits allow it and the FAR spread over the floors gives more area); a
 * larger plot of at least the calculated area; lower setbacks only when they are the person's own
 * numbers (basis `assumption`) and the buildable area is the limit.
 */
export function relaxSuggestions(
  brief: PlanBrief,
  site: PlanSite,
  rules?: ResolvedSiteRules | null,
  floorsAboveGround = 1,
): RelaxSuggestion[] {
  const r = rules ?? resolveSiteRules(site);
  const n = Math.max(1, floorsAboveGround);
  const env = buildableEnvelope(site, r);
  const out: RelaxSuggestion[] = [];
  const fits = (b: PlanBrief, s: PlanSite = site, floors = n, rr: ResolvedSiteRules = r) =>
    fitsOnSite(b, s, rr, floors);

  if (brief.bedrooms > 1) {
    const b = {
      ...brief,
      bedrooms: brief.bedrooms - 1,
      bathrooms: Math.min(brief.bathrooms, brief.bedrooms - 1),
    };
    // BF-044: attached bathrooms stay within the fewer bedrooms and bathrooms.
    const attached =
      brief.attached_baths !== undefined
        ? Math.min(brief.attached_baths, b.bedrooms, b.bathrooms)
        : undefined;
    const withAttached = attached === undefined ? b : { ...b, attached_baths: attached };
    if (fits(withAttached))
      out.push({
        kind: 'fewer_bedrooms',
        label: `Ask for ${b.bedrooms} bedroom${b.bedrooms === 1 ? '' : 's'} instead of ${brief.bedrooms}.`,
        brief_patch: {
          bedrooms: b.bedrooms,
          bathrooms: b.bathrooms,
          ...(attached === undefined ? {} : { attached_baths: attached }),
        },
      });
  }
  out.push(...parkingRelax(brief).filter((x) => fits({ ...brief, ...x.brief_patch })));
  for (const e of brief.extras) {
    const extras = brief.extras.filter((x) => x !== e);
    if (fits({ ...brief, extras }))
      out.push({
        kind: 'remove_extra',
        label: `Leave out ${EXTRA_WORDS[e]}.`,
        brief_patch: { extras },
      });
  }

  if (env.ok) {
    const now = allowedFootprint(site, r, n);
    const more = allowedFootprint(site, r, n + 1);
    const floorsOk = !r.max_floors || n + 1 <= r.max_floors.value;
    const heightOk = !r.max_height_mm || (n + 1) * DEFAULT_WALL_HEIGHT_MM <= r.max_height_mm.value;
    const gives = more.allowed_mm2 * (n + 1) > now.allowed_mm2 * n;
    if (n + 1 <= 3 && floorsOk && heightOk && gives && fits(brief, site, n + 1))
      out.push({
        kind: 'more_floors',
        label: `Build on ${n + 1} floors: each floor may cover about ${fmtM2(more.allowed_mm2)}.`,
        brief_patch: {},
        floors_above_ground: n + 1,
      });

    // A larger plot: from the area the shortfall scales to (as `checkBriefOnSite` works it out).
    const need = briefNeedOnSite(brief, env);
    const plot = siteArea(site);
    const first = Math.ceil((plot * need) / (now.allowed_mm2 * n * FIT_SHARE) / 1_000_000);
    if (Number.isFinite(first) && first > 0)
      for (let a = Math.max(first, Math.ceil(m2(plot)) + 1), i = 0; i < PLOT_TRIES; a++, i++) {
        const bigger = scaleSiteToArea(site, a * 1_000_000);
        if (fits(brief, bigger, n, resolveSiteRules(bigger))) {
          out.push({
            kind: 'larger_plot',
            label: `Choose a plot of at least about ${a.toLocaleString('en-IN')} m².`,
            brief_patch: {},
            min_plot_m2: a,
          });
          break;
        }
      }
  }

  const rs = site.rule_set;
  const own =
    !!rs &&
    rs.kind !== 'city' &&
    Object.values(r.setbacks).every((l) => !l || l.basis === 'assumption');
  const envLimits = !env.ok || allowedFootprint(site, r, n).limiting === 'envelope';
  if (own && envLimits && rs && 'setbacks_mm' in rs) {
    const s0 = rs.setbacks_mm;
    const top = Math.max(s0.front, s0.rear, s0.side);
    for (let cut = SETBACK_STEP_MM; cut <= top; cut += SETBACK_STEP_MM) {
      const s = {
        front: Math.max(0, s0.front - cut),
        rear: Math.max(0, s0.rear - cut),
        side: Math.max(0, s0.side - cut),
      };
      const lowered: PlanSite = { ...site, rule_set: { ...rs, setbacks_mm: s } };
      if (fits(brief, lowered, n, resolveSiteRules(lowered))) {
        out.push({
          kind: 'lower_setbacks',
          label: `Lower your setbacks to front ${fmtM(s.front)}, rear ${fmtM(s.rear)}, side ${fmtM(s.side)} (your own numbers: check them with your local authority).`,
          brief_patch: {},
          setbacks_mm: s,
        });
        break;
      }
    }
  }
  return out;
}

const limitKind: Record<AllowedFootprint['limiting'], CannotFitLimitKind> = {
  envelope: 'envelope',
  coverage: 'coverage',
  far: 'far',
};

/**
 * The CannotFit for an area refusal on a plot: `rule_cap` when the coverage or FAR limit is the
 * smallest, `too_small` when the buildable area after setbacks is. Numbers: `need_mm2` (from
 * `briefAreaNeed`), `allowed_mm2`, `plot_mm2`, `envelope_mm2` (from `allowedFootprint`).
 */
export function cannotFitForArea(
  brief: PlanBrief,
  site: PlanSite,
  rules?: ResolvedSiteRules | null,
  floorsAboveGround = 1,
  needOverride?: number,
  withSuggestions = true,
): CannotFit {
  const r = rules ?? resolveSiteRules(site);
  const env = buildableEnvelope(site, r);
  const fp = allowedFootprint(site, r, floorsAboveGround);
  const need = needOverride ?? (env.ok ? briefNeedOnSite(brief, env) : 0);
  const lim: SiteLimit | null =
    fp.limiting === 'coverage' ? fp.coverage : fp.limiting === 'far' ? fp.far : null;
  return {
    cause: fp.limiting === 'envelope' ? 'too_small' : 'rule_cap',
    numbers: {
      need_mm2: need,
      allowed_mm2: fp.allowed_mm2,
      plot_mm2: fp.plot_mm2,
      envelope_mm2: fp.envelope_mm2,
      ...(fp.coverage_mm2 !== null ? { coverage_mm2: fp.coverage_mm2 } : {}),
      ...(fp.far_per_floor_mm2 !== null ? { far_per_floor_mm2: fp.far_per_floor_mm2 } : {}),
      floors_above_ground: fp.floors_above_ground,
    },
    ...(lim
      ? {
          limit: {
            kind: limitKind[fp.limiting],
            value: lim.value,
            basis: lim.basis,
            source: lim.source,
          },
        }
      : {}),
    relax_suggestions: withSuggestions ? relaxSuggestions(brief, site, r, floorsAboveGround) : [],
  };
}

/** A CannotFit with the cause `rule_cap` for a frame that cannot be shrunk to the cap. */
export function ruleCapCannotFit(
  brief: PlanBrief,
  site: PlanSite,
  rules?: ResolvedSiteRules | null,
  floorsAboveGround = 1,
  needOverride?: number,
  withSuggestions = true,
): CannotFit {
  return {
    ...cannotFitForArea(brief, site, rules, floorsAboveGround, needOverride, withSuggestions),
    cause: 'rule_cap',
  };
}

const WHO: Record<'regulation' | 'guideline' | 'assumption', string> = {
  regulation: 'Your local rule',
  guideline: 'National guidance',
  assumption: 'Your own numbers',
};

/**
 * The plain words for a CannotFit's limit (`06` section 6 wording): for coverage, "National
 * guidance allows a house to cover about 55% of a plot this size." The figures come from the
 * CannotFit; none is typed.
 */
export function cannotFitWords(cf: CannotFit): string[] {
  const out: string[] = [];
  const l = cf.limit;
  if (l?.kind === 'coverage')
    out.push(`${WHO[l.basis]} allows a house to cover about ${pct(l.value)}% of a plot this size.`);
  else if (l?.kind === 'far')
    out.push(
      `${WHO[l.basis]} allows about ${l.value.toLocaleString('en-IN', { maximumFractionDigits: 2 })} times the plot area to be built in total (how much you are allowed to build in total).`,
    );
  const need = cf.numbers.need_mm2;
  const allowed = cf.numbers.allowed_mm2;
  if (need !== undefined && allowed !== undefined)
    out.push(
      `These rooms need at least about ${fmtM2(need)}; the house may cover about ${fmtM2(allowed)} of this plot.`,
    );
  return out;
}
