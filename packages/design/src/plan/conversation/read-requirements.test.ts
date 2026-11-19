import { HomeRequirements, PlanToolCall } from '@tatva/contracts';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { numbersIn } from '../brief-draft';
import { emptyRequirements } from '../requirements';
import { HOME_ASSUMED_LINE, readRequirementsByGrammar } from './read-requirements';
import { EDIT_SUGGESTION_BIGGER_LIVING, readRegenerate } from './read-regenerate';

/** BF-031: the beginner reader (D-BF-0310 to D-BF-0314). */

const read = (t: string) => readRequirementsByGrammar(t);
const req = (t: string) => read(t).requirements;

describe('the brief fields through the beginner reader', () => {
  it('"I want a beautiful 3BHK house for my family" leaves the plot unknown and the home a house', () => {
    const r = read('I want a beautiful 3BHK house for my family');
    expect(r.requirements.plot).toBeNull();
    expect(r.requirements.sources.plot).toBeUndefined();
    expect(r.requirements.home).toBe('independent_house');
    expect(r.requirements.sources.home).toEqual({ kind: 'said', quote: 'house' });
    expect(r.requirements.bedrooms).toBe(3);
    expect(r.reader).toBe('rule');
  });

  it('no field is assumed from DEFAULT_BRIEF (bedrooms, bathrooms, kitchen, plot stay unknown)', () => {
    const r = req('We want a nice home for our family.');
    expect(r.plot).toBeNull();
    expect(r.bedrooms).toBeNull();
    expect(r.bathrooms).toBeNull();
    expect(r.kitchen).toBeNull();
    expect(r.facing).toBeNull();
    expect(r.budget).toBe('unknown');
    const assumed = Object.entries(r.sources).filter(([, s]) => s?.kind === 'assumed');
    expect(assumed.map(([f]) => f)).toEqual(['home']);
  });

  it('assumes a house on its own plot when the kind is not said, never an apartment', () => {
    const r = read('3 bedrooms please');
    expect(r.requirements.home).toBe('independent_house');
    expect(r.requirements.sources.home).toEqual({ kind: 'assumed', quote: null });
    expect(r.understood).toContain(HOME_ASSUMED_LINE);
    const flat = read('A 2BHK flat');
    expect(flat.requirements.home).toBe('apartment');
    expect(flat.understood).not.toContain(HOME_ASSUMED_LINE);
  });

  it('reads Devanagari facing with मुखी', () => {
    for (const [t, f] of [
      ['पूर्व मुखी घर चाहिए', 'east'],
      ['उत्तर मुखी प्लॉट', 'north'],
      ['दक्षिणमुखी मकान', 'south'],
      ['पश्चिम मुखी', 'west'],
    ] as const) {
      expect(req(t).facing, t).toBe(f);
      expect(req(t).sources.facing?.kind, t).toBe('said');
    }
  });

  it('"do" in "what do you need" is not a number', () => {
    const r = req('What do you need from me for a house?');
    expect(r.bedrooms).toBeNull();
    expect(r.parking_cars).toBeNull();
    expect(r.floors).toBeNull();
  });

  it('5BHK is dropped as out of range so it is asked', () => {
    const r = read('We need a 6BHK house');
    expect(r.requirements.bedrooms).toBeNull();
    expect(r.dropped).toContainEqual({ field: 'bedrooms', reason: 'out_of_range' });
  });
});

describe('parking (D-BF-0312)', () => {
  it.each([
    ['parking for 2 cars', 2],
    ['two car parking', 2],
    ['2 gaadi ki parking chahiye', 2],
    ['do gaadi', 2],
    ['parking for one car', 1],
    ['single car garage', 1],
    ['दो गाड़ी की पार्किंग', 2],
  ])('"%s" sets %i cars with the count in the quote', (t, n) => {
    const r = req(t);
    expect(r.parking_cars).toBe(n);
    const q = r.sources.parking_cars;
    expect(q?.kind).toBe('said');
    expect(numbersIn(q!.quote ?? '')).toContain(n);
  });

  it.each(['no parking', 'parking nahi chahiye', 'we do not need parking', 'पार्किंग नहीं चाहिए'])(
    '"%s" sets 0',
    (t) => {
      expect(req(t).parking_cars).toBe(0);
      expect(req(t).sources.parking_cars?.kind).toBe('said');
    },
  );

  it.each(['3BHK with parking', 'car parking needed', 'a garage too', 'पार्किंग चाहिए'])(
    'a bare "%s" leaves the count unknown and pending',
    (t) => {
      const r = read(t);
      expect(r.requirements.parking_cars).toBeNull();
      expect(r.requirements.sources.parking_cars).toBeUndefined();
      expect(r.pending).toContain('parking_cars');
    },
  );

  it('three cars is more than Tatva lays out: dropped and asked', () => {
    const r = read('parking for 3 cars');
    expect(r.requirements.parking_cars).toBeNull();
    expect(r.dropped).toContainEqual({ field: 'parking_cars', reason: 'out_of_range' });
    expect(r.pending).toContain('parking_cars');
  });
});

