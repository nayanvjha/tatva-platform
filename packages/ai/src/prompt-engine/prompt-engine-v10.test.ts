import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { GenerationSpec, RoomReadingV3 } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { FAKE_FEATURES, FAKE_ROOM_V3 } from '../fake';
import { MEASUREMENT_RE, MONEY_RE } from '../hooks';
import {
  DEFAULT_EDIT_FRAGMENTS,
  DEFAULT_EDIT_FRAGMENTS_V6,
  DEFAULT_FRAGMENTS_V10,
  DEFAULT_FRAGMENTS_V9,
  EDIT_FRAGMENT_KEYS_V7,
  FRAGMENT_KEYS_V10,
  INSTRUCTION_MAX,
  compile,
  compileEdit,
  coveringWords,
  doorsFromReading,
  editFragmentsFrom,
  editVersionFrom,
  fragmentsV10FromSchema,
  furnitureFromReadingV10,
  isWallItemLabel,
  specFromControlsV3,
  wallItemsFromReading,
} from './index';

/** Compiler v10 and edit e7 (AIA-7): doors named with their covering, small wall items kept. */

const base = (over: Partial<GenerationSpec> = {}): GenerationSpec => ({
  spec_version: 1,
  room_type: 'auto',
  style_id: null,
  preservation: 'strict',
  prompt_text: '',
  lighting: { time_of_day: 'auto', fixtures: 'auto' },
  colour_mood: 'auto',
  furnishing: 'auto',
  plants: 'auto',
  accessories: 'auto',
  materials: { floor: null, walls: null },
  camera: { mode: 'auto' },
  references: [],
  concepts: 1,
  directions: [],
  seed: null,
  nonce: 'n'.repeat(32),
  ...over,
});
const conf = (level: 'high' | 'medium' | 'low', score: number) => ({ level, score });
const piece = (category: string, level: 'high' | 'medium' | 'low' = 'high') => ({
  category,
  material: null,
  condition: 'good' as const,
  box: null,
  confidence: conf(level, level === 'high' ? 0.9 : level === 'medium' ? 0.6 : 0.3),
});
const door = (
  wall: 'left' | 'back' | 'right' | 'front' | 'unclear',
  horizontal: 'left' | 'centre' | 'right',
  covering: string | null,
  level: 'high' | 'medium' | 'low' = 'high',
) => ({
  kind: 'door' as const,
  wall,
  horizontal,
  box: null,
  covering,
  confidence: conf(level, level === 'high' ? 0.85 : level === 'medium' ? 0.6 : 0.3),
});

/**
 * The staging bedroom (26 Nov): a flush laminate door on the back wall at the right, the bed, the
 * fabric wardrobe, the arched grilled window, the AC unit and a wall mirror the reading saw with low
 * confidence (c9 strict removed it).
 */
const BEDROOM: RoomReadingV3 = {
  ...FAKE_ROOM_V3,
  room_type_guess: 'bedroom',
  field_confidence: { ...FAKE_ROOM_V3.field_confidence, room_type: conf('high', 0.85) },
  windows: [
    {
      ...FAKE_ROOM_V3.windows[0]!,
      kind: 'window',
      wall: 'left',
      covering: 'arched-grille',
      confidence: conf('high', 0.9),
    },
  ],
  doors: [door('back', 'right', 'laminate-marble-pattern')],
  features: [{ slug: 'ceiling_fan', wall: 'unclear', box: null, confidence: conf('high', 0.9) }],
  furniture: [
    piece('bed'),
    piece('fabric-wardrobe'),
    piece('window-ac'),
    piece('wall-mirror', 'low'),
  ],
  occlusions: [],
  relationships: [],
};

/**
 * The longest realistic bedroom: two doors with coverings, six main pieces, a wall mirror and a
 * wall clock, a photo collage, a poster and a wall hanging, an arched grille and a ventilator, a
 * loft, the window AC unit, the geyser and the fan.
 */
