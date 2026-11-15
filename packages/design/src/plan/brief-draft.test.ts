import type { PlanBriefDraft } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import {
  detectBriefLanguage,
  grammarDraft,
  isQuoteOf,
  mergeBriefDraft,
  numbersIn,
  PARKING_CARS_QUESTION,
  readBriefByGrammar,
} from './brief-draft';
import { DEFAULT_BRIEF } from './language';
import { planQuestions } from './conversation/questions';
import { readRequirementsByGrammar } from './conversation/read-requirements';

/** DS-044 (D-DS-231): the engine merge that decides what a reader's draft may fill. */

const none = { value: null, quote: null };
const empty = (): PlanBriefDraft => ({
  home: none,
  plot: null,
  facing: none,
  bedrooms: none,
  bathrooms: none,
  kitchen: none,
  extras: [],
  priorities: [],
  vastu: none,
  budget: none,
  questions: [],
  language: 'en',
  flags: { injection_suspected: false },
});

describe('never-filled fields', () => {
  it('an empty draft fills nothing and asks for plot, facing, home, bedrooms and budget', () => {
    const r = mergeBriefDraft(empty(), 'We want a nice home.');
    expect(r.fromWords).toEqual({});
    expect(r.brief).toEqual(DEFAULT_BRIEF);
    expect(r.needs).toEqual(['plot', 'facing', 'home', 'bedrooms', 'budget']);
    expect(r.questions.map((q) => q.field)).toEqual(r.needs);
    expect(r.questions.every((q) => q.text.length <= 140)).toBe(true);
  });

  it('a value with no quote is not from words and keeps the form value', () => {
    const d = { ...empty(), facing: { value: 'east' as const, quote: null } };
    d.budget = { value: 'premium', quote: null };
    d.bedrooms = { value: 3, quote: null };
    const r = mergeBriefDraft(d, 'A flat please.');
    expect(r.brief.facing).toBeNull();
    expect(r.brief.budget).toBe('unknown');
    expect(r.brief.bedrooms).toBe(DEFAULT_BRIEF.bedrooms);
    expect(r.fromWords).toEqual({});
    expect(r.needs).toContain('facing');
    expect(r.needs).toContain('plot');
  });

  it('a quote that is not in the text drops the field', () => {
    const d = { ...empty(), facing: { value: 'east' as const, quote: 'east facing' } };
    d.plot = { width: 40, depth: 60, unit: 'ft', quote: '40 x 60 ft' };
    const r = mergeBriefDraft(d, 'A 2BHK flat for a small family.');
    expect(r.brief.facing).toBeNull();
    expect(r.fromWords.plot).toBeUndefined();
    expect(r.dropped).toEqual([
      { field: 'plot', reason: 'not_quoted' },
      { field: 'facing', reason: 'not_quoted' },
    ]);
  });

  it('a facing word must be in its quote, and a count must be written in its quote', () => {
    const text = 'A 3BHK flat, east facing.';
    const d = { ...empty(), facing: { value: 'west' as const, quote: 'east facing' } };
    d.bedrooms = { value: 4, quote: '3BHK' };
    d.bathrooms = { value: 4, quote: 'flat' };
    const r = mergeBriefDraft(d, text);
    expect(r.brief.facing).toBeNull();
    expect(r.brief.bedrooms).toBe(2);
    expect(r.dropped.map((x) => x.reason)).toEqual([
      'word_not_in_quote',
      'number_not_in_words',
      'number_not_in_words',
    ]);
  });

  it('a rupee figure or the bare word budget never sets a band', () => {
    const text = 'Budget around 40 lakh, premium finishes.';
    const money = {
      ...empty(),
      budget: { value: 'premium' as const, quote: 'Budget around 40 lakh' },
    };
    expect(mergeBriefDraft(money, text).brief.budget).toBe('unknown');
    expect(mergeBriefDraft(money, text).dropped).toEqual([
      { field: 'budget', reason: 'money_figure' },
    ]);
    const bare = { ...empty(), budget: { value: 'essential' as const, quote: 'Budget' } };
    expect(mergeBriefDraft(bare, text).brief.budget).toBe('unknown');
    const ok = { ...empty(), budget: { value: 'premium' as const, quote: 'premium finishes' } };
    const r = mergeBriefDraft(ok, text);
    expect(r.brief.budget).toBe('premium');
    expect(r.fromWords.budget).toBe('premium finishes');
    expect(r.needs).not.toContain('budget');
  });

  it('keeps a facing and a budget the form already holds from the person', () => {
    const r = mergeBriefDraft(empty(), 'A flat.', {
      ...DEFAULT_BRIEF,
      facing: 'north',
      budget: 'comfort',
    });
    expect(r.brief.facing).toBe('north');
    expect(r.needs).not.toContain('facing');
    expect(r.needs).not.toContain('budget');
  });
});

