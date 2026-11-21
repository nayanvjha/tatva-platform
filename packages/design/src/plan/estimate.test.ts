import { PLAN_ESTIMATE_DISCLAIMER, PlanEstimate, type RateCard } from '@tatva/contracts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyPlanCommand } from './commands';
import {
  BAND_COPY,
  bandLine,
  convertQuantity,
  estimatePlan,
  lineAmount,
  newestCard,
  noRateCountLine,
  pickRate,
  rangeForReaders,
  rupees,
  shortDate,
  todayInIndia,
  viewBands,
} from './estimate';
import { estimateView } from './estimate-view';
import { generatePlans } from './generate';
import { DEFAULT_BRIEF } from './language';
import { createBlankPlan } from './model';
import { planBoq } from './boq';

/**
 * DS-058 run by BF-131: the estimate engine. TEST FIXTURE, not a rate: every figure on the card
 * below is made up for the arithmetic and comes from no source.
 */

const FIXTURE: RateCard = {
  id: '00000000-0000-4000-8000-000000000131',
  title: 'TEST FIXTURE, not a rate',
  source_kind: 'public_works_schedule',
  source_name: 'Test fixture schedule',
  source_url: 'https://example.test/fixture',
  edition: 'Fixture edition',
  city_slug: 'gurugram',
  city_name: 'Gurugram',
  effective_date: '2026-04-01',
  review_by: '2027-03-31',
  band_method: 'Fixture: low and high made up for tests.',
  published_at: '2026-11-16T00:00:00.000Z',
  items: [
    item('FX-FLOOR', 'flooring', 'sq_m', null, 100_00, 150_00),
    item('FX-SKIRT', 'skirting', 'running_m', null, 10_00, 20_00),
    item('FX-PAINT-B', 'wall_finish', 'sq_m', 'budget_friendly', 10_00, 12_00),
    item('FX-PAINT-M', 'wall_finish', 'sq_m', 'balanced', 15_00, 18_00),
    item('FX-PAINT-P', 'wall_finish', 'sq_m', 'premium', 25_00, 40_00),
    item('FX-DOOR', 'doors', 'nos', null, 1_000_00, 2_000_00),
  ],
};

function item(
  code: string,
  category: RateCard['items'][number]['category'],
  unit: RateCard['items'][number]['unit'],
  budget_band: RateCard['items'][number]['budget_band'],
  low: number,
  high: number,
): RateCard['items'][number] {
  return {
    item_code: code,
    category,
    description: `TEST FIXTURE ${code}`,
    unit,
    budget_band,
    low_paise: low,
    high_paise: high,
    notes: '',
  };
}

const room = () =>
  applyPlanCommand(createBlankPlan('Fixture flat'), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 3_000,
    h_mm: 3_000,
    name: 'Bedroom',
    room_type: 'bedroom',
  });

const generated = () => {
  const res = generatePlans(DEFAULT_BRIEF);
  if (!res.ok) throw new Error('generator refused');
  return res.variants[0]!.scene;
};

const boqOf = (scene = room(), units: 'metric' | 'imperial' = 'metric') =>
  planBoq(scene, { generated_at: '2026-11-16T00:00:00.000Z', units });

describe('arithmetic (DS-058 item 4)', () => {
  it('multiplies in whole paise, rounding half up, without float drift', () => {
    expect(lineAmount(9, 100_00)).toBe(900_00);
    expect(lineAmount(0.01, 1)).toBe(0);
    expect(lineAmount(0.5, 1)).toBe(1);
    expect(lineAmount(12.34, 5_67)).toBe(Math.round((1234 * 567) / 100));
    // Large quantities stay exact (well past 2^53 in the intermediate product).
    expect(lineAmount(999_999.99, 1_000_000_000)).toBe(999_999_990_000_000);
  });

  it('converts metres and feet exactly and never converts counts', () => {
    expect(convertQuantity(1, 'sq_m', 'sq_ft')).toBe(10.76);
    expect(convertQuantity(10.76, 'sq_ft', 'sq_m')).toBe(1);
    expect(convertQuantity(1, 'running_m', 'running_ft')).toBe(3.28);
    expect(convertQuantity(2, 'nos', 'sq_m')).toBeNull();
    expect(convertQuantity(2, 'nos', 'nos')).toBe(2);
  });

  it('writes rupees with Indian digit grouping', () => {
    expect(rupees(0)).toBe('₹0');
    expect(rupees(999_00)).toBe('₹999');
    expect(rupees(1_000_00)).toBe('₹1,000');
    expect(rupees(1_23_456_78)).toBe('₹1,23,457');
    expect(rupees(12_34_56_789_00)).toBe('₹12,34,56,789');
    expect(rangeForReaders(100_00, 250_00)).toBe('from ₹100 to ₹250');
    expect(shortDate('2026-04-01')).toBe('1 Apr 2026');
    expect(todayInIndia(new Date('2026-11-15T20:00:00Z'))).toBe('2026-11-16');
  });
});