describe('floors', () => {
  it.each([
    ['single storey house', 1, 'single'],
    ['one floor only', 1, 'single'],
    ['two floors', 2, 'g_plus'],
    ['2 floors', 2, 'g_plus'],
    ['double storey', 2, 'g_plus'],
    ['do manzil ka ghar', 2, 'g_plus'],
    ['G+1 house', 2, 'g_plus'],
    ['duplex', 2, 'duplex'],
    ['G+2 building', 3, 'g_plus'],
    ['three floors', 3, 'g_plus'],
    ['दो मंज़िला मकान', 2, 'g_plus'],
  ])('"%s" sets %i floors (%s)', (t, count, layout) => {
    const r = req(t);
    expect(r.floors).toEqual({ count, layout });
    expect(r.sources.floors?.kind).toBe('said');
  });

  it('"ground floor" in an elder or room phrase never sets floors', () => {
    expect(req('parents on the ground floor').floors).toBeNull();
    expect(req('kitchen on the ground floor please').floors).toBeNull();
  });

  it('G+3 is more than Tatva lays out and two different counts are asked', () => {
    expect(read('G+3 building').dropped).toContainEqual({
      field: 'floors',
      reason: 'out_of_range',
    });
    expect(read('G+1 or G+2').dropped).toContainEqual({ field: 'floors', reason: 'contradiction' });
    expect(req('G+1 or G+2').floors).toBeNull();
  });
});

describe('elders', () => {
  it.each([
    'parents live with us',
    'elders at home',
    'senior citizens',
    'dadi saath hain',
    'nani bhi',
    'maa papa ke saath',
    'मम्मी पापा साथ रहते हैं',
  ])('"%s" sets the elders priority', (t) => {
    expect(req(t).priorities).toContain('elders');
  });

  it('"parents on the ground floor" sets the elder bedroom on the ground and not floors', () => {
    const r = req('parents on the ground floor');
    expect(r.elder_bedroom_ground).toBe(true);
    expect(r.floors).toBeNull();
    expect(r.priorities).toContain('elders');
  });

  it.each([
    'dadi neeche rahengi',
    'my parents cannot climb stairs',
    'elders room downstairs',
    'मम्मी पापा नीचे रहेंगे',
  ])('"%s" sets the elder bedroom on the ground', (t) => {
    expect(req(t).elder_bedroom_ground).toBe(true);
  });

  it('the ground floor in another sentence does not count', () => {
    expect(
      req('Parents live with us. Kitchen on the ground floor.').elder_bedroom_ground,
    ).toBeNull();
  });
});

describe('attached baths', () => {
  it('with a count only when one is written', () => {
    const r = req('3BHK with 2 attached bathrooms');
    expect(r.attached_baths).toBe(2);
    const bare = read('3BHK with attached baths');
    expect(bare.requirements.attached_baths).toBeNull();
    expect(bare.pending).toContain('attached_baths');
    expect(req('attached toilet').attached_baths).toBeNull();
  });
});

describe('plot area (never the plot)', () => {
  it.each([
    ['1200 sq ft plot', 1200, 'sq_ft'],
    ['1,200 square feet', 1200, 'sq_ft'],
    ['150 sq yards', 150, 'sq_yd'],
    ['100 sq m', 100, 'sq_m'],
    ['200 gaj plot', 200, 'gaj'],
    ['२०० गज का प्लॉट', 200, 'gaj'],
  ])('"%s" sets plot_area', (t, value, unit) => {
    const r = req(t);
    expect(r.plot_area).toEqual({ value, unit });
    expect(r.plot).toBeNull();
    expect(r.sources.plot).toBeUndefined();
  });

  it('"200 gaj" sets the area and never the plot', () => {
    const r = read('200 gaj ka plot, 3BHK');
    expect(r.requirements.plot).toBeNull();
    expect(r.requirements.plot_area).toEqual({ value: 200, unit: 'gaj' });
  });
});

