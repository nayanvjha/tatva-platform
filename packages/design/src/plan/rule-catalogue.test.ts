import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { PlanBrief } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { DEFAULT_RULES, ROOM_MINIMUMS } from '../rules';
import { generatePlans } from './generate';
import { generatePlansV2 } from './generate-v2';
import {
  DOOR_SOURCE,
  ROOM_TABLE_SOURCE,
  VASTU_PREFERENCES,
  VASTU_SOURCE,
  WINDOW_SOURCE,
} from './india';
import { twoFloorsWithStair } from './fixtures/two-floor';
import { CORPUS } from './robustness/corpus';
import {
  basisBadge,
  displaySource,
  GENERATOR_SCORE_SOURCE,
  PLAN_RULE_CATALOGUE,
  PLAN_RULE_IDS,
  planRuleCatalogueTable,
  planRuleEntry,
} from './rule-catalogue';
import { STAIR_RULES } from './stairs';
import { WET_AREA_RULES } from './wet';
import { PLAN_RULES_VERSION, validatePlan } from './validate';

/**
 * DS-046 sub-task 2: every rule id the plan engine can emit has a catalogue entry, and every
 * catalogue source equals the engine constant it came from.
 */

const HERE = __dirname;
const SKIP_DIRS = new Set([
  'robustness',
  'benchmark',
  '__golden__',
  'recognition-bench',
  'fixtures',
]);

/** Every engine source file under `plan/` (no tests, fixtures or benchmarks). */
function engineFiles(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) {
      if (!SKIP_DIRS.has(name)) out.push(...engineFiles(p));
    } else if (name.endsWith('.ts') && !name.endsWith('.test.ts') && name !== 'rule-catalogue.ts')
      out.push(p);
  }
  return out;
}

/** Rule ids written as literals in the engine: `rule_id: 'X'`, `id: 'X'` and `('X', ...)` calls. */
function literalIds(): Set<string> {
  const ids = new Set<string>();
  const re = /'((?:PL|RM)-[A-Z0-9]+(?:-[A-Z0-9]+)*)'/g;
  for (const f of engineFiles(HERE))
    for (const m of readFileSync(f, 'utf8').matchAll(re)) ids.add(m[1]!);
  return ids;
}

const brief = (patch: Partial<PlanBrief> = {}): PlanBrief => ({
  home: 'independent_house',
  plot_width_mm: 9_000,
  plot_depth_mm: 12_000,
  facing: null,
  bedrooms: 2,
  bathrooms: 2,
  kitchen: 'closed',
  extras: [],
  priorities: [],
  vastu: false,
  budget: 'unknown',
  ...patch,
});

