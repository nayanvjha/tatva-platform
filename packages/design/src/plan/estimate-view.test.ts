import {
  BoqCategory,
  BudgetBand,
  InterpretResult,
  type PlanFurniture,
  type PlanScene,
} from '@tatva/contracts';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { applyPlanCommand } from './commands';
import {
  BUDGET_CHOICE_BAND,
  BUDGET_CHOICE_LABEL,
  budgetAssumption,
  budgetChoiceOf,
  costAnswer,
  ESTIMATE_ANSWER_SOURCE,
  ESTIMATE_COPY,
  ESTIMATE_TRADE_OF,
  ESTIMATE_TRADE_ORDER,
  estimateView,
  FIGURE_LABELS,
  isCostQuestion,
  isEstimateAnswer,
} from './estimate-view';
import { viewBands } from './estimate';
import { generatePlans } from './generate';
import { DEFAULT_BRIEF } from './language';
import { createBlankPlan } from './model';

/**
 * BF-130: the honest estimate view. Every BOQ category is placed, building and interior are kept
 * apart, the budget reads as a choice on the existing enum, the four labels carry their
 * availability, and no money appears in the file or in anything the view returns.
 */

const HERE = __dirname;

/**
 * `MONEY_RE` exactly as `packages/ai/src/hooks.ts` builds it (the design package does not depend
 * on `@tatva/ai`, so the regular expression is rebuilt from that file's own source text).
 */
function moneyRe(): RegExp {
  const src = readFileSync(join(HERE, '../../../ai/src/hooks.ts'), 'utf8');
  const m = /const BUDGET_RE =\s*\/(.+)\/i;/.exec(src);
  if (!m) throw new Error('BUDGET_RE not found in packages/ai/src/hooks.ts');
  const budget = new RegExp(m[1]!, 'i');
  expect(src).toContain('|लाख|करोड़');
  return new RegExp(`${budget.source.replace(String.raw`|\bbudget\b`, '')}|लाख|करोड़`, 'i');
}

/** BF-130 requirement 7: MONEY_RE plus the rupee sign, Rs and a digit, INR, lakh, crore, per sq. */
const MONEY_PATTERNS: readonly RegExp[] = [
  /₹/,
  /\bRs\.?\s?\d/i,
  /\bINR\b/i,
  /lakh/i,
  /crore/i,
  /per sq/i,
];

function moneyIn(text: string, re: RegExp): string | null {
  for (const p of [re, ...MONEY_PATTERNS]) {
    const m = p.exec(text);
    if (m) return `${p.source}: "${text.slice(Math.max(0, m.index - 20), m.index + 20)}"`;
  }
  return null;
}

/** Every string value in a value, each scanned on its own (numbers are quantities). */
function strings(v: unknown, out: string[] = []): string[] {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) v.forEach((x) => strings(x, out));
  else if (v && typeof v === 'object') Object.values(v).forEach((x) => strings(x, out));
  return out;
}

function rect(plan: PlanScene, x: number, w: number, name: string): PlanScene {
  return applyPlanCommand(plan, {
    type: 'add_rect_room',
    x_mm: x,
    y_mm: 0,
    w_mm: w,
    h_mm: 3_000,
    name,
    room_type: 'bedroom',
  });
}

function bed(id: string, x: number, y: number): PlanFurniture {
  return {
    id,
    level_id: 'l1',
    item: { kind: 'demo_template', ref: 'bed-queen', variant_ref: null, label: 'Queen bed' },
    category: 'bed',
    x_mm: x,
    y_mm: y,
    rotation_deg: 0,
    size: { width_mm: 1_600, depth_mm: 2_000, height_mm: 900, source: 'demo_template', note: null },
    elevation_mm: 0,
    front_access: 'none',
    floor_layer: false,
    layer_id: null,
    locked: false,
  };
}

const generated = () => {
  const res = generatePlans(DEFAULT_BRIEF);
  if (!res.ok) throw new Error('generator refused');
  return res.variants[0]!.scene;
};