describe('estimatePlan (DS-058 items 3 and 4, D-BF-1310)', () => {
  it('gives a band per trade line, labelled estimate, with the card and disclaimer', () => {
    const est = estimatePlan(boqOf(), FIXTURE, { today: '2026-11-16' });
    expect(PlanEstimate.parse(est)).toEqual(est);
    expect(est.label).toBe('estimate');
    expect(est.disclaimer).toBe(PLAN_ESTIMATE_DISCLAIMER);
    expect(est.card.title).toBe('TEST FIXTURE, not a rate');
    const floor = est.lines.find((l) => l.category === 'flooring')!;
    // Inside the walls: the 3 m by 3 m room less the wall thickness.
    expect(floor.quantity).toBe(8.32);
    expect([floor.low_paise, floor.high_paise]).toEqual([832_00, 1_248_00]);
    for (const l of est.lines) expect(l.low_paise).toBeLessThanOrEqual(l.high_paise);
  });

  it('has no total of any kind', () => {
    const est = estimatePlan(boqOf(generated()), FIXTURE, { today: '2026-11-16' });
    const keys = new Set<string>();
    const walk = (x: unknown) => {
      if (Array.isArray(x)) x.forEach(walk);
      else if (x && typeof x === 'object')
        for (const [k, v] of Object.entries(x)) {
          keys.add(k);
          walk(v);
        }
    };
    walk(est);
    for (const k of keys) expect(k).not.toMatch(/total|sum|grand/i);
  });

  it('lists every trade line the card does not cover, with no figure', () => {
    const est = estimatePlan(boqOf(generated()), FIXTURE, { today: '2026-11-16' });
    expect(est.not_covered.length).toBeGreaterThan(0);
    const covered = new Set(est.lines.map((l) => l.boq_line_id));
    for (const g of est.not_covered) {
      expect(covered.has(g.boq_line_id)).toBe(false);
      expect(['flooring', 'skirting', 'wall_finish', 'doors']).not.toContain(g.category);
    }
    // Facts are never rated and never listed as gaps.
    for (const l of [...est.lines, ...est.not_covered])
      expect(['area', 'schedule']).not.toContain(l.category);
  });

  it('reads a metric card for an imperial BOQ through exact conversion', () => {
    const est = estimatePlan(boqOf(room(), 'imperial'), FIXTURE, { today: '2026-11-16' });
    const floor = est.lines.find((l) => l.category === 'flooring')!;
    expect(floor.unit).toBe('sq_ft');
    expect(floor.rated_unit).toBe('sq_m');
    expect(floor.rated_quantity).toBeCloseTo(8.32, 1);
  });

  it('flags lines on estimated lengths without widening them (D-DS-327)', () => {
    const boq = boqOf();
    const marked = {
      ...boq,
      rooms: boq.rooms.map((r) => ({
        ...r,
        lines: r.lines.map((l) => ({ ...l, caution: true })),
      })),
    };
    const plain = estimatePlan(boq, FIXTURE, { today: '2026-11-16' });
    const flagged = estimatePlan(marked, FIXTURE, { today: '2026-11-16' });
    expect(flagged.lines.map((l) => [l.low_paise, l.high_paise])).toEqual(
      plain.lines.map((l) => [l.low_paise, l.high_paise]),
    );
    expect(flagged.lines.every((l) => l.caution)).toBe(true);
  });

  it('says when the card is past its review date', () => {
    expect(estimatePlan(boqOf(), FIXTURE, { today: '2027-03-31' }).due_for_review).toBe(false);
    expect(estimatePlan(boqOf(), FIXTURE, { today: '2027-04-01' }).due_for_review).toBe(true);
  });
});

describe('budget choice (D-BF-1311)', () => {
  it('picks the marked item for the choice and never scales a figure', () => {
    const b = pickRate(FIXTURE, 'wall_finish', 'sq_m', 'budget_friendly')!;
    const p = pickRate(FIXTURE, 'wall_finish', 'sq_m', 'premium')!;
    expect([b.item_code, b.low_paise, b.high_paise, b.budget_note]).toEqual([
      'FX-PAINT-B',
      10_00,
      12_00,
      'applied',
    ]);
    expect([p.item_code, p.low_paise, p.high_paise]).toEqual(['FX-PAINT-P', 25_00, 40_00]);
  });

  it('with no choice, runs from the lowest to the highest marked item', () => {
    const n = pickRate(FIXTURE, 'wall_finish', 'sq_m', null)!;
    expect([n.low_paise, n.high_paise, n.budget_note]).toEqual([10_00, 40_00, 'not_chosen']);
  });

  it('an item with no split is the same for every choice', () => {
    for (const budget of ['budget_friendly', 'balanced', 'premium', null] as const) {
      const f = pickRate(FIXTURE, 'flooring', 'sq_m', budget)!;
      expect([f.low_paise, f.high_paise, f.budget_note]).toEqual([100_00, 150_00, 'no_split']);
    }
  });

  it('every band in the estimate equals quantity times one card rate', () => {
    const rates = new Map(FIXTURE.items.map((i) => [i.item_code, i]));
    for (const budget of ['budget_friendly', 'balanced', 'premium'] as const) {
      const est = estimatePlan(boqOf(generated()), FIXTURE, { today: '2026-11-16', budget });
      for (const l of est.lines) {
        const r = rates.get(l.item_code)!;
        expect(l.low_paise).toBe(lineAmount(l.rated_quantity, r.low_paise));
        expect(l.high_paise).toBe(lineAmount(l.rated_quantity, r.high_paise));
      }
    }
  });
});

