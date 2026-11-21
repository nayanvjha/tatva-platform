import { ECOSYSTEM_HELP } from '@tatva/contracts';
import type { PlanFinding, PlanVastuLabel } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { vastuWordingOk } from '../india/vastu';
import { vastuSummary } from '../options-view';
import { vastuRuleCatalogue } from '../rule-catalogue';
import { ALL_MATCH, room, vastuPlan } from './__fixtures__/plans';
import { vastuLine } from './improve';
import { vastuBuildingNotes, vastuSectionView, vastuViewStrings, VASTU_VIEW_COPY } from './view';
import { VASTU_GUIDANCE_LINE, VASTU_RESULT_WORDS, vastuResultWords } from './words';

/** EC-015 (TATVA-DOCS/36 Prompt 015): the gaps against spec `04` sections 2.5 and 12.8. */

const SPEC_WORDS = [
  'Strongly aligned with your preferences',
  'Mostly aligned',
  'Some considerations',
  'Alternative suggested',
  'Not evaluated',
];

describe('EC-015 result words (spec 2.5, 12.8 criterion 2)', () => {
  it('every stored label maps to one of the five spec words, one to one', () => {
    const labels: PlanVastuLabel[] = [
      'Matches selected preferences',
      'Mostly aligned',
      'Needs attention',
      'Alternative suggested',
      'Not evaluated',
    ];
    expect(labels.map(vastuResultWords)).toEqual(SPEC_WORDS);
    expect(new Set(Object.values(VASTU_RESULT_WORDS)).size).toBe(5);
    for (const w of SPEC_WORDS) expect(vastuWordingOk(w)).toBe(true);
  });

  it('the guidance line is the help page footer, word for word, and passes the guard', () => {
    expect(VASTU_GUIDANCE_LINE).toBe(
      'Vastu is traditional guidance. It is not a building rule or an engineering check.',
    );
    expect(JSON.stringify(ECOSYSTEM_HELP)).toContain(VASTU_GUIDANCE_LINE);
    expect(VASTU_VIEW_COPY.guidance).toBe(VASTU_GUIDANCE_LINE);
    expect(vastuWordingOk(VASTU_GUIDANCE_LINE)).toBe(true);
  });

  it('the section carries the label in result words; its strings end with the guidance line', () => {
    const v = vastuSectionView(vastuPlan(ALL_MATCH));
    expect(v.label).toBe('Matches selected preferences');
    expect(v.label_words).toBe('Strongly aligned with your preferences');
    const strings = vastuViewStrings(v);
    expect(strings[strings.length - 1]).toBe(VASTU_GUIDANCE_LINE);
    for (const s of strings) expect(vastuWordingOk(s)).toBe(true);
  });

  it('the edit line and the option summary use the result words', () => {
    expect(vastuLine('Needs attention', 'Mostly aligned')).toBe(
      'Vastu: Mostly aligned, was Some considerations.',
    );
    expect(vastuLine('Matches selected preferences', 'Matches selected preferences')).toBe(
      'Vastu: Strongly aligned with your preferences.',
    );
    const s = vastuSummary(
      {
        vastu_summary: 'Kitchen in the south-east.',
        vastu: { met: 1, of: 3, items: [], label: 'Needs attention' },
      } as never,
      { vastu_mode: 'follow', facing: 'north', north: null },
    );
    expect(s).toBe('Kitchen in the south-east. Some considerations.');
  });
});

describe('EC-015 not evaluated without direction (12.8 criterion 1)', () => {
  it('no north and no facing: label Not evaluated, no_direction set (the screen offers Set north)', () => {
    const v = vastuSectionView(vastuPlan(ALL_MATCH, { facing: null }));
    expect(v.state).toBe('ready');
    expect(v.no_direction).toBe(true);
    expect(v.label_words).toBe('Not evaluated');
    expect(v.cards.every((c) => c.status !== 'matches')).toBe(true);
  });
});

describe('EC-015 building checks beside Vastu (12.8 criterion 3, D-EC-1502)', () => {
  const plan = vastuPlan(ALL_MATCH);
  const kitchen = plan.rooms.find((r) => r.name === 'Kitchen')!.id;
  const finding = (over: Partial<PlanFinding>): PlanFinding => ({
    rule_id: 'PL-WIN-01',
    severity: 'warning',
    basis: 'guideline',
    message: 'Window area below one eighth',
    element_ids: [kitchen],
    source: null,
    ...over,
  });

  it('a daylight finding on the same room is named on the card, building checks first', () => {
    const v = vastuSectionView(plan, { findings: [finding({})] });
    const card = v.cards.find((c) => c.element_ids.includes(kitchen))!;
    expect(card.building_notes).toEqual([
      'The building checks also found this in the same room: A room has too little window for daylight. Building checks come first; Vastu is guidance.',
    ]);
    for (const s of vastuViewStrings(v)) expect(vastuWordingOk(s)).toBe(true);
    // Only cards that read the kitchen carry the note.
    const withNote = v.cards.filter((c) => c.building_notes.length).map((c) => c.rule_id);
    const readKitchen = v
      .report!.results.filter((r) => r.rooms.some((x) => x.id === kitchen))
      .map((r) => r.rule_id);
    expect(withNote.every((id) => readKitchen.includes(id))).toBe(true);
  });

  it('ventilation findings are named; info, Vastu and other-room findings are not', () => {
    expect(
      vastuBuildingNotes(
        [kitchen],
        [
          finding({ rule_id: 'PL-VENT-01' }),
          finding({ rule_id: 'PL-VENT-01' }),
          finding({ rule_id: 'PL-WIN-01', severity: 'info' }),
          finding({ rule_id: 'VR-ROOM-05' }),
          finding({ rule_id: 'PL-VASTU-01' }),
          finding({ element_ids: ['someone-else'] }),
        ],
      ),
    ).toHaveLength(1);
    expect(vastuBuildingNotes([], [finding({})])).toEqual([]);
  });

  it('a rule that is not evaluated carries no building note', () => {
    const v = vastuSectionView(vastuPlan([room('Kitchen', 'kitchen', 'se')], { facing: null }), {
      findings: [finding({ element_ids: [] })],
    });
    expect([...v.cards, ...v.not_evaluated].every((c) => c.building_notes.length === 0)).toBe(true);
  });
});

describe('EC-015 rule table for staff (EC-A-08, D-EC-1503)', () => {
  it('every rule has an id, element, tradition, a source line and homeowner words', () => {
    const rows = vastuRuleCatalogue();
    expect(rows.length).toBeGreaterThan(3);
    expect(rows.filter((r) => r.status === 'active').length).toBeGreaterThanOrEqual(3);
    for (const r of rows) {
      expect(r.id).toMatch(/^VR-/);
      expect(r.element.length).toBeGreaterThan(0);
      expect(r.tradition_id.length).toBeGreaterThan(0);
      expect(r.source_lines.length).toBeGreaterThan(0);
      expect(r.explanation.length).toBeGreaterThan(0);
      expect(r.how_checked.length).toBeGreaterThan(0);
      for (const s of [r.explanation, r.how_checked, r.recommendation, ...r.notes])
        expect(vastuWordingOk(s)).toBe(true);
    }
    const kitchen = rows.find((r) => r.id === 'VR-ROOM-05')!;
    expect(kitchen.direction_words).toBe('the south-east or north-west');
    expect(kitchen.element).toBe('kitchen');
  });
});