describe('BF-130 trade mapping (D-BF-1300)', () => {
  it('places every BoqCategory in building, interior or facts', () => {
    for (const c of BoqCategory.options) expect(ESTIMATE_TRADE_OF[c], c).toBeDefined();
    expect(Object.keys(ESTIMATE_TRADE_OF).sort()).toEqual([...BoqCategory.options].sort());
  });

  it('every trade (not a fact) has a place in the trade order', () => {
    const trades = BoqCategory.options.filter((c) => ESTIMATE_TRADE_OF[c] !== 'facts');
    expect([...ESTIMATE_TRADE_ORDER].sort()).toEqual([...trades].sort());
  });

  it('follows the table: walls to ceiling are building, furniture and electrical interior', () => {
    expect(
      ['walls', 'doors', 'windows', 'ventilators', 'flooring', 'skirting', 'wall_finish', 'ceiling']
        .map((c) => ESTIMATE_TRADE_OF[c as BoqCategory])
        .every((s) => s === 'building'),
    ).toBe(true);
    expect(ESTIMATE_TRADE_OF.furniture).toBe('interior');
    expect(ESTIMATE_TRADE_OF.electrical).toBe('interior');
    expect(ESTIMATE_TRADE_OF.area).toBe('facts');
    expect(ESTIMATE_TRADE_OF.schedule).toBe('facts');
  });
});

describe('BF-130 estimate view', () => {
  it('shows building and interior work apart, with facts under About your home', () => {
    const scene = generated();
    const v = estimateView(scene, null, { units: 'metric' });
    expect(v.empty).toBe(false);
    expect(v.building.length).toBeGreaterThan(0);
    for (const g of v.building) expect(ESTIMATE_TRADE_OF[g.category]).toBe('building');
    for (const g of v.interior) expect(ESTIMATE_TRADE_OF[g.category]).toBe('interior');
    expect(v.about.length).toBeGreaterThan(0);
    for (const l of v.about) expect(ESTIMATE_TRADE_OF[l.category]).toBe('facts');
    expect(v.building[0]!.title).toBe('Walls and masonry');
    // Every BOQ line appears exactly once.
    const all = [
      ...v.building.flatMap((g) => g.lines),
      ...v.interior.flatMap((g) => g.lines),
      ...v.about,
    ];
    const boqLines = [...v.boq.rooms.flatMap((r) => r.lines), ...v.boq.home_lines];
    expect(all.map((l) => l.id).sort()).toEqual(boqLines.map((l) => l.id).sort());
  });

  it('labels every line "Rule-calculated quantity" and keeps quantity, unit and caution', () => {
    let scene = generated();
    scene = applyPlanCommand(scene, {
      type: 'set_wall_source',
      ids: [scene.walls[0]!.id],
      source: 'ai_estimate',
    });
    const v = estimateView(scene, null, { units: 'imperial' });
    const lines = [...v.building.flatMap((g) => g.lines), ...v.about];
    for (const l of lines) {
      expect(l.label).toBe('Rule-calculated quantity');
      expect(l.quantity).toBeGreaterThanOrEqual(0);
      expect(l.unit_label.length).toBeGreaterThan(0);
    }
    expect(lines.some((l) => l.caution)).toBe(true);
    expect(v.units).toBe('imperial');
    expect(ESTIMATE_COPY.caution).toBe('Rests on estimated lengths: measure before ordering');
  });

  it('interior lists furniture when placed; electrical stays a note', () => {
    let p = rect(createBlankPlan('Flat'), 0, 4_000, 'Bedroom');
    let v = estimateView(p, null);
    expect(v.interior).toEqual([]);
    expect(v.notes).toContain('Electrical points are not modelled in plans yet.');
    p = { ...p, furniture: [bed('f1', 1_000, 1_000)] };
    v = estimateView(p, null);
    expect(v.interior.map((g) => g.category)).toEqual(['furniture']);
    expect(v.interior[0]!.lines[0]).toMatchObject({ item: 'Queen bed', quantity: 1 });
  });

  it('an empty plan is empty, with no lines', () => {
    const v = estimateView(createBlankPlan('Blank'), null);
    expect(v).toMatchObject({ empty: true, building: [], interior: [], about: [], notes: [] });
    expect(ESTIMATE_COPY.empty).toBe('Make or open a design first.');
  });

  it('a room that cannot be measured is listed and the rest still shows', () => {
    let p = rect(createBlankPlan('Flat'), 0, 3_000, 'Bedroom');
    p = applyPlanCommand(p, {
      type: 'add_room',
      name: 'Terrace',
      room_type: 'balcony',
      x_mm: 20_000,
      y_mm: 20_000,
    });
    const v = estimateView(p, null);
    expect(v.unmeasured.map((u) => u.room)).toEqual(['Terrace']);
    expect(v.building.length).toBeGreaterThan(0);
  });
});