const LONGEST: RoomReadingV3 = {
  ...BEDROOM,
  windows: [
    ...BEDROOM.windows,
    {
      ...FAKE_ROOM_V3.windows[0]!,
      kind: 'ventilator',
      wall: 'back',
      covering: null,
      confidence: conf('medium', 0.6),
    },
  ],
  doors: [door('back', 'right', 'laminate-marble-pattern'), door('right', 'left', 'teak-veneer')],
  features: [
    { slug: 'ceiling_fan', wall: 'unclear', box: null, confidence: conf('high', 0.9) },
    { slug: 'grille', wall: 'left', box: null, confidence: conf('medium', 0.6) },
    { slug: 'loft', wall: 'back', box: null, confidence: conf('medium', 0.6) },
  ],
  furniture: [
    piece('bed'),
    piece('fabric-wardrobe'),
    piece('study-table'),
    piece('plastic-chair'),
    piece('dressing-table', 'medium'),
    piece('bedside-table', 'medium'),
    piece('window-ac'),
    piece('wall-mirror', 'low'),
    piece('wall-clock', 'medium'),
    piece('photo-collage', 'medium'),
    piece('poster', 'medium'),
  ],
  occlusions: [{ what: 'geyser', hides: 'wall', box: null }],
  relationships: [{ subject: 'wall-hanging', relation: 'behind', object: 'study-table' }],
};

const opts = (version: 9 | 10, over: Record<string, unknown> = {}) => ({
  compilerVersion: version,
  fragments: version === 10 ? DEFAULT_FRAGMENTS_V10 : DEFAULT_FRAGMENTS_V9,
  concept: 1,
  roomFacts: BEDROOM,
  provider: 'gemini',
  input: { width: 1536, height: 2048 },
  ...over,
});
const withDirections = (s: GenerationSpec, reading: RoomReadingV3 | null = BEDROOM) => ({
  ...s,
  directions: specFromControlsV3(s, null, { reading }),
});
const section = (c: ReturnType<typeof compile>, id: string) =>
  c.sections.find((s) => s.id === id)!.text;
const v10 = (s: GenerationSpec, reading: RoomReadingV3 | null = BEDROOM, over = {}) =>
  compile(withDirections(s, reading), FAKE_FEATURES, opts(10, { roomFacts: reading, ...over }));

describe('compiler v10: doors', () => {
  it('names each door with its wall, side and covering', () => {
    expect(coveringWords('laminate-marble-pattern')).toBe('laminate marble-pattern');
    expect(doorsFromReading(BEDROOM)).toEqual([
      'the door on the back wall at the right, with its laminate marble-pattern covering',
    ]);
    expect(doorsFromReading(LONGEST)).toEqual([
      'the door on the back wall at the right, with its laminate marble-pattern covering',
      'the door on the right wall at the left, with its teak veneer',
    ]);
    expect(doorsFromReading(BEDROOM, { faces: false })).toEqual([
      'the door on the back wall at the right',
    ]);
  });

  it('a door with no covering known keeps its present face and style; any confidence', () => {
    const r = { ...BEDROOM, doors: [door('unclear', 'centre', null, 'low')] };
    expect(doorsFromReading(r)).toEqual([
      'the door in the middle, with its present face and style',
    ]);
    expect(doorsFromReading({ ...BEDROOM, doors: [] })).toEqual([]);
    expect(doorsFromReading(null)).toEqual([]);
  });

  it('strict and flexible keep each door exactly; conceptual may refinish, never move', () => {
    for (const mode of ['strict', 'flexible'] as const) {
      const p = section(v10(base({ preservation: mode })), 'preservation');
      expect(p, mode).toContain(
        'each door with its shape, panels or flush face, covering, colour and handle, never a panelled door for a flush one',
      );
      expect(p, mode).toContain(
        'Each door stays as it is now: the door on the back wall at the right, with its laminate marble-pattern covering.',
      );
      // The bare "the door" is not listed again among the fixed elements.
      expect(p, mode).toContain('Here they include the window, the ceiling fan');
      expect(p, mode).not.toMatch(/Here they include[^.]*\bthe door\b/);
    }
    const c = section(v10(base({ preservation: 'conceptual' })), 'preservation');
    expect(c).toContain(
      'The doors keep their place and size, their finish may change: the door on the back wall at the right.',
    );
    expect(c).not.toContain('laminate');
    expect(c).toContain('keep their places; only their finishes may change');
  });

  it('with no reading the door rule is still in the fixed rule', () => {
    const p = section(v10(base(), null), 'preservation');
    expect(p).toContain('each door with its shape, panels or flush face');
    expect(p).not.toContain('Each door stays as it is now');
  });
});

