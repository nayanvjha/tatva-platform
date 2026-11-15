import { type HomeRequirements, RequirementPatch } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { applyRequirementPatch, emptyRequirements } from '../requirements';
import { PLANNED_QUESTION_TEXT, planQuestions, plotOptionsFromArea } from './questions';
import { readRequirementsByGrammar } from './read-requirements';

/** BF-031: the question planner (D-BF-0315, D-BF-0316). */

// BF-121: the optional city question comes last; these essential-question tests mark it asked.
const none = { asked: ['city' as const], notSure: [] };

/** Answer every question with its first option until none is left; the fields in order. */
function walk(text: string): string[] {
  const r = readRequirementsByGrammar(text);
  let req = r.requirements;
  const fields: string[] = [];
  for (let i = 0; i < 10; i++) {
    const q = planQuestions(req, { asked: ['city'], notSure: [], pending: r.pending });
    if (!q) break;
    fields.push(q.field);
    req = applyRequirementPatch(req, q.options[0]!.patch, 'answered').requirements;
  }
  return fields;
}

describe('order', () => {
  it('plot, floors, bedrooms, parking (pending), facing (Vastu)', () => {
    expect(walk('A house with parking, as per vastu')).toEqual([
      'plot',
      'floors',
      'bedrooms',
      'parking_cars',
      'facing',
    ]);
  });

  it('with no plot in the words the first question is the plot, and it blocks', () => {
    const q = planQuestions(readRequirementsByGrammar('3BHK G+1 house').requirements, none)!;
    expect(q.field).toBe('plot');
    expect(q.blocking).toBe(true);
    expect(q.text).toBe(PLANNED_QUESTION_TEXT.plot);
    expect(q.notSureText).toBe(PLANNED_QUESTION_TEXT.plotNotSure);
    expect(q.options.map((o) => o.label)).toEqual([
      '20 x 30 ft',
      '30 x 40 ft',
      '30 x 50 ft',
      '40 x 60 ft',
    ]);
    expect(q.options.map((o) => o.picture)).toEqual([
      'plot-20x30',
      'plot-30x40',
      'plot-30x50',
      'plot-40x60',
    ]);
    expect(q.allowNotSure).toBe(true);
    expect(q.allowType).toBe(true);
  });

  it('a flat gets the flat wording and skips floors', () => {
    const fields = walk('A flat');
    expect(fields).toEqual(['plot', 'bedrooms']);
    const q = planQuestions(readRequirementsByGrammar('A flat').requirements, none)!;
    expect(q.text).toBe(PLANNED_QUESTION_TEXT.plotFlat);
  });

  it('returns null when nothing essential is missing', () => {
    const r = readRequirementsByGrammar('3BHK house, 30 x 40 ft, two floors, no vastu');
    expect(planQuestions(r.requirements, { ...none, pending: r.pending })).toBeNull();
  });
});

describe('skipping', () => {
  const req = readRequirementsByGrammar('A house').requirements;
  it('skips fields already asked or marked not sure', () => {
    expect(planQuestions(req, { asked: ['plot'], notSure: [] })!.field).toBe('floors');
    expect(planQuestions(req, { asked: [], notSure: ['plot', 'floors'] })!.field).toBe('bedrooms');
    expect(
      planQuestions(req, { asked: ['plot', 'floors', 'bedrooms', 'city'], notSure: [] }),
    ).toBeNull();
  });

  it('skips a field with a said or answered source', () => {
    const r = applyRequirementPatch(
      req,
      {
        floors: { count: 2, layout: 'g_plus' },
        quotes: [{ field: 'floors', quote: 'Two floors' }],
      },
      'answered',
    ).requirements;
    expect(planQuestions(r, { asked: ['plot'], notSure: [] })!.field).toBe('bedrooms');
  });
});

describe('parking and facing', () => {
  it('asks parking only when pending and still null', () => {
    const bare = readRequirementsByGrammar('3BHK G+1 house, 30 x 40 ft, with parking');
    expect(planQuestions(bare.requirements, { ...none, pending: bare.pending })!.field).toBe(
      'parking_cars',
    );
    expect(planQuestions(bare.requirements, none)).toBeNull();
    const counted = readRequirementsByGrammar('3BHK G+1 house, 30 x 40 ft, two car parking');
    expect(planQuestions(counted.requirements, { ...none, pending: counted.pending })).toBeNull();
    const q = planQuestions(bare.requirements, { ...none, pending: ['parking_cars'] })!;
    expect(q.text).toBe(PLANNED_QUESTION_TEXT.parking);
    expect(q.options.map((o) => [o.label, o.picture])).toEqual([
      ['One car', 'parking-1'],
      ['Two cars', 'parking-2'],
      ['No parking after all', 'parking-0'],
    ]);
  });

  it('asks the facing only with Vastu or a light wish', () => {
    const base = '3BHK G+1 house, 30 x 40 ft';
    expect(planQuestions(readRequirementsByGrammar(base).requirements, none)).toBeNull();
    for (const t of [
      `${base}, vastu if possible`,
      `${base}, as per vastu`,
      `${base}. We want morning sunlight in the kitchen.`,
    ]) {
      const q = planQuestions(readRequirementsByGrammar(t).requirements, none);
      expect(q?.field, t).toBe('facing');
      expect(q!.options.map((o) => o.picture)).toEqual([
        'compass-n',
        'compass-e',
        'compass-s',
        'compass-w',
      ]);
    }
    expect(
      planQuestions(readRequirementsByGrammar(`${base}, no vastu`).requirements, none),
    ).toBeNull();
  });

  it('never asks budget, kitchen, bathrooms, home kind or Vastu mode', () => {
    const seen = new Set(walk('hello there friends'));
    for (const f of ['budget', 'kitchen', 'bathrooms', 'home', 'vastu_mode', 'vastu'])
      expect(seen.has(f), f).toBe(false);
  });
});

