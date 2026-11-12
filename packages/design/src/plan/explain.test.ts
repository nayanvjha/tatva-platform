import type { PlanBrief, PlanFinding } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { vastuWordingOk } from './india';
import {
  adviceIn,
  checkModelExplanation,
  explainFinding,
  explainVariant,
  explanationInputs,
  findingForWhyQuestion,
  NO_EXPLANATION_TEXT,
  untracedNumbers,
} from './explain';
import { generatePlans } from './generate';
import { generatePlansV2 } from './generate-v2';
import { CORPUS } from './robustness/corpus';
import { PLAN_RULE_IDS, planRuleEntry } from './rule-catalogue';
import { validatePlan } from './validate';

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

const kitchen: PlanFinding = {
  rule_id: 'RM-02',
  severity: 'warning',
  basis: 'regulation',
  message: 'Kitchen: about 4.9 m² inside the walls, under 5.5 m². Flag for professional review.',
  element_ids: ['room2'],
  source: planRuleEntry('RM-02')!.source,
};

/** Every finding the checker raises on the geometry corpus and on generated plans. */
function realFindings() {
  const out: { finding: PlanFinding; names: Record<string, string> }[] = [];
  const names = (p: { rooms: { id: string; name: string }[] }) =>
    Object.fromEntries(p.rooms.map((r) => [r.id, r.name]));
  for (const fx of CORPUS)
    for (const finding of validatePlan(fx.plan)) out.push({ finding, names: names(fx.plan) });
  const g = generatePlans(brief({ bedrooms: 3, facing: 'east', vastu: true }));
  if (g.ok)
    for (const v of g.variants)
      for (const finding of validatePlan(v.scene)) out.push({ finding, names: names(v.scene) });
  return out;
}

describe('explainFinding (DS-046)', () => {
  it('cites only the finding rule id, keeps its message and adds the catalogue words', () => {
    const e = explainFinding(kitchen, { room2: 'Kitchen' });
    expect(e.reader).toBe('rules');
    expect(e.citations).toEqual([{ rule_id: 'RM-02' }]);
    expect(e.text.startsWith(kitchen.message)).toBe(true);
    expect(e.text).toContain('What this check looks at:');
    expect(e.text).not.toContain('It is about Kitchen');
  });

  it('every real finding: own id only, numbers traced to the finding and catalogue, no advice, under 600', () => {
    const all = realFindings();
    expect(all.length).toBeGreaterThan(50);
    for (const { finding, names } of all) {
      const e = explainFinding(finding, names);
      expect(e.citations).toEqual([{ rule_id: finding.rule_id }]);
      expect(e.text.length).toBeLessThanOrEqual(600);
      const entry = planRuleEntry(finding.rule_id)!;
      const inputs = [finding.message, entry.what_it_checks, entry.why_it_matters].join(' ');
      expect(untracedNumbers(e.text, inputs), e.text).toEqual([]);
      expect(adviceIn(e.text), e.text).toEqual([]);
    }
  });

  it('every catalogue entry explains without advice or em dashes', () => {
    for (const id of PLAN_RULE_IDS) {
      const e = explainFinding(
        { ...kitchen, rule_id: id, message: 'Something was found.', element_ids: [] },
        {},
      );
      expect(adviceIn(e.text), id).toEqual([]);
      expect(e.text).not.toMatch(/—/);
    }
  });

  it('Vastu is worded as a preference, never a rule', () => {
    for (const id of ['PL-VASTU-01', 'PL-VASTU-02', 'PL-VASTU-03']) {
      const e = explainFinding(
        {
          rule_id: id,
          severity: 'info',
          basis: 'preference',
          message:
            'Vastu preference: Kitchen in the south-east part of the home. Kitchen is in the north-west.',
          element_ids: ['room2'],
          source: planRuleEntry(id)!.source,
        },
        { room2: 'Kitchen' },
      );
      expect(e.text).toContain('a preference, not a building rule');
      expect(vastuWordingOk(e.text)).toBe(true);
    }
  });

  it('names a room the message does not, capped and cleaned', () => {
    const e = explainFinding(
      {
        ...kitchen,
        rule_id: 'PL-GEO-02',
        message: 'Two walls lie on top of each other.',
        element_ids: ['room9'],
      },
      { room9: `Study\u0007${'x'.repeat(100)}` },
    );
    expect(e.text).toContain('It is about Study');
    expect(e.text).not.toContain('\u0007');
    expect(e.text).not.toContain('x'.repeat(60));
  });

  it('an unknown rule id answers the fixed copy with no citation', () => {
    const e = explainFinding({ ...kitchen, rule_id: 'PL-NEW-99' });
    expect(e).toEqual({ text: NO_EXPLANATION_TEXT, citations: [], reader: 'rules' });
  });

  it('a very long message is cut at a sentence end, within 600 characters', () => {
    const long = `${'A long sentence about the site. '.repeat(30)}`;
    const e = explainFinding({ ...kitchen, message: long });
    expect(e.text.length).toBeLessThanOrEqual(600);
    expect(e.text.endsWith('.')).toBe(true);
  });
});