describe('quote check', () => {
  it('ignores case and spacing, and refuses words that are not there', () => {
    expect(isQuoteOf('A 3BHK   Flat, East facing', 'east  FACING')).toBe(true);
    expect(isQuoteOf('A 3BHK flat', 'west facing')).toBe(false);
    expect(isQuoteOf('A 3BHK flat', '')).toBe(false);
    expect(isQuoteOf('A 3BHK flat', null)).toBe(false);
  });

  it('works on Devanagari text', () => {
    const text = 'हमें तीन बेडरूम का घर चाहिए, पूर्व मुखी, 30 x 40 फीट का प्लॉट।';
    expect(isQuoteOf(text, 'पूर्व मुखी')).toBe(true);
    expect(isQuoteOf(text, 'पश्चिम मुखी')).toBe(false);
    const d = { ...empty(), language: 'hi' as const };
    d.facing = { value: 'east', quote: 'पूर्व मुखी' };
    d.bedrooms = { value: 3, quote: 'तीन बेडरूम' };
    d.plot = { width: 30, depth: 40, unit: 'ft', quote: '30 x 40 फीट' };
    const r = mergeBriefDraft(d, text);
    expect(r.brief.facing).toBe('east');
    expect(r.brief.bedrooms).toBe(3);
    expect(r.brief.plot_width_mm).toBe(9_144);
    expect(r.brief.plot_depth_mm).toBe(12_192);
    expect(r.fromWords).toEqual({
      plot: '30 x 40 फीट',
      facing: 'पूर्व मुखी',
      bedrooms: 'तीन बेडरूम',
    });
    d.facing = { value: 'west', quote: 'पूर्व मुखी' };
    expect(mergeBriefDraft(d, text).brief.facing).toBeNull();
  });

  it('reads Devanagari digits as numbers', () => {
    expect(numbersIn('३० x ४० फीट')).toEqual([30, 40]);
    const d = {
      ...empty(),
      plot: { width: 30, depth: 40, unit: 'ft' as const, quote: '३० x ४० फीट' },
    };
    expect(mergeBriefDraft(d, 'प्लॉट ३० x ४० फीट है').brief.plot_width_mm).toBe(9_144);
  });

  it('works on Hinglish text', () => {
    const text = '3BHK ghar chahiye, east facing, 30 by 40 feet ka plot, pooja room bhi.';
    const d = { ...empty(), language: 'hinglish' as const };
    d.bedrooms = { value: 3, quote: '3BHK' };
    d.facing = { value: 'east', quote: 'east facing' };
    d.plot = { width: 30, depth: 40, unit: 'ft', quote: '30 by 40 feet' };
    d.extras = [{ value: 'pooja', quote: 'pooja room' }];
    const r = mergeBriefDraft(d, text);
    expect(r.fromWords).toMatchObject({
      bedrooms: '3BHK',
      facing: 'east facing',
      extras: 'pooja room',
    });
    expect(r.brief.extras).toEqual(['pooja']);
    expect(detectBriefLanguage(text)).toBe('hinglish');
  });
});

