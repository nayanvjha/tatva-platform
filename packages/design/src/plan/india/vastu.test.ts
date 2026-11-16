import type { PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { analysePlan } from '../analyse';
import { generatePlans } from '../generate';
import { DEFAULT_BRIEF } from '../language';
import { validatePlan } from '../validate';
import { vastuScore } from '../generate-v2/vastu-score';
import {
  activeVastuPreferences,
  VASTU_BANNED_WORDS,
  VASTU_FACING_NOTE,
  VASTU_PREFERENCE_NOTE,
  VASTU_PREFERENCES,
  VASTU_RULE_SETS,
  VASTU_SOURCE,
  vastuNote,
  vastuWordingOk,
} from './vastu';

const brief = {
  ...DEFAULT_BRIEF,
  bedrooms: 3,
  bathrooms: 2,
  extras: ['pooja' as const],
  facing: 'east' as const,
  vastu: true,
};

function plan(b: typeof brief & { vastu_preferences?: string[] }): PlanScene {
  const r = generatePlans(b);
  if (!r.ok) throw new Error('no plan');
  return r.variants[0]!.scene;
}

describe('DS-051 Vastu preference set', () => {
  it('keeps the default set equal to the three PS-1 entries', () => {
    expect(VASTU_RULE_SETS.default!.preferences).toBe(VASTU_PREFERENCES);
    expect(Object.keys(VASTU_RULE_SETS)).toEqual(['default']);
    expect(
      VASTU_PREFERENCES.map(({ id, types, zone, text }) => ({ id, types, zone, text })),
    ).toEqual([
      {
        id: 'PL-VASTU-01',
        types: ['kitchen'],
        zone: 'se',
        text: 'Kitchen in the south-east part of the home',
      },
      {
        id: 'PL-VASTU-02',
        types: ['master_bedroom'],
        zone: 'sw',
        text: 'Master bedroom in the south-west part of the home',
      },
      {
        id: 'PL-VASTU-03',
        types: ['pooja'],
        zone: 'ne',
        text: 'Pooja room in the north-east part of the home',
      },
    ]);
    // BF-195: SD-13 DECIDED as option A; the v1 preferences above are unchanged.
    expect(VASTU_RULE_SETS.default!.decided_source).toBe('sd13-a-popular-practice');
  });

  it('never uses a banned word in any Vastu text, note or finding', () => {
    expect(vastuWordingOk('This is required')).toBe(false);
    expect(vastuWordingOk('A non-compliant room')).toBe(false);
    const texts = [
      ...VASTU_PREFERENCES.map((p) => p.text),
      VASTU_SOURCE,
      VASTU_FACING_NOTE,
      VASTU_PREFERENCE_NOTE,
    ];
    const p = plan(brief);
    const found = validatePlan(p, analysePlan(p)).filter((f) => f.rule_id.startsWith('PL-VASTU'));
    for (const f of found) {
      expect(f.severity).toBe('info');
      expect(f.basis).toBe('preference');
      texts.push(f.message, f.source ?? '');
    }
    for (const t of texts) expect(vastuWordingOk(t), t).toBe(true);
    expect(VASTU_BANNED_WORDS).toContain('must');
  });

  it('adds no finding without a facing, and says so in a plain note', () => {
    const p = { ...plan(brief), facing: null };
    expect(validatePlan(p).some((f) => f.rule_id.startsWith('PL-VASTU'))).toBe(false);
    expect(vastuNote(p)).toBe(VASTU_FACING_NOTE);
    expect(vastuNote({ ...p, brief: { ...p.brief!, vastu: false } })).toBeNull();
    expect(vastuScore(p)).toBeNull();
  });

  it('reads only the preferences the person kept on', () => {
    expect(activeVastuPreferences({ vastu: false })).toEqual([]);
    expect(activeVastuPreferences({ vastu: true }).length).toBe(3);
    expect(
      activeVastuPreferences({
        vastu: true,
        vastu_preferences: ['PL-VASTU-03', 'PL-VASTU-99'],
      }).map((p) => p.id),
    ).toEqual(['PL-VASTU-03']);
    const p = plan(brief);
    const off = { ...p, brief: { ...p.brief!, vastu_preferences: [] } };
    expect(validatePlan(off).some((f) => f.rule_id.startsWith('PL-VASTU'))).toBe(false);
    expect(vastuScore(off)).toBeNull();
    const one = { ...p, brief: { ...p.brief!, vastu_preferences: ['PL-VASTU-01'] } };
    const ids = new Set(
      validatePlan(one)
        .filter((f) => f.rule_id.startsWith('PL-VASTU'))
        .map((f) => f.rule_id),
    );
    for (const id of ids) expect(id).toBe('PL-VASTU-01');
    const s = vastuScore(one);
    if (s) expect(s.items.map((i) => i.id)).toEqual(['PL-VASTU-01']);
  });
});