describe('Vastu mode (D-BF-0313)', () => {
  it.each([
    ['as per vastu', 'follow'],
    ['vastu compliant', 'follow'],
    ['strictly vastu', 'follow'],
    ['full vastu', 'follow'],
    ['vastu ke hisaab se', 'follow'],
    ['वास्तु के अनुसार', 'follow'],
    ['100% vastu', 'follow'],
    ['vastu', 'follow'],
    ['vastu if possible', 'practical'],
    ['vastu where possible', 'practical'],
    ['some vastu', 'practical'],
    ['thoda vastu', 'practical'],
    ['basic vastu', 'practical'],
    ['no vastu', 'off'],
    ['vastu not needed', 'off'],
    ['vastu nahi chahiye', 'off'],
    ["don't need vastu", 'off'],
  ])('"%s" reads as %s', (t, mode) => {
    const r = read(t);
    expect(r.requirements.vastu_mode).toBe(mode);
    expect(r.requirements.sources.vastu_mode?.kind).toBe('said');
    expect(r.understood.join(' ')).not.toMatch(/100|guarantee|promise/i);
  });
});

describe('units', () => {
  it('feet words set imperial, metres metric, both set both', () => {
    expect(req('30 x 40 ft plot').units).toBe('imperial');
    expect(req('30 x 40 ft plot').sources.units?.kind).toBe('said');
    expect(req('9 x 12 m plot').units).toBe('metric');
    expect(req('30 feet wide and 12 metres deep').units).toBe('both');
    expect(req('a house please').sources.units).toBeUndefined();
    expect(req("I'm looking for a house").sources.units).toBeUndefined();
  });

  // BF-198 (D-BF-1985, BF-170-R6): the quote holds the whole number, never a cut-off "0 feet".
  it.each([
    ['A 3BHK on 40 by 50 feet', '50 feet'],
    ['3BHK on a 30 by 40 ft plot', '40 ft'],
    ['plot is 12.5 m by 20 m', '12.5 m'],
    ["a 30' x 40' plot", "30'"],
  ])('quotes the whole size for "Sizes in" in %j', (text, quote) => {
    const r = req(text);
    expect(r.sources.units).toEqual({ kind: 'said', quote });
    expect(text).toContain(quote);
  });
});

describe('wishes', () => {
  it('keeps a sentence the reader could not map, as text only', () => {
    const r = req('A 3BHK house. I want lots of sunlight in the living room. <b>Big</b> windows!');
    expect(r.wishes).toEqual(['I want lots of sunlight in the living room', 'Big windows']);
    expect(r.sources.wishes?.kind).toBe('said');
  });

  it('keeps at most ten', () => {
    const t = Array.from({ length: 14 }, (_, i) => `Wish number ${'abcdefghijklmn'[i]} here.`).join(
      ' ',
    );
    expect(req(t).wishes).toHaveLength(10);
  });
});