describe('unit conversion', () => {
  const plotOf = (
    width: number,
    depth: number,
    unit: 'ft' | 'm' | 'yd',
    quote: string,
    text = quote,
  ) => mergeBriefDraft({ ...empty(), plot: { width, depth, unit, quote } }, text);

  it('converts feet, metres and yards in code, to whole millimetres', () => {
    expect(plotOf(30, 40, 'ft', '30 by 40 feet').brief).toMatchObject({
      plot_width_mm: 9_144,
      plot_depth_mm: 12_192,
    });
    expect(plotOf(9.5, 12, 'm', '9.5 x 12 m').brief).toMatchObject({
      plot_width_mm: 9_500,
      plot_depth_mm: 12_000,
    });
    expect(plotOf(10, 15, 'yd', '10 by 15 yards').brief).toMatchObject({
      plot_width_mm: 9_144,
      plot_depth_mm: 13_716,
    });
    expect(plotOf(25.5, 40, 'ft', "25.5' x 40'").brief.plot_width_mm).toBe(7_772);
  });

  it('asks instead of guessing: no unit, gaj, an area, a number not written', () => {
    expect(plotOf(30, 40, 'ft', '30 x 40').dropped).toEqual([{ field: 'plot', reason: 'no_unit' }]);
    expect(plotOf(10, 15, 'yd', '10 x 15 gaj').dropped[0]!.reason).toBe('unsupported_unit');
    expect(plotOf(30, 40, 'ft', '1200 sq ft').dropped[0]!.reason).toBe('area_not_size');
    expect(plotOf(30, 45, 'ft', '30 x 40 ft').dropped[0]!.reason).toBe('number_not_in_words');
    expect(plotOf(30, 40, 'm', '30 x 40 ft').dropped[0]!.reason).toBe('no_unit');
    const r = plotOf(10, 15, 'yd', '10 x 15 gaj');
    expect(r.needs[0]).toBe('plot');
    expect(r.questions[0]!.text).toContain('gaj');
  });
});

describe('out-of-range values are dropped and asked about', () => {
  it('a plot outside 3 m to 60 m, and counts outside 1 to 4', () => {
    const tiny = {
      ...empty(),
      plot: { width: 5, depth: 8, unit: 'ft' as const, quote: '5 by 8 ft' },
    };
    const r1 = mergeBriefDraft(tiny, 'a 5 by 8 ft room');
    expect(r1.dropped).toEqual([{ field: 'plot', reason: 'out_of_range' }]);
    expect(r1.brief.plot_width_mm).toBe(DEFAULT_BRIEF.plot_width_mm);
    const five = { ...empty(), bedrooms: { value: 5, quote: '5 bedrooms' } };
    const r2 = mergeBriefDraft(five, 'We need 5 bedrooms');
    expect(r2.brief.bedrooms).toBe(DEFAULT_BRIEF.bedrooms);
    expect(r2.dropped).toEqual([{ field: 'bedrooms', reason: 'out_of_range' }]);
    expect(r2.needs).toContain('bedrooms');
    const zero = { ...empty(), bathrooms: { value: 0, quote: 'no bathroom' } };
    expect(mergeBriefDraft(zero, 'no bathroom needed').needs).toContain('bathrooms');
  });

  it('caps questions at five', () => {
    const d = { ...empty(), bathrooms: { value: 9, quote: '9 baths' } };
    d.kitchen = { value: 'open', quote: 'closed' };
    const r = mergeBriefDraft(d, '9 baths, closed');
    expect(r.needs.length).toBeGreaterThan(5);
    expect(r.questions).toHaveLength(5);
  });
});

