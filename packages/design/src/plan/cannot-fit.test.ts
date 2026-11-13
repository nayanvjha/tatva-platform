import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PlanBrief, PlanSite } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import {
  cannotFitForArea,
  cannotFitWords,
  fitsOnSite,
  FIT_SHARE,
  relaxSuggestions,
  scaleSiteToArea,
} from './cannot-fit';
import { briefAreaNeed } from './generate';
import { generatePlansV2 } from './generate-v2';
import { DEFAULT_BRIEF } from './language';
import { provenance } from './model';
import { buildableEnvelope, nationalRuleSet, rectSite, resolveSiteRules, siteArea } from './site';
import { checkBriefOnSite } from './site-checks';

/**
 * BF-042: the CannotFit numbers are a recomputation of the site and brief (no literal in the
 * builder), every relax suggestion passes the same fit precheck, and the words never claim a
 * plan is allowed.
 */

const ft = (v: number) => Math.round((v * 304.8) / 50) * 50;
const road = (edge: number) => ({
  edge_index: edge,
  road_width_mm: { value_mm: 9_000, provenance: provenance('user', 9_000) },
});
const site = (
  w: number,
  d: number,
  s: { front: number; rear: number; side: number },
): PlanSite => ({
  ...rectSite(w, d, 'user'),
  road_edges: [road(0)],
  entrance_edge: 0,
  rule_set: nationalRuleSet(s),
});
const brief = (p: Partial<PlanBrief> = {}): PlanBrief => ({
  ...DEFAULT_BRIEF,
  home: 'independent_house',
  ...p,
});

/** 20 x 40 ft, setbacks for a plot up to 150 m² (a Tatva test input): the 65% cap is the limit. */
const small = site(ft(20), ft(40), { front: 1_500, rear: 1_000, side: 0 });
const big3 = brief({ bedrooms: 3, bathrooms: 3, extras: ['pooja', 'study'] });

function recompute(b: PlanBrief, s: PlanSite) {
  const r = resolveSiteRules(s);
  const env = buildableEnvelope(s, r);
  if (!env.ok) throw new Error('fixture');
  const xs = env.polygon.map((p) => p.x);
  const ys = env.polygon.map((p) => p.y);
  const long = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  const plot = siteArea(s);
  const caps = [env.area_mm2];
  if (r.ground_coverage_pct) caps.push((r.ground_coverage_pct.value / 100) * plot);
  if (r.far) caps.push(r.far.value * plot);
  return {
    need_mm2: briefAreaNeed(b, long),
    allowed_mm2: Math.min(...caps),
    plot_mm2: plot,
    envelope_mm2: env.area_mm2,
  };
}