describe('BF-130 budget choice (D-BF-1301)', () => {
  it('maps the three choices onto the existing enum, with no new value', () => {
    expect(BUDGET_CHOICE_BAND).toEqual({
      budget_friendly: 'essential',
      balanced: 'comfort',
      premium: 'premium',
    });
    for (const b of Object.values(BUDGET_CHOICE_BAND)) expect(BudgetBand.options).toContain(b);
  });

  it('reads every stored band: luxury as Premium, unknown as not chosen', () => {
    expect(BudgetBand.options.map((b) => BUDGET_CHOICE_LABEL[budgetChoiceOf(b)])).toEqual([
      'Not chosen yet',
      'Budget-friendly',
      'Balanced',
      'Premium',
      'Premium',
    ]);
    expect(budgetChoiceOf(null)).toBe('not_chosen');
  });

  it('is shown as a choice used later, never as a price level', () => {
    expect(budgetAssumption('comfort').line).toBe(
      'Your budget choice: Balanced. Your choice, used later for estimates.',
    );
    const v = estimateView(generated(), { budget: 'essential' });
    expect(v.budget).toMatchObject({ choice: 'budget_friendly', label: 'Budget-friendly' });
    // The brief's band is read when there are no requirements.
    const scene = generated();
    const fromBrief = estimateView(
      { ...scene, brief: { ...scene.brief!, budget: 'luxury' } },
      null,
    );
    expect(fromBrief.budget.label).toBe('Premium');
    expect(estimateView(createBlankPlan('x'), null).budget.label).toBe('Not chosen yet');
  });
});

describe('BF-130 the four labels (D-BF-1303)', () => {
  it('names the four kinds with their meanings and availability; only one is available', () => {
    expect(FIGURE_LABELS.map((l) => `${l.name}: ${l.meaning}`)).toEqual([
      "Rule-calculated quantity: measured from your plan by Tatva's rules.",
      'Indicative estimate: a rupee range from approved rate data. Not available yet.',
      'Vendor-confirmed price: an amount a seller has confirmed for a product. Not available yet.',
      'Professional quotation: a written quotation from your architect or contractor.',
    ]);
    expect(FIGURE_LABELS.filter((l) => l.available).map((l) => l.kind)).toEqual(['rule_quantity']);
    expect(ESTIMATE_COPY.rupee_line).toBe('Rupee estimates arrive once rate data is approved');
  });

  it('says "price" only inside the label name "Vendor-confirmed price"', () => {
    const v = estimateView(generated(), { budget: 'comfort' });
    const all = [...strings(ESTIMATE_COPY), ...strings({ ...v, boq: null })];
    for (const s of all) {
      const rest = s.split('Vendor-confirmed price').join('');
      expect(rest, s).not.toMatch(/price/i);
    }
  });
});

describe('BF-130 no money anywhere', () => {
  const re = moneyRe();

  it('the scan catches money (the patterns work)', () => {
    for (const bad of [
      '₹ 12,000',
      'Rs 500',
      'INR',
      '2 lakh',
      'one crore',
      '1,200 per sq ft',
      '5 लाख',
    ])
      expect(moneyIn(bad, re), bad).not.toBeNull();
  });

  it('estimate-view.ts has no money figure or word', () => {
    const src = readFileSync(join(HERE, 'estimate-view.ts'), 'utf8');
    for (const line of src.split('\n')) expect(moneyIn(line, re), line).toBeNull();
  });

  it('nothing the view returns holds money, in either unit', () => {
    for (const units of ['metric', 'imperial'] as const)
      for (const budget of BudgetBand.options) {
        const v = estimateView(generated(), { budget }, { units });
        for (const s of strings({ ...v, boq: null })) expect(moneyIn(s, re), s).toBeNull();
      }
    for (const s of strings(ESTIMATE_COPY)) expect(moneyIn(s, re), s).toBeNull();
  });

  it('never carries a price, rate, amount or currency field', () => {
    const v = estimateView(generated(), null);
    const keys = new Set<string>();
    const walk = (x: unknown) => {
      if (Array.isArray(x)) x.forEach(walk);
      else if (x && typeof x === 'object')
        for (const [k, val] of Object.entries(x)) {
          keys.add(k);
          walk(val);
        }
    };
    walk({ ...v, boq: null });
    for (const k of keys) expect(k).not.toMatch(/price|rate|amount|currency|total|cost/i);
  });
});