describe('the fixed reader through the same merge', () => {
  it('reads an English brief with quotes', () => {
    const r = readBriefByGrammar('3BHK, 30 by 40 feet, east facing, pooja room, open kitchen');
    expect(r.reader).toBe('grammar');
    expect(r.brief).toMatchObject({
      bedrooms: 3,
      plot_width_mm: 9_144,
      plot_depth_mm: 12_192,
      facing: 'east',
      kitchen: 'open',
      extras: ['pooja'],
    });
    expect(r.fromWords).toMatchObject({
      bedrooms: '3bhk',
      plot: '30 by 40 feet',
      facing: 'east facing',
      kitchen: 'open kitchen',
      extras: 'pooja',
    });
    expect(r.needs).toEqual(['home', 'budget']);
  });

  it('does not keep a plot read without a unit, or a band from the bare word budget', () => {
    const r = readBriefByGrammar('2BHK flat, 30 x 40, budget 25 lakh');
    expect(r.fromWords.plot).toBeUndefined();
    expect(r.needs).toContain('plot');
    expect(r.questions.find((q) => q.field === 'plot')!.text).toContain('unit');
    expect(r.brief.budget).toBe('unknown');
    expect(r.understood!.some((u) => u.includes('budget band'))).toBe(true);
  });

  it('accepts Hindi and Hinglish and falls back gracefully', () => {
    const hi = readBriefByGrammar('हमें दो बेडरूम का फ्लैट चाहिए, पूर्व मुखी।');
    expect(hi.language).toBe('hi');
    expect(hi.fromWords).toEqual({});
    expect(hi.needs).toEqual(['plot', 'facing', 'home', 'bedrooms', 'budget']);
    expect(hi.questions.length).toBe(5);
    const hl = readBriefByGrammar('3BHK flat chahiye, east facing, pooja room bhi');
    expect(hl.language).toBe('hinglish');
    expect(hl.fromWords).toMatchObject({ bedrooms: '3bhk', facing: 'east facing', home: 'flat' });
  });

  it('is deterministic', () => {
    const t = '3BHK house, 9 x 12 m, north facing, vastu, premium';
    expect(readBriefByGrammar(t)).toEqual(readBriefByGrammar(t));
    expect(grammarDraft(t).draft.plot).toEqual({
      width: 9,
      depth: 12,
      unit: 'm',
      quote: '9 x 12 m',
    });
  });
});

describe('BF-031: extended facing, Hinglish counts and new words', () => {
  it.each([
    ['East face plot, 2BHK', 'east', 'east face'],
    ['north side facing house', 'north', 'north side facing'],
    ['purab mukhi ghar chahiye', 'east', 'purab mukhi'],
    ['poorab facing plot', 'east', 'poorab facing'],
    ['uttar mukhi makaan', 'north', 'uttar mukhi'],
    ['dakshin facing kothi', 'south', 'dakshin facing'],
    ['paschim mukhi plot hai', 'west', 'paschim mukhi'],
    ['the house is facing west', 'west', 'facing west'],
  ])('reads the facing in "%s"', (text, facing, quote) => {
    const r = readBriefByGrammar(text);
    expect(r.brief.facing).toBe(facing);
    expect(r.fromWords.facing).toBe(quote);
  });

  it.each([
    ['ek bedroom ka flat', 1],
    ['do kamre ka ghar', 2],
    ['teen bhk flat chahiye', 3],
    ['char kamra wala ghar', 4],
    ['3 kamre chahiye', 3],
  ])('reads the Hinglish count in "%s"', (text, n) => {
    expect(readBriefByGrammar(text).brief.bedrooms).toBe(n);
    expect(readBriefByGrammar(text).fromWords.bedrooms).toBeDefined();
  });

  it('never reads the English "do" as a number', () => {
    const r = readBriefByGrammar('What do you need for a flat with a study?');
    expect(r.fromWords.bedrooms).toBeUndefined();
    expect(r.needs).toContain('bedrooms');
  });

  it('drops 5BHK and more as out of range and asks', () => {
    for (const t of ['We need a 5BHK house', 'six bedrooms please', 'paanch bedroom ka ghar']) {
      const r = readBriefByGrammar(t);
      expect(r.brief.bedrooms, t).toBe(DEFAULT_BRIEF.bedrooms);
      expect(r.dropped, t).toContainEqual({ field: 'bedrooms', reason: 'out_of_range' });
      expect(r.needs, t).toContain('bedrooms');
    }
  });

  it('two different bedroom counts are asked about, not picked', () => {
    const r = readBriefByGrammar('2BHK aur 3BHK dono ek hi flat mein');
    expect(r.fromWords.bedrooms).toBeUndefined();
    expect(r.needs).toContain('bedrooms');
  });

  it('reads the new study, storage, balcony, open kitchen and elders words', () => {
    const r = readBriefByGrammar(
      'padhai ka kamra, lots of cupboards, two balconies, khuli rasoi, dadi saath rehti hain',
    );
    expect(r.brief.extras).toEqual(expect.arrayContaining(['study', 'balcony']));
    expect(r.brief.priorities).toEqual(expect.arrayContaining(['storage', 'elders']));
    expect(r.brief.kitchen).toBe('open');
    expect(readBriefByGrammar('open rasoi, wardrobes').brief.priorities).toContain('storage');
  });

  it('a Vastu said not to be wanted is not read as wanted', () => {
    for (const t of ['vastu nahi chahiye', "don't need vastu", 'vastu not needed'])
      expect(readBriefByGrammar(t).brief.vastu, t).toBe(false);
  });
});