describe('CannotFit (BF-042)', () => {
  it('a rule cap refusal carries numbers equal to a recomputation', () => {
    const r = checkBriefOnSite(big3, small);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    const cf = r.cannot_fit!;
    expect(cf.cause).toBe('rule_cap');
    const want = recompute(big3, small);
    expect(cf.numbers.need_mm2).toBe(want.need_mm2);
    expect(cf.numbers.allowed_mm2).toBe(want.allowed_mm2);
    expect(cf.numbers.plot_mm2).toBe(want.plot_mm2);
    expect(cf.numbers.envelope_mm2).toBe(want.envelope_mm2);
    expect(cf.limit?.kind).toBe('coverage');
    expect(cf.limit?.basis).toBe('guideline');
    expect(cf.limit?.value).toBe(resolveSiteRules(small).ground_coverage_pct!.value);
  });

  it('the envelope as the limit gives too_small, not rule_cap', () => {
    const tight = site(9_000, 10_000, { front: 3_000, rear: 3_000, side: 2_000 });
    const cf = cannotFitForArea(big3, tight);
    expect(cf.cause).toBe('too_small');
    expect(cf.limit).toBeUndefined();
  });

  it('v2 returns the same structured refusal before any search', () => {
    const res = generatePlansV2({ brief: big3, site: small });
    expect(res.ok).toBe(false);
    if (!res.ok) expect(res.cannot_fit?.cause).toBe('rule_cap');
  });

  it('every relax suggestion passes the fit precheck; failing ones are not offered', () => {
    const r = resolveSiteRules(small);
    const list = relaxSuggestions(big3, small, r, 1);
    expect(list.length).toBeGreaterThan(0);
    for (const s of list) {
      if (s.kind === 'fewer_bedrooms' || s.kind === 'remove_extra')
        expect(fitsOnSite({ ...big3, ...s.brief_patch }, small, r, 1), s.label).toBe(true);
      if (s.kind === 'more_floors')
        expect(fitsOnSite(big3, small, r, s.floors_above_ground), s.label).toBe(true);
      if (s.kind === 'larger_plot') {
        const bigger = scaleSiteToArea(small, s.min_plot_m2! * 1_000_000);
        expect(fitsOnSite(big3, bigger), s.label).toBe(true);
        // One m² smaller (and still larger than the plot) does not pass, or is the plot itself.
        const less = s.min_plot_m2! - 1;
        if (less * 1_000_000 > siteArea(small))
          expect(fitsOnSite(big3, scaleSiteToArea(small, less * 1_000_000))).toBe(false);
      }
      if (s.kind === 'lower_setbacks') {
        const lowered: PlanSite = {
          ...small,
          rule_set: {
            ...(small.rule_set as Extract<PlanSite['rule_set'], { kind: 'national' }>),
            setbacks_mm: s.setbacks_mm!,
          },
        };
        expect(fitsOnSite(big3, lowered), s.label).toBe(true);
      }
    }
    // Removing one extra alone does not fit here, so it is not offered.
    for (const e of big3.extras) {
      const fits = fitsOnSite({ ...big3, extras: big3.extras.filter((x) => x !== e) }, small, r);
      expect(list.some((s) => s.kind === 'remove_extra' && s.label.includes(e))).toBe(fits);
    }
  });

  it('a brief that fits gives the precheck the same answer as checkBriefOnSite', () => {
    const one = brief({ bedrooms: 1, bathrooms: 1 });
    const big = site(ft(40), ft(60), { front: 3_000, rear: 1_500, side: 1_000 });
    expect(fitsOnSite(one, big)).toBe(checkBriefOnSite(one, big).ok);
    expect(fitsOnSite(big3, small)).toBe(checkBriefOnSite(big3, small).ok);
    expect(FIT_SHARE).toBe(0.95);
  });

  it('words name the limit and its source with figures from the CannotFit', () => {
    const r = checkBriefOnSite(big3, small);
    if (r.ok) throw new Error('fixture');
    const cf = r.cannot_fit!;
    const words = cannotFitWords(cf);
    const pct = cf.limit!.value.toLocaleString('en-IN', { maximumFractionDigits: 1 });
    expect(words[0]).toBe(
      `National guidance allows a house to cover about ${pct}% of a plot this size.`,
    );
    // Change the limit's value: the words change with it (no figure is typed).
    const other = cannotFitWords({ ...cf, limit: { ...cf.limit!, value: 42 } });
    expect(other[0]).toContain('about 42%');
  });

  it('the banned words appear in no CannotFit or allowed-footprint source string', () => {
    const BANNED =
      /\b(approved|approval|compliant|compliance|sanctioned|sanction|passes|illegal)\b/i;
    for (const file of ['cannot-fit.ts', 'site-limits.ts', 'hard-checks.ts']) {
      const text = readFileSync(join(__dirname, file), 'utf8');
      const strings = text.match(/(['"`])(?:\\.|(?!\1).)*\1/g) ?? [];
      for (const s of strings) expect(s, `${file}: ${s}`).not.toMatch(BANNED);
    }
    for (const s of relaxSuggestions(big3, small)) expect(s.label).not.toMatch(BANNED);
  });
});