describe('compiler v10: small wall items', () => {
  it('slug words: mirrors, clocks, shelves, hooks, rails, switchboards; not furniture parts', () => {
    for (const s of [
      'wall-mirror',
      'mirror',
      'wall-clock',
      'wall-shelf',
      'floating-shelves',
      'hooks',
      'hanging-rail',
      'switchboard',
    ])
      expect(isWallItemLabel(s), s).toBe(true);
    for (const s of [
      'dressing-table-mirror',
      'wardrobe-mirror',
      'bookshelf',
      'shoe-rack',
      'curtain-rail',
      'pooja-shelf',
      'photo-frame',
      'bed',
    ])
      expect(isWallItemLabel(s), s).toBe(false);
    expect(wallItemsFromReading(LONGEST)).toEqual(['the wall clock', 'the wall mirror']);
    const hooks: RoomReadingV3 = {
      ...LONGEST,
      furniture: [...LONGEST.furniture, piece('wall-shelf', 'low')],
      relationships: [{ subject: 'hooks', relation: 'on', object: 'wall' }],
      occlusions: [{ what: 'hanging-rail', hides: 'wall', box: null }],
    };
    expect(wallItemsFromReading(hooks)).toEqual([
      'the wall clock',
      'the wall mirror',
      'the wall shelf',
      'the hanging rail',
    ]);
    expect(wallItemsFromReading(BEDROOM)).toEqual(['the wall mirror']);
  });

  it('strict restyles only the finish; flexible replaces with the same type and size', () => {
    const s = section(v10(base()), 'preservation');
    expect(s).toContain(DEFAULT_FRAGMENTS_V10['preservation.wall10.strict']);
    expect(s).toContain('only their finish restyled');
    expect(s).toContain('Here they include the wall mirror.');
    const f = section(v10(base({ preservation: 'flexible' })), 'preservation');
    expect(f).toContain(DEFAULT_FRAGMENTS_V10['preservation.wall10.flexible']);
    expect(f).toContain('Here they include the wall mirror.');
    const c = section(v10(base({ preservation: 'conceptual' })), 'preservation');
    expect(c).not.toContain('Small wall items');
    expect(c).not.toContain('the wall mirror');
  });

  it('a wall item the reading saw well is named once, not also as furniture', () => {
    const r = { ...BEDROOM, furniture: [...BEDROOM.furniture, piece('wall-shelf')] };
    expect(furnitureFromReadingV10(r)).toEqual(['the bed', 'the fabric wardrobe']);
    const p = section(v10(base(), r), 'preservation');
    expect(p).toContain('Its main furniture is the bed and the fabric wardrobe.');
    expect(p).toContain('Here they include the wall shelf and the wall mirror.');
  });
});

