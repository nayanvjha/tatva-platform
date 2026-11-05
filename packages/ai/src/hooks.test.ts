import { describe, expect, it } from 'vitest';
import { FAKE_OUTPUTS } from './fake';
import {
  briefIssues,
  measurementIssues,
  moodboardIssues,
  OUTPUT_COPIES,
  OUTPUT_HOOKS,
} from './hooks';

const hook = OUTPUT_HOOKS.room_analysis!;
const base = FAKE_OUTPUTS.room_analysis as Record<string, unknown>;
const withNote = (note: string) => ({ ...base, notes: [note] });

describe('room analysis output hook (D-TB-14)', () => {
  it('passes the fake output untouched', () => {
    expect(hook(base)).toEqual([]);
  });

  it.each([
    '3 m wide',
    'About 10 ft long',
    'Roughly 120 sq ft',
    'A 2400 mm wall',
    'The window is 1.2m across',
    '12 x 14 room',
    "A 6' sofa",
    'Floor of 11 sqm',
    '9 m² of tiles',
  ])('blocks a number with a unit in a note: %s', (note) => {
    expect(hook(withNote(note))).toEqual([{ path: '$.notes[0]', rule: 'measurement' }]);
  });

  it('blocks a measurement in any text field, slugs read with dashes as spaces', () => {
    expect(hook({ ...base, visible_furniture: ['sofa', '10-ft-table'] })).toEqual([
      { path: '$.visible_furniture[1]', rule: 'measurement' },
    ]);
    expect(measurementIssues(['3m-sofa'], '$.furniture')).toEqual([
      { path: '$.furniture[0]', rule: 'measurement' },
    ]);
  });

  it.each(['2 windows on one wall', '3 mirrors', 'One metal lamp', 'Natural light from one side'])(
    'lets a plain count or word through: %s',
    (note) => {
      expect(hook(withNote(note))).toEqual([]);
    },
  );

  it('never reads a palette hex as a measurement', () => {
    expect(hook({ ...base, palette: ['#1e1d1a', '#0c0c0c', '#7d5d2e'] })).toEqual([]);
  });
});

describe('design brief output hook and copy (TB-3, D-TB-24, D-TB-33)', () => {
  const brief = FAKE_OUTPUTS.design_brief as { sections: Record<string, unknown> };
  const withSection = (key: string, text: unknown) => ({
    ...brief,
    sections: { ...brief.sections, [key]: text },
  });

  it('passes the fake brief and copies the timeline answer', () => {
    expect(briefIssues(brief)).toEqual([]);
    const copied = OUTPUT_COPIES.design_brief!(brief, {
      expected_timeline: 'In 1 to 3 months',
    }) as {
      sections: { timeline: string };
    };
    expect(copied.sections.timeline).toBe('In 1 to 3 months');
    expect(briefIssues(copied, { expected_timeline: 'In 1 to 3 months' })).toEqual([]);
    expect(brief.sections.timeline).toBe('Not stated');
  });

  it.each([
    'A budget of 5 lakh',
    'About ₹2,00,000 for the room',
    'Around 80k',
    'Keep the budget low',
  ])('blocks a budget or money figure: %s', (text) => {
    expect(briefIssues(withSection('summary', text))).toContainEqual({
      path: '$.sections.summary',
      rule: 'budget',
    });
  });

  it('blocks a measurement and a timeline that was not copied', () => {
    expect(briefIssues(withSection('needs', 'A 6 ft desk'))).toContainEqual({
      path: '$.sections.needs',
      rule: 'measurement',
    });
    expect(briefIssues(brief, { expected_timeline: 'In 3 to 6 months' })).toEqual([
      { path: '$.sections.timeline', rule: 'timeline_not_copied' },
    ]);
  });

  it('checks every question for the professional', () => {
    expect(
      briefIssues(
        withSection('questions_for_professional', ['Fine?', 'Can it stay under 3 lakh?']),
      ),
    ).toEqual([{ path: '$.sections.questions_for_professional[1]', rule: 'budget' }]);
  });
});

describe('moodboard output hook (TB-3, D-TB-33)', () => {
  const board = FAKE_OUTPUTS.moodboard as Record<string, unknown>;
  const allowed = {
    material: ['oak', 'cane', 'brass'],
    furniture: ['sofa', 'armchair', 'coffee-table'],
  };

  it('passes the fake moodboard', () => {
    expect(moodboardIssues(board, { allowed_slugs: allowed })).toEqual([]);
    expect(OUTPUT_HOOKS.moodboard!(board)).toEqual([]);
  });

  it('blocks a slug outside the active vocabulary and a measurement', () => {
    expect(
      moodboardIssues({ ...board, materials: ['oak', 'gold-leaf'] }, { allowed_slugs: allowed }),
    ).toEqual([{ path: '$.materials[1]', rule: 'unknown_slug' }]);
    expect(moodboardIssues({ ...board, one_line: 'A 3 m sofa' })).toEqual([
      { path: '$.one_line', rule: 'measurement' },
    ]);
  });
});