describe('explainVariant (DS-046)', () => {
  it('v1: title, description, facing only when set, own finding ids and PL-GEN-ROOMS', () => {
    for (const b of [brief(), brief({ facing: 'east', vastu: true })]) {
      const res = generatePlans(b);
      expect(res.ok).toBe(true);
      if (!res.ok) continue;
      for (const v of res.variants) {
        const findings = validatePlan(v.scene);
        const before = JSON.stringify(v);
        const e = explainVariant({ ...v, findings }, b);
        expect(JSON.stringify(v)).toBe(before);
        expect(e.text.startsWith(v.title)).toBe(true);
        const allowed = new Set(['PL-GEN-ROOMS', ...findings.map((f) => f.rule_id)]);
        for (const c of e.citations) expect(allowed.has(c.rule_id), c.rule_id).toBe(true);
        expect(e.citations[0]).toEqual({ rule_id: 'PL-GEN-ROOMS' });
        if (b.facing) expect(e.text).toContain('faces east');
        else expect(e.text).toContain('assumes no direction');
        expect(adviceIn(e.text)).toEqual([]);
        expect(e.text.length).toBeLessThanOrEqual(600);
      }
    }
  });

  it('v2: the score reasons are its reasons and it cites PL-GEN-SCORE', () => {
    const res = generatePlansV2({
      brief: brief({ bedrooms: 3, plot_width_mm: 10_000, plot_depth_mm: 15_000 }),
      site: null,
    });
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const v = res.variants[0]!;
    const e = explainVariant({ ...v, findings: validatePlan(v.scene) }, brief());
    expect(e.citations.map((c) => c.rule_id)).toContain('PL-GEN-SCORE');
    const good = v.reasons.find((r) => r.tone === 'good');
    if (good) expect(e.text.toLowerCase()).toContain(good.text.slice(1, 20).toLowerCase());
  });

  it('a layout with no findings says so', () => {
    const e = explainVariant(
      { key: 'A', title: 'Living at the front', description: 'Living first.', findings: [] },
      null,
    );
    expect(e.text).toContain('The checks flag nothing on this layout.');
    expect(e.citations).toEqual([{ rule_id: 'PL-GEN-ROOMS' }]);
  });
});

describe('checkModelExplanation (DS-046)', () => {
  const template = explainFinding(kitchen, { room2: 'Kitchen' });
  const inputs = explanationInputs(template, [kitchen.message]);
  const out = (text: string, rule_id = 'RM-02') => ({
    explanations: [{ rule_id, text }],
    flags: { injection_suspected: false },
  });

  it('accepts a rewording that uses only its inputs, as reader model', () => {
    const r = checkModelExplanation(
      out(
        'The kitchen is about 4.9 m², under the 5.5 m² minimum in the building code table Tatva uses.',
      ),
      ['RM-02'],
      inputs,
    );
    expect(r.ok).toBe(true);
    if (r.ok)
      expect(r.explanation).toMatchObject({ reader: 'model', citations: [{ rule_id: 'RM-02' }] });
  });

  it('refuses a foreign rule id, advice, an invented source and an unsourced number', () => {
    expect(checkModelExplanation(out('Small kitchen.', 'RM-09'), ['RM-02'], inputs)).toMatchObject({
      ok: false,
      refusal: 'unknown_rule',
    });
    expect(
      checkModelExplanation(out('Widen it and it will be compliant.'), ['RM-02'], inputs),
    ).toMatchObject({
      ok: false,
      refusal: 'advice',
    });
    expect(checkModelExplanation(out('The NBC sets this.'), ['RM-02'], inputs)).toMatchObject({
      ok: false,
      refusal: 'invented_source',
    });
    expect(checkModelExplanation(out('It needs about 7 m².'), ['RM-02'], inputs)).toMatchObject({
      ok: false,
      refusal: 'unsourced_number',
      detail: ['7'],
    });
    expect(
      checkModelExplanation(
        { explanations: [], flags: { injection_suspected: false } },
        ['RM-02'],
        inputs,
      ),
    ).toMatchObject({ ok: false, refusal: 'empty' });
  });

  it('reads numbers by value and skips digits inside rule ids', () => {
    expect(untracedNumbers('About 1,000 mm (RM-04).', 'width 1000 mm')).toEqual([]);
    expect(untracedNumbers('Room 3BHK', 'nothing')).toEqual(['3']);
  });
});

describe('findingForWhyQuestion (DS-046)', () => {
  const plan = {
    rooms: [
      { id: 'room1', name: 'Living', type: 'living' },
      { id: 'room2', name: 'Kitchen', type: 'kitchen' },
      { id: 'room3', name: "Asha's room", type: 'bedroom' },
    ],
  } as never;
  const win = { ...kitchen, rule_id: 'PL-WIN-01', severity: 'info' as const };

  it('routes a why question that names a room with a finding, most severe first', () => {
    expect(findingForWhyQuestion('why is the kitchen flagged?', plan, [win, kitchen])).toEqual({
      finding: kitchen,
    });
    expect(
      findingForWhyQuestion("Why is Asha's room flagged", plan, [
        { ...kitchen, element_ids: ['room3'] },
      ])?.finding?.element_ids,
    ).toEqual(['room3']);
  });

  it('answers none for a why question about a room with no check, and null otherwise', () => {
    expect(findingForWhyQuestion('why is the living room flagged?', plan, [kitchen])).toEqual({
      finding: null,
    });
    expect(findingForWhyQuestion('make the kitchen wider', plan, [kitchen])).toBeNull();
  });
});