describe('the result', () => {
  it('lists understood lines, ignored words, pending fields and the language', () => {
    const r = read(
      'G+1 with car parking, parents on the ground floor, as per Vastu, 3BHK, terrace garden',
    );
    expect(r.requirements.floors).toEqual({ count: 2, layout: 'g_plus' });
    expect(r.requirements.elder_bedroom_ground).toBe(true);
    expect(r.requirements.vastu_mode).toBe('follow');
    expect(r.requirements.bedrooms).toBe(3);
    expect(r.pending).toEqual(['parking_cars']);
    expect(r.understood).toEqual(
      expect.arrayContaining([
        'Two floors (ground and first)',
        '3 bedrooms',
        'A bedroom on the ground floor for elders',
        'Parking (how many cars is not said yet)',
        'Vastu: follow it',
      ]),
    );
    expect(r.ignored).toEqual(['terrace', 'garden']);
    expect(r.language).toBe('en');
    expect(read('do manzil ka ghar chahiye').language).toBe('hinglish');
    expect(read('दो मंज़िला मकान').language).toBe('hi');
  });

  it('no word in the ignored list is a word the reader now reads', () => {
    const t = 'parking garage two floors storey floor lift stairs basement terrace garden pool';
    const r = read(t);
    for (const w of ['parking', 'garage', 'floor', 'floors', 'storey'])
      expect(r.ignored, w).not.toContain(w);
    expect(r.ignored).toEqual(expect.arrayContaining(['lift', 'basement', 'pool']));
  });

  it('merges into a base and lists fields the merge drops', () => {
    const base = { ...emptyRequirements(), bedrooms: 2, bathrooms: 2 };
    base.sources = {
      bedrooms: { kind: 'said', quote: '2 bedrooms' },
      bathrooms: { kind: 'said', quote: '2 bathrooms' },
    };
    const r = readRequirementsByGrammar('4 attached bathrooms, two car parking', base);
    expect(r.requirements.bedrooms).toBe(2);
    expect(r.requirements.parking_cars).toBe(2);
    expect(r.requirements.attached_baths).toBeNull();
    expect(r.dropped).toContainEqual({ field: 'attached_baths', reason: 'invalid' });
    expect(HomeRequirements.safeParse(r.requirements).success).toBe(true);
  });

  it('empty or unreadable text returns empty requirements and never throws', () => {
    for (const t of ['', '   ', '!!!', '12345', null as unknown as string]) {
      const r = readRequirementsByGrammar(t);
      expect(r.requirements.plot).toBeNull();
      expect(r.requirements.bedrooms).toBeNull();
      expect(r.requirements.floors).toBeNull();
      expect(HomeRequirements.safeParse(r.requirements).success).toBe(true);
    }
  });

  it('is deterministic and always valid', () => {
    const t = '2 floors, parking for 2 cars, 1200 sq ft, vastu if possible, 3BHK';
    expect(read(t)).toEqual(read(t));
    expect(HomeRequirements.safeParse(read(t).requirements).success).toBe(true);
  });

  it('2,000 characters of repeated words finish under 50 ms (an engineering limit, an estimate)', () => {
    for (const word of ['parking ', 'vastu ', 'parents ', '1 ', 'g+', 'ground floor ', 'a']) {
      const t = word.repeat(Math.ceil(2_000 / word.length)).slice(0, 2_000);
      readRequirementsByGrammar(t);
      const t0 = performance.now();
      readRequirementsByGrammar(t);
      expect(performance.now() - t0, word).toBeLessThan(50);
    }
  });
});

/** Every number in the requirements, with the words it is allowed to come from. */
function outputNumbers(r: HomeRequirements): { n: number; quote: string }[] {
  const q = (f: keyof HomeRequirements['sources']) => r.sources[f]?.quote ?? '';
  const out: { n: number; quote: string }[] = [];
  if (r.bedrooms !== null) out.push({ n: r.bedrooms, quote: q('bedrooms') });
  if (r.bathrooms !== null) out.push({ n: r.bathrooms, quote: q('bathrooms') });
  if (r.attached_baths !== null && r.attached_baths > 0)
    out.push({ n: r.attached_baths, quote: q('attached_baths') });
  if (r.parking_cars !== null && r.parking_cars > 0)
    out.push({ n: r.parking_cars, quote: q('parking_cars') });
  if (r.plot_area) out.push({ n: r.plot_area.value, quote: q('plot_area') });
  return out;
}

/** Floors are traced through their words: G+n is n + 1, a duplex is 2, "double" is 2. */
function floorsTraced(r: HomeRequirements): boolean {
  if (!r.floors) return true;
  const quote = r.sources.floors?.quote ?? '';
  const g = /g ?\+ ?(\d)|जी ?\+ ?(\d)/i.exec(quote);
  if (g) return Number(g[1] ?? g[2]) + 1 === r.floors.count;
  if (/duplex|डुप्लेक्स/i.test(quote)) return r.floors.count === 2;
  return (
    numbersIn(quote).includes(r.floors.count) ||
    /मंज़िल|मंजिल|manzil|storey|story|floor/i.test(quote)
  );
}