describe('compiler v10: limits, older versions, seed 086', () => {
  it('the staging bedroom keeps every named list; the longest drops furniture and fixed first', () => {
    const plain = v10(base());
    expect(plain.warnings).not.toContain('trimmed');
    const pb = section(plain, 'preservation');
    expect(pb).toContain('Its main furniture is the bed and the fabric wardrobe.');
    expect(pb).toContain('Here they include the window, the ceiling fan');
    expect(pb).toContain('Each door stays as it is now: the door on the back wall at the right');
    expect(pb).toContain('Here they include the wall mirror.');

    const c = v10(base(), LONGEST);
    expect(c.compiler_version).toBe(10);
    expect(c.instruction.length).toBeLessThanOrEqual(INSTRUCTION_MAX);
    const p = section(c, 'preservation');
    // Dropped in the priority order: the furniture list, then the fixed-element list.
    expect(p).not.toContain('Its main furniture is');
    expect(p).not.toMatch(/Here they include the window/);
    // Kept: both doors with their coverings, the wall items, the personal items, the room logic.
    expect(p).toContain(
      'Each door stays as it is now: the door on the back wall at the right, with its laminate marble-pattern covering; the door on the right wall at the left, with its teak veneer.',
    );
    expect(p).toContain('Here they include the wall clock and the wall mirror.');
    expect(p).toContain(
      'In this photo they include the photo collage, the poster and the wall hanging.',
    );
    expect(p).toContain('This is a bedroom; it stays one.');
    expect(section(c, 'room_logic')).not.toBe('');
  });

  it('long words drop the named lists in order, never the rules or the member words', () => {
    const words = 'Warm, calm and earthy with cane and linen. '.repeat(30);
    const cases = [
      { spec: base({ prompt_text: words }), keep: ['wall colour', 'floor'] },
      { spec: base({ prompt_text: words.slice(0, 300) }), keep: ['wall colour', 'the bed'] },
      { spec: base({ preservation: 'flexible' as const, prompt_text: words }), keep: [] },
      { spec: base({ preservation: 'conceptual' as const, prompt_text: words }), keep: [] },
      { spec: base(), keep: ['wall colour', 'floor', 'the study table', 'the mirror'] },
    ];
    for (const [i, x] of cases.entries()) {
      const c = v10(x.spec, LONGEST, { keepList: x.keep });
      expect(c.instruction.length, `case ${i}`).toBeLessThanOrEqual(INSTRUCTION_MAX);
      const p = section(c, 'preservation');
      expect(p, `case ${i}`).toContain(DEFAULT_FRAGMENTS_V10['preservation.frame10']);
      expect(p, `case ${i}`).toMatch(/Religious (?:and devotional )?objects/);
      expect(p, `case ${i}`).toContain('the photo collage');
      if (x.spec.preservation !== 'conceptual') {
        expect(p, `case ${i}`).toContain('each door with its shape, panels or flush face');
        expect(p, `case ${i}`).toContain('Small wall items stay in place');
      }
      // Lists go in order: doors are named whenever the wall items are, and the wall items whenever
      // the fixed elements are, which are named whenever the furniture is.
      const has = {
        furniture: p.includes('Its main furniture is'),
        fixed: /Here they include the window/.test(p),
        wall: /Here they include the wall/.test(p),
        doors: p.includes('the door on the back wall at the right'),
      };
      if (has.furniture) expect(has.fixed, `case ${i}`).toBe(true);
      if (has.fixed && x.spec.preservation !== 'conceptual')
        expect(has.wall, `case ${i}`).toBe(true);
      if (has.wall) expect(has.doors, `case ${i}`).toBe(true);
    }
    // With the longest words the member's words are kept as fully as the most compact form allows.
    const long = v10(base({ prompt_text: words }), LONGEST);
    const compact = v10(base({ prompt_text: words }), { ...LONGEST, doors: [], furniture: [] });
    expect(section(long, 'user_instruction').length).toBeGreaterThan(0);
    expect(section(compact, 'user_instruction').length).toBeGreaterThan(0);
  });

  it('every other section is v9, and v9 itself is unchanged by v10', () => {
    const s = withDirections(base());
    const a = compile(s, FAKE_FEATURES, opts(9));
    const b = compile(s, FAKE_FEATURES, opts(10));
    expect(a.compiler_version).toBe(9);
    expect(section(a, 'preservation')).toContain(DEFAULT_FRAGMENTS_V9['preservation.strict9']);
    expect(section(a, 'preservation')).not.toContain('Each door stays as it is now');
    for (const id of [
      'system_rules',
      'room_facts',
      'room_logic',
      'style',
      'negative',
      'provider_format',
    ])
      expect(section(b, id), id).toBe(section(a, id));
  });

  it('snapshot: strict bedroom with the laminate door and the wall mirror, no words', () => {
    expect(v10(base()).instruction).toMatchSnapshot();
  });

  it('snapshot: strict, no reading', () => {
    expect(v10(base(), null).instruction).toMatchSnapshot();
  });

  it('the c10 map: no measurement, money or em dash; seed 086 stores it and e7, inactive', () => {
    for (const k of FRAGMENT_KEYS_V10) {
      expect(MEASUREMENT_RE.test(DEFAULT_FRAGMENTS_V10[k]), k).toBe(false);
      expect(MONEY_RE.test(DEFAULT_FRAGMENTS_V10[k]), k).toBe(false);
      expect(DEFAULT_FRAGMENTS_V10[k]).not.toMatch(/—/);
    }
    const sql = readFileSync(
      join(__dirname, '..', '..', '..', 'db', 'seeds', '086_aia_doors_wall_items.sql'),
      'utf8',
    );
    const c10 = /'c10',[\s\S]*?'(\{"kind":"compiler_fragments"[\s\S]*?\})', false\)/.exec(sql);
    expect(fragmentsV10FromSchema(JSON.parse(c10![1]!.replace(/''/g, "'")))).toEqual(
      DEFAULT_FRAGMENTS_V10,
    );
    const e7 = /'e7',[\s\S]*?'(\{"kind":"edit_fragments"[\s\S]*?\})', false\)/.exec(sql);
    const parsed = JSON.parse(e7![1]!.replace(/''/g, "'")) as {
      compiler_version: string;
      fragments: Record<string, string>;
    };
    expect(parsed.compiler_version).toBe('e7');
    expect(Object.keys(parsed.fragments).sort()).toEqual([...EDIT_FRAGMENT_KEYS_V7].sort());
    expect(parsed.fragments).toEqual(DEFAULT_EDIT_FRAGMENTS);
    expect(editVersionFrom(parsed)).toBe('e7');
    expect(sql).not.toMatch(/—/);
    expect(sql).not.toMatch(/, true\)/);
  });
});

