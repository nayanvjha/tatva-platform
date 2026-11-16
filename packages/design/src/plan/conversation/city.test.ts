import { HomeRequirements, RequirementPatch } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { applyRequirementPatch, emptyRequirements } from '../requirements';
import {
  CITY_RULE_SET_ALIASES,
  CITY_RULE_SETS,
  matchCityRuleSet,
  NATIONAL_RULE_SET,
  normaliseCityName,
} from '../site-rules';
import {
  CITY_QUESTION_COPY,
  cityAnswerPatch,
  cityQuestion,
  plainCity,
  readCity,
  READER_CITY_NAMES,
} from './city';
import { planQuestions } from './questions';
import { readRequirementsByGrammar } from './read-requirements';

/** BF-121: the city question, the reader's city and the alias match (D-BF-1211, D-BF-1212). */

const essentials = (patch: Partial<HomeRequirements> = {}): HomeRequirements => ({
  ...emptyRequirements(),
  home: 'independent_house',
  plot: { width_mm: 9_144, depth_mm: 12_192 },
  floors: { count: 1, layout: 'single' },
  bedrooms: 3,
  // BF-193: the Vastu question comes before the city; "no Vastu" leaves the city question next.
  vastu_mode: 'off',
  sources: {
    plot: { kind: 'said', quote: '30 x 40 ft' },
    floors: { kind: 'said', quote: 'one floor' },
    bedrooms: { kind: 'said', quote: '3BHK' },
    vastu_mode: { kind: 'said', quote: 'no Vastu' },
  },
  ...patch,
});

describe('reader: a city in the first sentence', () => {
  it('reads "in Gurgaon" and "Pune mein" with their quotes', () => {
    expect(readCity('A 3BHK house in Gurgaon, 30 x 40 ft')).toEqual({
      city: 'Gurgaon',
      quote: 'in Gurgaon',
    });
    expect(readCity('Pune mein teen kamre ka ghar')).toEqual({ city: 'Pune', quote: 'Pune mein' });
    expect(readCity('plot at New  Delhi')).toEqual({ city: 'New Delhi', quote: 'at New Delhi' });
  });

  it('never guesses: unlisted words, directions and units are not cities', () => {
    for (const t of [
      '3BHK in feet',
      'kitchen in the south-east',
      'a house in Testpur',
      'Delhiite family',
      '',
    ])
      expect(readCity(t), t).toBeNull();
  });

  it('fills `city` with its quote, so the question is not asked', () => {
    const r = readRequirementsByGrammar('A 3BHK one floor house in Gurgaon on a 30 x 40 ft plot');
    expect(r.requirements.city).toBe('Gurgaon');
    expect(r.requirements.sources.city).toEqual({ kind: 'said', quote: 'in Gurgaon' });
    // BF-197: Gurgaon is an alias of the Gurugram set.
    expect(r.requirements.city_rule_set_id).toBe('in-hr-gurugram-hbc-2017');
    // BF-193: only the Vastu question is left; the city question is not asked after it.
    expect(planQuestions(r.requirements, { asked: [], notSure: [] })!.field).toBe('vastu_mode');
    expect(planQuestions(r.requirements, { asked: ['vastu_mode'], notSure: [] })).toBeNull();
  });

  it('the city words are not kept as a wish', () => {
    const r = readRequirementsByGrammar('3BHK house. Plot in Pune.');
    expect(r.requirements.wishes).toEqual([]);
  });

  it('every listed name is read', () => {
    for (const n of READER_CITY_NAMES) expect(readCity(`a house in ${n}`)?.city, n).toBe(n);
  });
});

describe('the city question (requirement 7)', () => {
  it('after the essential questions, optional, never blocking, with Skip and Type the city', () => {
    const q = planQuestions(essentials(), { asked: [], notSure: [] })!;
    expect(q.field).toBe('city');
    expect(q.text).toBe('Which city is your plot in?');
    expect(q.optional).toBe(true);
    expect(q.blocking).toBe(false);
    expect(q.allowSkip).toBe(true);
    expect(q.allowNotSure).toBe(true);
    expect(q.typeLabel).toBe('Type the city');
    expect(q.options).toEqual([]);
    expect(CITY_QUESTION_COPY.skip).toBe('Skip');
  });

  it('comes only after the essentials', () => {
    const q = planQuestions(essentials({ bedrooms: null, sources: {} }), {
      asked: [],
      notSure: [],
    })!;
    expect(q.field).not.toBe('city');
  });

  it('is asked at most once: not after it was asked, skipped or answered', () => {
    expect(planQuestions(essentials(), { asked: ['city'], notSure: [] })).toBeNull();
    expect(planQuestions(essentials(), { asked: [], notSure: ['city'] })).toBeNull();
    expect(
      planQuestions(
        essentials({
          city: 'Pune',
          sources: { ...essentials().sources, city: { kind: 'answered', quote: 'Pune' } },
        }),
        { asked: [], notSure: [] },
      ),
    ).toBeNull();
  });

  it('is not asked for a flat', () => {
    expect(cityQuestion(essentials({ home: 'apartment' }), () => false)).toBeNull();
  });
});

