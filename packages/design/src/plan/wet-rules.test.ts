import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { ROOM_MINIMUMS } from '../rules';
import { analysePlan } from './analyse';
import { applyLevelCommand } from './levels';
import { blank, rect } from './fixtures/wet-plans';
import {
  figureBasisProblem,
  KITCHEN_FIGURES,
  sourceRef,
  TATVA_ASSUMPTION,
  VASTU_PREFERENCES,
  WET_FIGURES,
  WET_RULE_BASES,
  wetAreaFigures,
} from './india';
import { generatePlans } from './generate';
import { DEFAULT_BRIEF } from './language';
import { validatePlan } from './validate';
import { BANNED_PLUMBING_TERMS, isWaterAndAirRule, PLUMBER_POINTER, WET_AREA_RULES } from './wet';

/** DS-052 rule ids, sources and wording (sub-tasks 1, 8 and 11). */

const NEW_IDS = [
  'PL-WET-01',
  'PL-WET-02',
  'PL-WET-03',
  'PL-KIT-01',
  'PL-KIT-02',
  'PL-VENT-01',
  'PL-VENT-02',
];

/** Every rule id written anywhere else in the plan engine (outside the DS-052 files). */
function otherRuleIds(): Set<string> {
  const ids = new Set<string>();
  const dir = __dirname;
  // DS-046: the rule catalogue cites every rule id (DS-052's among them) and defines none; so do
  // BF-120's plain words (checks-view.ts).
  const own = new Set([
    'wet.ts',
    'kitchen.ts',
    'ventilation.ts',
    'rule-catalogue.ts',
    'checks-view.ts',
  ]);
  const walk = (d: string) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      // The corpus fixtures list expected findings (DS-052's among them); they define no rule.
      if (e.isDirectory()) {
        if (e.name !== 'corpus') walk(p);
      } else if (e.name.endsWith('.ts') && !e.name.endsWith('.test.ts') && !own.has(e.name))
        for (const m of readFileSync(p, 'utf8').matchAll(/['"`](PL-[A-Z]+-\d\d)['"`]/g))
          ids.add(m[1]!);
    }
  };
  walk(dir);
  for (const r of Object.values(ROOM_MINIMUMS)) ids.add(r.id);
  for (const v of VASTU_PREFERENCES) ids.add(v.id);
  return ids;
}

describe('DS-052 rule catalogue', () => {
  it('lists the seven rules with severity, basis and source, none colliding with older ids', () => {
    expect(WET_AREA_RULES.map((r) => r.id)).toEqual(NEW_IDS);
    const others = otherRuleIds();
    expect(others.size).toBeGreaterThan(20);
    for (const r of WET_AREA_RULES) {
      expect(others.has(r.id), r.id).toBe(false);
      expect(['warning', 'info']).toContain(r.severity);
      if (r.basis !== 'geometric') expect(r.source, r.id).toBeTruthy();
      expect(isWaterAndAirRule(r.id)).toBe(true);
    }
    expect(isWaterAndAirRule('PL-WIN-01')).toBe(false);
  });

  it('cites a registered source or a reasoned Tatva assumption for every figure', () => {
    const figures = wetAreaFigures();
    expect(figures.length).toBe(
      Object.keys(KITCHEN_FIGURES).length +
        Object.keys(WET_FIGURES).length +
        Object.keys(WET_RULE_BASES).length,
    );
    for (const f of figures) {
      expect(figureBasisProblem(f.basis), f.where).toBeNull();
      if (f.basis.source_id !== TATVA_ASSUMPTION) {
        expect(sourceRef(f.basis.source_id)?.verified, f.where).toBe(true);
        expect('clause' in f.basis && f.basis.clause, f.where).toBeTruthy();
      }
    }
    // The NKBA figures were read on the publisher's own PDF.
    expect(sourceRef('nkba-kpg')?.url).toMatch(/^https:\/\/kb\.nkba\.org\//);
  });

  it('keeps the counts of sourced figures and assumptions as the research document says', () => {
    const f = wetAreaFigures();
    const assumed = f.filter((x) => x.basis.source_id === TATVA_ASSUMPTION).length;
    expect({ sourced: f.length - assumed, assumed }).toEqual({ sourced: 11, assumed: 13 }); // BF-045 adds two HBC 7.4(1) figures
  });
});

/** Plans that raise every DS-052 rule. */
function everyRulePlan(): PlanScene[] {
  // Scattered wet rooms in a row, each three metres from the next; inside kitchens.
  let a = blank();
  const row = [
    ['Bathroom', 'bathroom'],
    ['Bedroom', 'bedroom'],
    ['Kitchen', 'kitchen'],
    ['Living', 'living'],
    ['Utility', 'utility'],
  ] as const;
  row.forEach(([name, type], i) => {
    a = rect(a, i * 3_000, 0, 3_000, 3_000, name, type);
  });
  const b = rect(blank(), 0, 0, 1_800, 2_000, 'Kitchen', 'kitchen');
  const c = rect(blank(), 0, 0, 1_900, 6_000, 'Kitchen', 'kitchen');
  let d = rect(blank(), 0, 0, 3_000, 3_000, 'Bedroom', 'bedroom');
  d = rect(d, 3_000, 0, 3_000, 3_000, 'Bathroom', 'bathroom');
  d = applyLevelCommand(d, { type: 'add_level', name: 'First floor', height_mm: 3_000, id: 'l2' });
  d = rect(d, 0, 0, 3_000, 3_000, 'Upper bathroom', 'bathroom', 'l2');
  d = rect(d, 3_000, 0, 3_000, 3_000, 'Upper bath 2', 'bathroom', 'l2');
  return [a, b, c, d];
}

describe('DS-052 wording (sub-task 11)', () => {
  const findings = everyRulePlan().flatMap((p) => validatePlan(p, analysePlan(p)));
  const ours = findings.filter((f) => isWaterAndAirRule(f.rule_id));

  it('raises every rule on the fixtures', () => {
    expect([...new Set(ours.map((f) => f.rule_id))].sort()).toEqual([...NEW_IDS].sort());
  });

  it('never uses plumbing-design terms and always points to a plumber or engineer', () => {
    for (const f of ours) {
      const text = f.message.toLowerCase();
      for (const t of BANNED_PLUMBING_TERMS) expect(text, `${f.rule_id}: ${t}`).not.toContain(t);
      expect(f.message.endsWith(PLUMBER_POINTER), f.rule_id).toBe(true);
      expect(text).not.toMatch(/—/);
    }
  });

  it('marks the guide figure as "Tatva guide" when it is an assumption', () => {
    const kit2 = ours.find((f) => f.rule_id === 'PL-KIT-02')!;
    expect(kit2.basis).toBe('assumption');
    expect(kit2.message).toMatch(/Tatva guide/);
  });

  it('adds no finding to a plan without wet rooms', () => {
    const p = rect(blank(), 0, 0, 4_000, 3_000, 'Bedroom', 'bedroom');
    expect(validatePlan(p).filter((f) => isWaterAndAirRule(f.rule_id))).toEqual([]);
  });

  it('runs on generated plans without errors from the new rules', () => {
    const res = generatePlans({ ...DEFAULT_BRIEF, bedrooms: 2, bathrooms: 2 });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    for (const v of res.variants)
      expect(
        validatePlan(v.scene).filter((f) => isWaterAndAirRule(f.rule_id) && f.severity === 'error'),
      ).toEqual([]);
  });
});