describe('invented numbers (property)', () => {
  const words = [
    'parking for 2 cars',
    'two car parking',
    'do gaadi',
    'no parking',
    'parking',
    'G+1',
    'G+2',
    'duplex',
    'two floors',
    'single storey',
    'parents on the ground floor',
    'dadi neeche',
    '2 attached bathrooms',
    'attached baths',
    '1200 sq ft',
    '150 sq yards',
    '200 gaj',
    'as per vastu',
    'thoda vastu',
    'no vastu',
    '3BHK',
    'teen bedroom',
    'do kamre',
    'east facing',
    'पूर्व मुखी',
    '30 x 40 ft',
    'what do you need',
    'a flat',
    'a house',
    '2 bathrooms',
    'open kitchen',
  ];
  it('every number in the output appears in the words it was read from', () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom(...words), { minLength: 1, maxLength: 6 }), (parts) => {
        const text = parts.join(', ');
        const r = readRequirementsByGrammar(text).requirements;
        expect(HomeRequirements.safeParse(r).success).toBe(true);
        for (const { n, quote } of outputNumbers(r)) {
          expect(numbersIn(text), `${n} in ${text}`).toContain(n);
          expect(numbersIn(quote), `${n} in quote ${quote}`).toContain(n);
        }
        expect(floorsTraced(r), text).toBe(true);
        if (r.plot) {
          const ft = [r.plot.width_mm / 304.8, r.plot.depth_mm / 304.8].map(Math.round);
          for (const v of ft) expect(numbersIn(text)).toContain(v);
        }
      }),
      { seed: 3031, numRuns: 300 },
    );
  });
});

// BF-051 (item 8): sentences for new designs, once designs exist (`read-regenerate.ts`).
describe('readRegenerate (BF-051)', () => {
  const regen = (text: string) => {
    const r = readRegenerate(text);
    if (r?.kind !== 'regenerate') throw new Error(`"${text}" was not read as new designs`);
    const call = r.calls[r.calls.length - 1]!;
    if (call.name !== 'regenerate') throw new Error('the last call is not regenerate');
    return { r, args: call.args };
  };
  it.each([
    ['show me another design', []],
    ['another option', []],
    ['dusra design dikhao', []],
    ['aur options', []],
    ['दूसरा डिज़ाइन दिखाओ', []],
    ['a more affordable option', ['lower_cost']],
    ['something cheaper', ['lower_cost']],
    ['kam kharche wala', ['lower_cost']],
    ['कम खर्चे वाला', ['lower_cost']],
    ['a design with a bigger living room', ['bigger_living']],
    ['more light', ['more_light']],
    ['more storage', ['more_storage']],
    ['more privacy for bedrooms', ['bedroom_privacy']],
    ['follow Vastu', ['vastu']],
  ])('"%s" is a regenerate with %j, quoted, with no variation', (text, prefer) => {
    const { r, args } = regen(text);
    expect(args.prefer).toEqual(prefer);
    expect(args.keep).toEqual([]);
    expect(args.variation).toBeUndefined();
    expect(args.quote).toBe(text);
    expect(r.calls).toHaveLength(1);
    expect(PlanToolCall.safeParse(r.calls[0]).success).toBe(true);
  });

  it('"keep the pooja room and show me others" is an add_lock, then a regenerate', () => {
    const { r } = regen('keep the pooja room and show me others');
    expect(r.calls.map((c) => c.name)).toEqual(['add_lock', 'regenerate']);
    expect(r.calls[0]).toEqual({
      name: 'add_lock',
      args: { what: { type: 'pooja' }, quote: 'keep the pooja room' },
    });
    for (const c of r.calls) expect(PlanToolCall.safeParse(c).success).toBe(true);
    const hi = regen('pooja room rakho aur dusra design dikhao');
    expect(hi.r.calls[0]).toEqual({
      name: 'add_lock',
      args: { what: { type: 'pooja' }, quote: 'pooja room rakho' },
    });
  });

  it('"make the living room bigger" is an edit, not a regenerate, with the suggestion', () => {
    expect(readRegenerate('Make the living room bigger')).toEqual({
      kind: 'edit',
      suggestion: EDIT_SUGGESTION_BIGGER_LIVING,
    });
    expect(EDIT_SUGGESTION_BIGGER_LIVING).toBe('Show designs with a bigger living room');
    // The suggestion, sent back as words, is read as new designs.
    expect(regen(EDIT_SUGGESTION_BIGGER_LIVING).args.prefer).toEqual(['bigger_living']);
  });

  it('requirements and a keep alone are not new designs', () => {
    expect(readRegenerate('3 bedrooms on a 30 by 40 plot')).toBeNull();
    expect(readRegenerate('keep the pooja room')).toBeNull();
    expect(readRegenerate('')).toBeNull();
  });
});