describe('viewBands (BF-131 requirements 2 to 6)', () => {
  it('off keeps the BF-130 view; error gives the load-failed line', () => {
    const v = estimateView(room(), null, { units: 'metric' });
    expect(viewBands(v, { state: 'off' })).toEqual({ state: 'off' });
    expect(viewBands(v, { state: 'error' })).toEqual({
      state: 'error',
      line: 'Ranges could not be loaded. Quantities are still shown.',
    });
  });

  it('every figure carries its source, city and date', () => {
    const v = estimateView(generated(), { budget: 'comfort' }, { units: 'metric' });
    const b = viewBands(v, { state: 'ready', card: FIXTURE, today: '2026-11-16' });
    if (b.state !== 'ready') throw new Error('not ready');
    expect(Object.keys(b.bands).length).toBeGreaterThan(0);
    for (const band of Object.values(b.bands)) {
      expect(band.text).toMatch(
        /^Indicative estimate: ₹[\d,]+ to ₹[\d,]+\. Source: TEST FIXTURE, not a rate, Gurugram, 1 Apr 2026\.$/,
      );
      expect(band.spoken).toMatch(/^from ₹[\d,]+ to ₹[\d,]+$/);
    }
    expect(b.under_line).toBe(
      'These ranges come from a public works rate list, not from sellers. Ask for quotations before you decide.',
    );
    expect(b.stale_line).toBeNull();
    // Every trade line is either banded or not covered; facts are neither.
    const trades = [...v.building, ...v.interior].flatMap((g) => g.lines.map((l) => l.id));
    for (const id of trades) expect(Boolean(b.bands[id]) !== b.not_covered.has(id)).toBe(true);
    for (const l of v.about) expect(b.bands[l.id] ?? null).toBeNull();
  });

  it('EC-016: lines without a rate say "No rate yet" and the count is said once, with no total', () => {
    expect(BAND_COPY.not_covered).toBe('No rate yet. Ask for quotes.');
    expect(noRateCountLine(0)).toBeNull();
    expect(noRateCountLine(1)).toBe('1 line has no rate yet.');
    expect(noRateCountLine(7)).toBe('7 lines have no rate yet.');
    const v = estimateView(generated(), { budget: 'comfort' }, { units: 'metric' });
    const b = viewBands(v, { state: 'ready', card: FIXTURE, today: '2026-11-16' });
    if (b.state !== 'ready') throw new Error('not ready');
    expect(b.not_covered.size).toBeGreaterThan(0);
    expect(b.no_rate_line).toBe(noRateCountLine(b.not_covered.size));
    // No total of any kind, and no contingency or labour figure invented (spec 12.9 rule 3).
    expect(JSON.stringify(b)).not.toMatch(/total|contingency|labour/i);
  });

  it('the budget line follows the card: no split, or the choice applied', () => {
    const v = estimateView(room(), { budget: 'premium' }, { units: 'metric' });
    const b = viewBands(v, { state: 'ready', card: FIXTURE, today: '2026-11-16' });
    if (b.state !== 'ready') throw new Error('not ready');
    const lines = v.building.flatMap((g) => g.lines);
    const floor = lines.find((l) => l.category === 'flooring')!;
    const paint = lines.find((l) => l.category === 'wall_finish')!;
    expect(b.bands[floor.id]!.budget_line).toBe(BAND_COPY.no_split);
    expect(b.bands[paint.id]!.budget_line).toBeNull();
  });

  it('a stale card says so', () => {
    const v = estimateView(room(), null, { units: 'metric' });
    const b = viewBands(v, { state: 'ready', card: FIXTURE, today: '2027-05-01' });
    expect(b.state === 'ready' && b.stale_line).toBe('This rate list is due to be checked again.');
  });

  it('bandLine never says price, cost will be, or book now', () => {
    const s = [bandLine(1, 2, FIXTURE), ...Object.values(BAND_COPY)].join(' ');
    expect(s).not.toMatch(/\bprice\b|cost will be|book now/i);
  });

  it('newestCard picks the latest effective date', () => {
    const a = { effective_date: '2026-01-01', published_at: '2026-11-01T00:00:00.000Z' };
    const b = { effective_date: '2026-04-01', published_at: '2026-10-01T00:00:00.000Z' };
    expect(newestCard([a, b])).toBe(b);
    expect(newestCard([])).toBeNull();
  });
});

describe('no AI (D-DS-074)', () => {
  it('estimate.ts imports nothing from the AI package', () => {
    const src = readFileSync(join(__dirname, 'estimate.ts'), 'utf8');
    expect(src).not.toMatch(/@tatva\/ai|from '\.\.\/ai/);
  });
});