describe('edit e7', () => {
  const input = {
    kind: 'colour' as const,
    scope: 'local' as const,
    instruction: 'make the curtains beige',
    maskMode: 'none' as const,
    bounds: { x0: 0.3, y0: 0.2, x1: 0.6, y1: 0.5 },
  };
  it('e7 is e6 plus the door and wall item rules; e6 is unchanged', () => {
    const e6 = compileEdit({ ...input, version: 'e6', keepList: ['floor'] });
    const e7 = compileEdit({ ...input, version: 'e7', keepList: ['floor'] });
    expect(e7.compiler_version).toBe('e7');
    expect(e6.compiler_version).toBe('e6');
    const doors = DEFAULT_EDIT_FRAGMENTS['edit.keep.doors'];
    const wall = DEFAULT_EDIT_FRAGMENTS['edit.keep.wall_items'];
    expect(e6.instruction).not.toContain(doors);
    expect(e7.instruction).toContain(doors);
    expect(e7.instruction).toContain(wall);
    expect(e7.instruction.replace(` ${doors} ${wall}`, '')).toBe(e6.instruction);
    expect(doors).toContain('panels or flush face, covering, colour and handle');
    expect(wall).toContain('mirrors, wall clocks, wall shelves, hooks and hanging rails');
    expect(`${doors} ${wall}`).not.toMatch(/—/);
    expect(Object.keys(DEFAULT_EDIT_FRAGMENTS_V6)).not.toContain('edit.keep.doors');
    expect(editFragmentsFrom({ fragments: {} })['edit.keep.wall_items']).toBe(wall);
    expect(editVersionFrom({ compiler_version: 'e7' })).toBe('e7');
  });
});
