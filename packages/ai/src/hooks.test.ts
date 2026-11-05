import { describe, expect, it } from 'vitest';
import { FAKE_OUTPUTS } from './fake';
import { measurementIssues, OUTPUT_HOOKS } from './hooks';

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