describe('typed answer (requirement 8)', () => {
  it('keeps any city as typed, plain text, at most 60 characters', () => {
    const p = cityAnswerPatch('  Testpur <b>East</b> ')!;
    expect(RequirementPatch.safeParse(p).success).toBe(true);
    expect(p.city).toBe('Testpur East');
    expect(p.quotes).toEqual([{ field: 'city', quote: 'Testpur East' }]);
    expect(plainCity('x'.repeat(80))).toHaveLength(60);
    expect(cityAnswerPatch('   ')).toBeNull();
    expect(cityAnswerPatch('<>')).toBeNull();
  });

  it('an unknown city keeps the national set: no rule set id', () => {
    const r = applyRequirementPatch(emptyRequirements(), cityAnswerPatch('Testpur')!, 'answered');
    expect(r.dropped).toEqual([]);
    expect(r.requirements.city).toBe('Testpur');
    expect(r.requirements.city_rule_set_id).toBeNull();
    expect(r.requirements.sources.city).toEqual({ kind: 'answered', quote: 'Testpur' });
    expect(HomeRequirements.safeParse(r.requirements).success).toBe(true);
  });

  it('a patch cannot set the rule set id: only the engine does', () => {
    const bad = { city_rule_set_id: 'x', quotes: [] };
    expect(RequirementPatch.safeParse(bad).success).toBe(false);
  });

  it('the contract refuses markup and over-long cities', () => {
    const base = emptyRequirements();
    expect(HomeRequirements.safeParse({ ...base, city: '<script>' }).success).toBe(false);
    expect(HomeRequirements.safeParse({ ...base, city: 'x'.repeat(61) }).success).toBe(false);
    expect(HomeRequirements.safeParse({ ...base, city: 'Pune' }).success).toBe(true);
    // Requirements saved before BF-121 (no city fields) still parse.
    expect(HomeRequirements.safeParse(base).success).toBe(true);
  });
});

describe('alias table (D-BF-1211)', () => {
  it('shipped: Gurugram and Gurgaon name the Gurugram set (BF-197, SD-03 option A)', () => {
    expect(CITY_RULE_SETS.map((s) => s.id)).toEqual(['in-hr-gurugram-hbc-2017']);
    expect(CITY_RULE_SET_ALIASES).toEqual([
      { rule_set_id: 'in-hr-gurugram-hbc-2017', aliases: ['Gurugram', 'Gurgaon'] },
    ]);
    for (const typed of ['Gurugram', 'gurgaon', '  GURUGRAM ', 'Gurgaon.'])
      expect(matchCityRuleSet(typed)?.id, typed).toBe('in-hr-gurugram-hbc-2017');
    // No fuzzy or partial guess.
    for (const typed of ['Gurugram Sector 45', 'Gurgoan', 'New Gurgaon', 'Faridabad'])
      expect(matchCityRuleSet(typed), typed).toBeNull();
  });

  it('a typed Gurugram sets the Gurugram rule set id', () => {
    const r = applyRequirementPatch(emptyRequirements(), cityAnswerPatch('Gurgaon')!, 'answered');
    expect(r.requirements.city).toBe('Gurgaon');
    expect(r.requirements.city_rule_set_id).toBe('in-hr-gurugram-hbc-2017');
    expect(HomeRequirements.safeParse(r.requirements).success).toBe(true);
  });

  it('every alias names a shipped city set, and no alias is in two sets', () => {
    const seen = new Map<string, string>();
    for (const a of CITY_RULE_SET_ALIASES) {
      expect(CITY_RULE_SETS.some((s) => s.id === a.rule_set_id && s.kind === 'city')).toBe(true);
      for (const x of a.aliases) {
        const n = normaliseCityName(x);
        const was = seen.get(n);
        expect(was === undefined || was === a.rule_set_id, x).toBe(true);
        seen.set(n, a.rule_set_id);
      }
    }
  });

  it('matches exactly after normalising, never fuzzily; two sets for one name is no match', () => {
    const set = { ...NATIONAL_RULE_SET, id: 'test-city', kind: 'city' as const, title: 'Testpur' };
    const other = { ...set, id: 'other-city' };
    const aliases = [{ rule_set_id: 'test-city', aliases: ['Testpur', 'Test Pur'] }];
    expect(matchCityRuleSet(' test-pur ', [set], aliases)?.id).toBe('test-city');
    expect(matchCityRuleSet('TESTPUR', [set], aliases)?.id).toBe('test-city');
    expect(matchCityRuleSet('Testpura', [set], aliases)).toBeNull();
    expect(matchCityRuleSet('Test', [set], aliases)).toBeNull();
    expect(matchCityRuleSet(null, [set], aliases)).toBeNull();
    const twice = [...aliases, { rule_set_id: 'other-city', aliases: ['Testpur'] }];
    expect(matchCityRuleSet('Testpur', [set, other], twice)).toBeNull();
  });
});