describe('BF-130 the cost question (D-BF-1302)', () => {
  const asks = [
    'how much will it cost?',
    'How much will my house cost',
    'how much would it cost to build this',
    'what is the cost',
    "what's the total cost?",
    'cost estimate',
    'Can I get a cost estimate please',
    'What will it take to build?',
    'budget kitna lagega',
    'kitna kharcha hoga',
    'kharcha kitna hoga?',
    'कितना खर्चा होगा',
    'घर बनाने में खर्च कितना आएगा',
  ];
  const notAsks = [
    'a more affordable option',
    'show me a cheaper design',
    'make the kitchen 2 ft bigger',
    'budget friendly 3BHK on a 30 by 40 plot',
    'how much space does the living room have',
    '',
  ];

  it.each(asks)('"%s" is a cost question', (t) => expect(isCostQuestion(t)).toBe(true));
  it.each(notAsks)('"%s" is not a cost question', (t) => expect(isCostQuestion(t)).toBe(false));

  it('answers with the existing answer outcome that opens the view', () => {
    const a = costAnswer('how much will it cost?')!;
    expect(InterpretResult.parse(a)).toEqual(a);
    expect(a).toEqual({
      kind: 'answer',
      reader: 'rule',
      text: 'Here is what Tatva can measure today. Rupee estimates arrive once rate data is approved.',
      sources: [ESTIMATE_ANSWER_SOURCE],
    });
    expect(isEstimateAnswer(a)).toBe(true);
    expect(isEstimateAnswer({ kind: 'answer', reader: 'rule', text: 'x', sources: [] })).toBe(
      false,
    );
    expect(costAnswer('make the kitchen bigger')).toBeNull();
  });
});

describe('BF-131 bands on the estimate view (D-BF-1310, D-BF-1311)', () => {
  // TEST FIXTURE, not a rate: made-up figures for one trade, from no source.
  const card = {
    id: '00000000-0000-4000-8000-000000000132',
    title: 'TEST FIXTURE, not a rate',
    source_kind: 'public_works_schedule' as const,
    source_name: 'Test fixture schedule',
    source_url: 'https://example.test/fixture',
    edition: 'Fixture edition',
    city_slug: 'gurugram',
    city_name: 'Gurugram',
    effective_date: '2026-04-01',
    review_by: '2027-03-31',
    band_method: 'Fixture only.',
    published_at: '2026-11-16T00:00:00.000Z',
    items: [
      {
        item_code: 'FX-1',
        category: 'flooring' as const,
        description: 'TEST FIXTURE',
        unit: 'sq_m' as const,
        budget_band: null,
        low_paise: 100,
        high_paise: 300,
        notes: '',
      },
    ],
  };

  it('shows a figure only with its source line, and no total', () => {
    const v = estimateView(generated(), null, { units: 'metric' });
    const b = viewBands(v, { state: 'ready', card, today: '2026-11-16' });
    if (b.state !== 'ready') throw new Error('not ready');
    for (const band of Object.values(b.bands)) expect(band.text).toContain('Source: ');
    expect(JSON.stringify(Object.keys(b))).not.toMatch(/total/i);
  });

  it('the budget choice never scales a figure', () => {
    const figures = (budget: BudgetBand) => {
      const v = estimateView(generated(), { budget }, { units: 'metric' });
      const b = viewBands(v, { state: 'ready', card, today: '2026-11-16' });
      if (b.state !== 'ready') throw new Error('not ready');
      return Object.values(b.bands).map((x) => [x.low_paise, x.high_paise]);
    };
    const first = figures('essential');
    for (const budget of BudgetBand.options) expect(figures(budget)).toEqual(first);
  });

  it('with rates off, the view and its rupee line are unchanged', () => {
    const v = estimateView(generated(), null, { units: 'metric' });
    expect(viewBands(v, { state: 'off' })).toEqual({ state: 'off' });
    expect(ESTIMATE_COPY.rupee_line).toBe('Rupee estimates arrive once rate data is approved');
  });
});