describe('plot from an area (D-BF-0316)', () => {
  it('options multiply exactly to the stated area', () => {
    for (const [value, unit] of [
      [1200, 'sq_ft'],
      [1500, 'sq_ft'],
      [2400, 'sq_ft'],
      [150, 'sq_yd'],
      [200, 'sq_yd'],
    ] as const) {
      const opts = plotOptionsFromArea({ value, unit });
      expect(opts.length, `${value}`).toBeGreaterThan(0);
      expect(opts.length).toBeLessThanOrEqual(4);
      const sqft = unit === 'sq_yd' ? value * 9 : value;
      for (const o of opts) {
        const [w, d] = o.label.split(' x ').map((x) => Number.parseFloat(x));
        expect(w! * d!).toBe(sqft);
        expect([20, 25, 30, 40, 50]).toContain(w);
        expect(d).toBeGreaterThanOrEqual(20);
        expect(d).toBeLessThanOrEqual(200);
      }
    }
    const m = plotOptionsFromArea({ value: 108, unit: 'sq_m' });
    expect(m.map((o) => o.label)).toEqual(['6 x 18 m', '9 x 12 m', '12 x 9 m']);
    for (const o of m) {
      const [w, d] = o.label.split(' x ').map((x) => Number.parseFloat(x));
      expect(w! * d!).toBe(108);
    }
  });

  it("the area variant names the area in the person's unit", () => {
    const r = readRequirementsByGrammar('1200 sq ft plot, 3BHK');
    const q = planQuestions(r.requirements, none)!;
    expect(q.field).toBe('plot');
    expect(q.text).toBe(
      'You said your plot is 1,200 sq ft. How wide is it at the front, and how deep?',
    );
    expect(q.options.map((o) => o.label)).toEqual([
      '20 x 60 ft',
      '25 x 48 ft',
      '30 x 40 ft',
      '40 x 30 ft',
    ]);
  });

  it('gaj has no options and asks for feet or metres', () => {
    const q = planQuestions(readRequirementsByGrammar('200 gaj plot').requirements, none)!;
    expect(q.field).toBe('plot');
    expect(q.text).toBe(PLANNED_QUESTION_TEXT.plotGaj);
    expect(q.options).toEqual([]);
    expect(q.blocking).toBe(true);
  });
});

describe('options', () => {
  it('every option patch is a valid patch and applies as answered', () => {
    let req: HomeRequirements = emptyRequirements();
    req = {
      ...req,
      vastu_mode: 'follow',
      sources: { vastu_mode: { kind: 'said', quote: 'vastu' } },
    };
    const state = { pending: ['parking_cars' as const] };
    for (let i = 0; i < 6; i++) {
      const q = planQuestions(req, { asked: ['city'], notSure: [], pending: state.pending });
      if (!q) break;
      for (const o of q.options) {
        expect(RequirementPatch.safeParse(o.patch).success, o.id).toBe(true);
        const applied = applyRequirementPatch(req, o.patch, 'answered');
        expect(applied.dropped, o.id).toEqual([]);
        expect(applied.requirements.sources[q.field]).toEqual({ kind: 'answered', quote: o.label });
      }
      req = applyRequirementPatch(req, q.options[0]!.patch, 'answered').requirements;
    }
    expect(planQuestions(req, { asked: ['city'], notSure: [], pending: state.pending })).toBeNull();
  });

  it('floors and bedrooms use the exact strings and picture keys', () => {
    const req = readRequirementsByGrammar('A house, 30 x 40 ft').requirements;
    const f = planQuestions(req, none)!;
    expect(f.text).toBe('How many floors would you like?');
    expect(f.options.map((o) => [o.label, o.picture])).toEqual([
      ['One floor', 'floors-1'],
      ['Two floors (ground and first)', 'floors-2'],
      ['Three floors (ground and two more)', 'floors-3'],
    ]);
    const b = planQuestions(req, { asked: ['floors'], notSure: [] })!;
    expect(b.text).toBe('How many bedrooms would you like?');
    expect(b.options.map((o) => [o.label, o.picture])).toEqual([
      ['1 bedroom', 'bedrooms-1'],
      ['2 bedrooms', 'bedrooms-2'],
      ['3 bedrooms', 'bedrooms-3'],
      ['4 bedrooms', 'bedrooms-4'],
    ]);
  });

  it('a bedroom count dropped as out of range is asked', () => {
    const r = readRequirementsByGrammar('6BHK house, 40 x 60 ft, single storey');
    expect(planQuestions(r.requirements, none)!.field).toBe('bedrooms');
  });
});
