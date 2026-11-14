import type { PlanFinding, PlanSite } from '@tatva/contracts';
import { resolveSiteRules, siteArea } from '../site';

/**
 * Plot limit counts for the plan benchmarks (BF-040, D-BF-0400, D-BF-0401). Site findings are
 * warnings by design (D-DS-148), so the validity column never sees them; these counts make them
 * visible. Each count is the number of returned layouts carrying at least one finding with that
 * rule id (layouts, not findings). The `info` findings `siteFindings` raises when two rules could
 * apply (an ambiguity, the check skipped) are counted separately as `site_ambiguous`, never as a
 * broken limit and never hidden.
 */

export interface SiteFindingCounts {
  /** PL-SITE-01: a wall or column outside the buildable area. */
  site01: number;
  /** PL-SITE-02: ground coverage over the limit. */
  site02: number;
  /** PL-SITE-03: FAR over the limit. */
  site03: number;
  /** PL-SITE-04: height or number of floors over the limit. */
  site04: number;
}

export interface SiteLimitTally {
  site_findings: SiteFindingCounts;
  /** Layouts with any of PL-SITE-01 to PL-SITE-04 as a warning. */
  variants_with_site_limit: number;
  /** Layouts where a coverage, FAR, height or floors check was skipped for an ambiguity. */
  site_ambiguous: number;
}

const KEYS: Record<string, keyof SiteFindingCounts> = {
  'PL-SITE-01': 'site01',
  'PL-SITE-02': 'site02',
  'PL-SITE-03': 'site03',
  'PL-SITE-04': 'site04',
};

export const emptySiteTally = (): SiteLimitTally => ({
  site_findings: { site01: 0, site02: 0, site03: 0, site04: 0 },
  variants_with_site_limit: 0,
  site_ambiguous: 0,
});

/** Adds one layout's findings (from the `validatePlan` call the benchmark already makes). */
export function tallySiteFindings(t: SiteLimitTally, findings: readonly PlanFinding[]): void {
  const hit = new Set<keyof SiteFindingCounts>();
  let ambiguous = false;
  for (const x of findings) {
    const k = KEYS[x.rule_id];
    if (!k) continue;
    if (x.severity === 'info') ambiguous = true;
    else hit.add(k);
  }
  for (const k of hit) t.site_findings[k]++;
  if (hit.size) t.variants_with_site_limit++;
  if (ambiguous) t.site_ambiguous++;
}

/** Sums tallies (report totals). */
export function sumSiteTallies(rows: readonly SiteLimitTally[]): SiteLimitTally {
  const t = emptySiteTally();
  for (const r of rows) {
    for (const k of Object.keys(t.site_findings) as (keyof SiteFindingCounts)[])
      t.site_findings[k] += r.site_findings[k];
    t.variants_with_site_limit += r.variants_with_site_limit;
    t.site_ambiguous += r.site_ambiguous;
  }
  return t;
}

/** The plot area and limits a fixture is checked against, worked out, never typed. */
export interface SiteLimitsUsed {
  plot_area_m2: number;
  /** Per cent of the plot; null when not checked (no rule, an ambiguity, or rules unavailable). */
  coverage_pct: number | null;
  /** A ratio; null when not checked. */
  far: number | null;
  rule_set: string;
}

export function siteLimitsUsed(site: PlanSite): SiteLimitsUsed {
  const r = resolveSiteRules(site);
  const off = r.unavailable !== null;
  return {
    plot_area_m2: Math.round(siteArea(site) / 10_000) / 100,
    coverage_pct: off ? null : (r.ground_coverage_pct?.value ?? null),
    far: off ? null : (r.far?.value ?? null),
    rule_set: r.title,
  };
}

/** Plain words for each rule, with the screen words from `06` section 6. */
export const SITE_RULE_WORDS: readonly string[] = [
  '- **PL-SITE-01, outside the buildable area:** a wall or column goes past the setback line (the strip along each plot edge that must stay open).',
  '- **PL-SITE-02, how much of the plot the house may cover:** the largest floor footprint is a bigger share of the plot than the ground coverage limit allows.',
  '- **PL-SITE-03, how much you are allowed to build in total:** the floor area of every floor at or above the ground, divided by the plot area (FAR), is over the limit.',
  '- **PL-SITE-04, height or floors:** the home is taller, or has more floors, than the limit allows (checked only when the rule is known).',
  '- **Checks skipped (ambiguous):** layouts where two rules could apply to a limit, so that check is skipped until the person chooses; counted apart, not as a broken limit.',
  '',
  'Each number counts layouts with at least one such finding, not findings. A limit shows "Not checked" when no rule gives it, two rules could apply, or the rule set is not in this version of Tatva; it never shows 0 for a limit that was not checked. They stay screening warnings in their wording; since BF-042 the v2 and multi-floor engines treat them as hard limits and never return a layout with one; since BF-043 v1 runs through the same filter (`generateHome`).',
];

export const limitCell = (v: number | null, unit = '') =>
  v === null ? 'Not checked' : `${v}${unit}`;