describe('BF-044 reader: parking and family words (rule based)', () => {
  it.each([
    ['3BHK with parking for 1 car', 1, 'parking for 1 car'],
    ['2 car parking please', 2, '2 car parking'],
    ['need two-car porch', 2, 'two-car porch'],
    ['do gaadi ke liye jagah chahiye', 2, 'do gaadi ke liye jagah'],
    ['ek car parking', 1, 'ek car parking'],
  ])('%s', (text, cars, quote) => {
    const r = readBriefByGrammar(text);
    expect(r.brief.parking_cars).toBe(cars);
    expect(r.family?.parking_cars).toEqual({ value: cars, quote });
    expect(r.ignored).not.toContain('parking');
  });

  it.each(['3BHK with parking', 'a car porch', 'gaadi ke liye jagah'])(
    'never assumes a car count: %s',
    (text) => {
      const r = readBriefByGrammar(text);
      expect(r.brief.parking_cars).toBeUndefined();
      expect(r.family?.parking_cars).toBeUndefined();
      expect(r.family?.parking_cars_unknown?.quote.length).toBeGreaterThan(3);
      expect(PARKING_CARS_QUESTION).toBe('For how many cars?');
    },
  );

  it('reads an attached bathroom in every bedroom when the bedrooms are said', () => {
    const r = readBriefByGrammar('3BHK with attached bathroom in every bedroom');
    expect(r.brief.attached_baths).toBe(3);
    expect(r.brief.bathrooms).toBe(3);
    expect(r.family?.attached_baths).toEqual({
      value: 3,
      quote: 'attached bathroom in every bedroom',
    });
    // Without the bedrooms said, no number is set.
    expect(readBriefByGrammar('attached bathroom in every bedroom').brief.attached_baths).toBe(
      undefined,
    );
    // Said bathrooms are kept; the attached count stays within them.
    const two = readBriefByGrammar('3BHK, 2 bathrooms, attached bathroom in every bedroom');
    expect(two.brief.bathrooms).toBe(2);
    expect(two.brief.attached_baths).toBe(2);
  });

  it("reads parents' room downstairs as elders at home, with its words", () => {
    const r = readBriefByGrammar("2BHK, parents' room downstairs");
    expect(r.brief.priorities).toContain('elders');
    expect(r.family?.elders_ground).toEqual({ quote: "parents' room downstairs" });
  });

  it('keeps garage out of scope', () => {
    expect(readBriefByGrammar('2BHK with a garage').ignored).toContain('garage');
  });
});

/** BF-193 requirement 3 (D-BF-1931): the first sentence names Vastu, so the question is not asked. */
describe('BF-193 Vastu phrases in the first sentence', () => {
  const cases: [string, 'follow' | 'practical' | 'off', string][] = [
    ['as per Vastu', 'follow', 'as per vastu'],
    ['follow Vastu', 'follow', 'follow vastu'],
    ['vastu ke hisaab se', 'follow', 'vastu ke hisaab se'],
    ['वास्तु के अनुसार', 'follow', 'वास्तु के अनुसार'],
    ['Vastu if possible', 'practical', 'vastu if possible'],
    ['some Vastu', 'practical', 'some vastu'],
    ['no Vastu', 'off', 'no vastu'],
    ['without Vastu', 'off', 'without vastu'],
    ['Vastu', 'follow', 'vastu'],
  ];
  it.each(cases)('"%s" reads as %s with its quote', (phrase, mode, quote) => {
    const r = readRequirementsByGrammar(`3BHK house, 30 x 40 ft, two floors, ${phrase}`);
    expect(r.requirements.vastu_mode).toBe(mode);
    expect(r.requirements.sources.vastu_mode?.kind).toBe('said');
    expect(r.requirements.sources.vastu_mode?.quote?.toLowerCase()).toBe(quote);
    const q = planQuestions(r.requirements, { asked: [], notSure: [], pending: r.pending });
    expect(q?.field ?? null).not.toBe('vastu_mode');
  });
});