describe('plan rule catalogue (DS-046)', () => {
  it('covers every rule id written in the engine source', () => {
    const ids = literalIds();
    expect(ids.size).toBeGreaterThanOrEqual(25);
    for (const id of ['PL-GEO-01', 'PL-SITE-03', 'PL-LVL-01', 'PL-VOID-02', 'PL-NORTH-01'])
      expect(ids.has(id), id).toBe(true);
    expect([...ids].filter((id) => !planRuleEntry(id))).toEqual([]);
  });

  it('covers every room minimum, stair rule and Vastu preference id', () => {
    const ids = [
      ...Object.values(ROOM_MINIMUMS).map((r) => r.id),
      ...Object.values(STAIR_RULES).map((r) => r.id),
      ...VASTU_PREFERENCES.map((p) => p.id),
    ];
    for (const id of ids) expect(planRuleEntry(id), id).not.toBeNull();
  });

  it('covers every id the checker raises on the geometry corpus, generated plans and a two-floor plan', () => {
    const seen = new Set<string>();
    for (const fx of CORPUS) for (const f of validatePlan(fx.plan)) seen.add(f.rule_id);
    for (const b of [
      brief(),
      brief({
        bedrooms: 3,
        plot_width_mm: 10_000,
        plot_depth_mm: 15_000,
        facing: 'east',
        vastu: true,
      }),
      brief({
        home: 'apartment',
        bedrooms: 1,
        bathrooms: 1,
        plot_width_mm: 6_000,
        plot_depth_mm: 8_000,
      }),
    ]) {
      const v1 = generatePlans(b);
      if (v1.ok)
        for (const v of v1.variants) for (const f of validatePlan(v.scene)) seen.add(f.rule_id);
      const v2 = generatePlansV2({ brief: b, site: null });
      if (v2.ok)
        for (const v of v2.variants) for (const f of validatePlan(v.scene)) seen.add(f.rule_id);
    }
    for (const f of validatePlan(twoFloorsWithStair())) seen.add(f.rule_id);
    expect(seen.size).toBeGreaterThan(5);
    expect([...seen].filter((id) => !planRuleEntry(id))).toEqual([]);
  });

  it('holds the engine source strings unchanged', () => {
    expect(PLAN_RULE_CATALOGUE['RM-01']!.source).toBe(ROOM_MINIMUMS.bedroom!.source);
    expect(PLAN_RULE_CATALOGUE['RM-02']!.source).toBe(ROOM_MINIMUMS.kitchen!.source);
    expect(PLAN_RULE_CATALOGUE['RM-04']!.source).toBe(ROOM_MINIMUMS.bathroom!.source);
    expect(PLAN_RULE_CATALOGUE['PL-DOOR-01']!.source).toBe(DOOR_SOURCE);
    expect(PLAN_RULE_CATALOGUE['PL-WIN-01']!.source).toBe(WINDOW_SOURCE);
    for (const r of Object.values(STAIR_RULES)) {
      expect(PLAN_RULE_CATALOGUE[r.id]!.source).toBe(r.source);
      expect(PLAN_RULE_CATALOGUE[r.id]!.basis).toBe(r.basis);
    }
    for (const p of VASTU_PREFERENCES) expect(PLAN_RULE_CATALOGUE[p.id]!.source).toBe(VASTU_SOURCE);
    // DS-052: the water and air rules carry the checker's own table values.
    for (const r of WET_AREA_RULES) {
      const e = PLAN_RULE_CATALOGUE[r.id]!;
      expect(e.title, r.id).toBe(r.title);
      expect(e.basis, r.id).toBe(r.basis);
      if (r.id === 'PL-WET-03') expect(e.source_from).toBe('finding');
      else if (r.id === 'PL-VENT-01') {
        // BF-045: presence or size, so the finding names the clause that applies.
        expect(e.source_from).toBe('finding');
        expect(e.source).toContain(r.source!);
        expect(e.source).toMatch(/7\.4\(1\)/);
      } else expect(e.source, r.id).toBe(r.source);
    }
    expect(PLAN_RULE_CATALOGUE['PL-VENT-01']!.verified).toBe(true);
    expect(PLAN_RULE_CATALOGUE['PL-KIT-02']!.verified).toBe(false);
    expect(PLAN_RULE_CATALOGUE['PL-GEN-ROOMS']!.source).toBe(ROOM_TABLE_SOURCE);
    expect(PLAN_RULE_CATALOGUE['PL-GEN-SCORE']!.source).toBe(GENERATOR_SCORE_SOURCE);
  });

  it('a checker finding carries the same source and basis as its catalogue entry', () => {
    for (const fx of CORPUS)
      for (const f of validatePlan(fx.plan)) {
        const e = planRuleEntry(f.rule_id)!;
        if (e.source_from === 'catalogue') expect(f.source, f.rule_id).toBe(e.source);
        if (e.source_from === 'none') expect(f.source, f.rule_id).toBeNull();
        if (e.source_from !== 'finding') expect(f.basis, f.rule_id).toBe(e.basis);
      }
  });

  it('every entry has the rules version, plain words and an honest badge', () => {
    for (const id of PLAN_RULE_IDS) {
      const e = PLAN_RULE_CATALOGUE[id]!;
      expect(e.id).toBe(id);
      expect(e.version).toBe(PLAN_RULES_VERSION);
      expect(e.what_it_checks.length).toBeGreaterThan(10);
      expect(e.why_it_matters.length).toBeGreaterThan(10);
      expect(e.what_it_checks + e.why_it_matters).not.toMatch(/—/);
      if (e.basis === 'geometric') expect(e.source_from).toBe('none');
      if (e.verified) expect(e.basis).toBe('regulation');
    }
    expect(basisBadge(PLAN_RULE_CATALOGUE['PL-VASTU-01']!)).toBe('Preference, not a rule');
    expect(basisBadge(PLAN_RULE_CATALOGUE['RM-02']!)).toBe('Building code, verified');
    expect(basisBadge(PLAN_RULE_CATALOGUE['PL-STAIR-04']!)).toBe('Tatva assumption');
    expect(basisBadge(PLAN_RULE_CATALOGUE['PL-GEO-04']!)).toBe('Geometry');
    expect(basisBadge(PLAN_RULE_CATALOGUE['PL-SITE-06']!)).toBe('Guideline, not yet verified');
  });

  it('shows a site finding its own recomputed source, never a catalogue guess', () => {
    const e = PLAN_RULE_CATALOGUE['PL-SITE-02']!;
    expect(e.source_from).toBe('finding');
    const f = {
      rule_id: 'PL-SITE-02',
      severity: 'warning' as const,
      basis: 'assumption' as const,
      message: 'x',
      element_ids: [],
      source: 'Your numbers, typed in plot setup.',
    };
    expect(displaySource(e, f)).toBe('Your numbers, typed in plot setup.');
    expect(basisBadge(e, f)).toBe('Tatva assumption');
    expect(displaySource(PLAN_RULE_CATALOGUE['PL-GEO-01']!, null)).toBeNull();
  });

  it('prints a table with one row per entry', () => {
    const t = planRuleCatalogueTable().split('\n');
    expect(t).toHaveLength(PLAN_RULE_IDS.length + 2);
  });
});

describe('BF-090 furniture rules in the catalogue', () => {
  it('has the four PL-FURN ids with plain words; PL-FURN-04 cites the rule table', () => {
    for (const id of ['PL-FURN-01', 'PL-FURN-02', 'PL-FURN-03', 'PL-FURN-04']) {
      const e = planRuleEntry(id)!;
      expect(e, id).not.toBeNull();
      expect(e.kind).toBe('check');
      expect(e.verified).toBe(false);
      expect(e.basis).toBe(id === 'PL-FURN-04' ? 'assumption' : 'geometric');
    }
    const e = planRuleEntry('PL-FURN-04')!;
    expect(e.source_from).toBe('finding');
    for (const r of [
      DEFAULT_RULES.bed_side,
      DEFAULT_RULES.wardrobe_hinged,
      DEFAULT_RULES.path_width,
    ])
      expect(e.source).toContain(r.source);
    expect(e.what_it_checks).toContain(String(DEFAULT_RULES.bed_side.value_mm));
  });
});
