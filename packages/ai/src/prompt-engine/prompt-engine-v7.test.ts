import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  STYLE_SPECS,
  WorkspaceRoomType,
  type GenerationSpec,
  type RoomReadingV3,
} from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { FAKE_FEATURES, FAKE_ROOM_V3 } from '../fake';
import { MEASUREMENT_RE, MONEY_RE } from '../hooks';
import {
  AUTO_ROOM_STYLES,
  DEFAULT_EDIT_FRAGMENTS,
  DEFAULT_EDIT_FRAGMENTS_V4,
  DEFAULT_FRAGMENTS_V6,
  DEFAULT_FRAGMENTS_V7,
  EDIT_FRAGMENT_KEYS_V4,
  FRAGMENT_KEYS_V7,
  INSTRUCTION_MAX,
  asksFunctionChange,
  candidateStyles,
  compile,
  compileEdit,
  distinctConceptStyles,
  editVersionFrom,
  fixedFromReading,
  fragmentsV7FromSchema,
  furnitureFromReading,
  resolveAutoStyles,
  resolveAutoStylesV2,
  specFromControlsV3,
} from './index';

/** AIA-2 (compiler v7, edit e4) and AIA-3 (Auto styles v2). */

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

/** The founder's pink bedroom, as a reading would see it (bed, wardrobe, grilled window, vents). */
const BEDROOM: RoomReadingV3 = {
  ...FAKE_ROOM_V3,
  room_type_guess: 'bedroom',
  field_confidence: { ...FAKE_ROOM_V3.field_confidence, room_type: conf('high', 0.85) },
  windows: [
    { ...FAKE_ROOM_V3.windows[0]!, kind: 'window', wall: 'back', confidence: conf('high', 0.9) },
    {
      ...FAKE_ROOM_V3.windows[1]!,
      kind: 'ventilator',
      wall: 'left',
      confidence: conf('medium', 0.6),
    },
  ],
  doors: [{ ...FAKE_ROOM_V3.doors[0]!, wall: 'right', confidence: conf('high', 0.8) }],
  features: [
    { slug: 'ceiling_fan', wall: 'unclear', box: null, confidence: conf('high', 0.9) },
    { slug: 'grille', wall: 'back', box: null, confidence: conf('medium', 0.6) },
    { slug: 'niche', wall: 'left', box: null, confidence: conf('low', 0.2) },
  ],
  furniture: [
    {
      category: 'bed',
      material: 'wood',
      condition: 'good',
      box: null,
      confidence: conf('high', 0.95),
    },
    {
      category: 'wardrobe',
      material: 'fabric',
      condition: 'worn',
      box: null,
      confidence: conf('high', 0.8),
    },
    {
      category: 'study-table',
      material: null,
      condition: 'unclear',
      box: null,
      confidence: conf('low', 0.3),
    },
  ],
};

const opts = (version: 6 | 7, over: Record<string, unknown> = {}) => ({
  compilerVersion: version,
  fragments: version === 7 ? DEFAULT_FRAGMENTS_V7 : DEFAULT_FRAGMENTS_V6,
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
const preservationOf = (c: ReturnType<typeof compile>) =>
  c.sections.find((s) => s.id === 'preservation')!.text;

describe('compiler v7 preservation (AIA-2)', () => {
  it('keeps the v6 rules (mode, sacred, keep list), frames in every mode, and records compiler 7', () => {
    const s = withDirections(base());
    const v6 = compile(s, FAKE_FEATURES, opts(6, { keepList: ['floor'] }));
    const v7 = compile(s, FAKE_FEATURES, opts(7, { keepList: ['floor'] }));
    const p = preservationOf(v7);
    expect(p.startsWith(DEFAULT_FRAGMENTS_V7['preservation.strict'])).toBe(true);
    expect(p).toContain(DEFAULT_FRAGMENTS_V7['preservation.frame']);
    expect(p).not.toContain(DEFAULT_FRAGMENTS_V7['preservation.camera']);
    expect(p).toContain(DEFAULT_FRAGMENTS_V7['preservation.sacred']);
    expect(p).toContain('the same colour, material, pattern, shape and place: floor.');
    expect(v7.compiler_version).toBe(7);
    expect(v6.compiler_version).toBe(6);
    // Without a keep list nothing is trimmed, and every section other than preservation is v6's.
    const v6Plain = compile(s, FAKE_FEATURES, opts(6));
    const v7Plain = compile(s, FAKE_FEATURES, opts(7));
    expect(v7Plain.warnings).not.toContain('trimmed');
    for (const sec of v6Plain.sections.filter((x) => x.id !== 'preservation'))
      expect(v7Plain.sections.find((x) => x.id === sec.id)!.text).toBe(sec.text);
  });

  it('keeps the function and names the room and furniture from the reading', () => {
    const p = preservationOf(compile(withDirections(base()), FAKE_FEATURES, opts(7)));
    expect(p).toContain(DEFAULT_FRAGMENTS_V7['preservation.function']);
    expect(p).toContain('This room is a bedroom and stays a bedroom.');
    expect(p).toContain('Its main furniture is the bed and the wardrobe.');
    // A low-confidence piece is not named.
    expect(p).not.toContain('study table');
    expect(p).not.toContain(DEFAULT_FRAGMENTS_V7['preservation.function.unknown']);
  });

  it('names the fixed elements the reading saw (openings, grille, fan)', () => {
    expect(fixedFromReading(BEDROOM)).toEqual([
      'the window',
      'the ventilator',
      'the door',
      'the ceiling fan',
      'the grille',
    ]);
    expect(fixedFromReading(FAKE_ROOM_V3)).toEqual(['the windows', 'the door', 'the ceiling fan']);
    const p = preservationOf(compile(withDirections(base()), FAKE_FEATURES, opts(7)));
    expect(p).toContain(DEFAULT_FRAGMENTS_V7['preservation.fixed']);
    expect(p).toContain(
      'Here they include the window, the ventilator, the door, the ceiling fan and the grille.',
    );
    expect(p).toContain(DEFAULT_FRAGMENTS_V7['preservation.frame']);
  });

  it('with Auto and no reading it says so and never defaults to a living room', () => {
    const s = withDirections(base(), null);
    const p = preservationOf(compile(s, FAKE_FEATURES, opts(7, { roomFacts: null })));
    expect(p).toContain(DEFAULT_FRAGMENTS_V7['preservation.function.unknown']);
    expect(p).toContain('Never turn it into a living room');
    expect(p).not.toContain('This room is a');
    expect(p).not.toContain('Here they include');
  });

  it('the room type setting wins over the reading', () => {
    const s = withDirections(base({ room_type: 'study_home_office' }));
    const p = preservationOf(compile(s, FAKE_FEATURES, opts(7)));
    expect(p).toContain('This room is a study or home office and stays a study or home office.');
  });

  it('a low-confidence room guess is not named', () => {
    const r = {
      ...BEDROOM,
      field_confidence: { ...BEDROOM.field_confidence, room_type: conf('low', 0.2) },
    };
    const p = preservationOf(
      compile(withDirections(base(), r), FAKE_FEATURES, opts(7, { roomFacts: r })),
    );
    expect(p).not.toContain('This room is a');
    expect(p).not.toContain(DEFAULT_FRAGMENTS_V7['preservation.function.unknown']);
  });

  it("the member's own words can change the function", () => {
    for (const w of [
      'Turn it into a study',
      'Replace the bed with a sofa-bed',
      'Make it a guest room',
      'remove the desks and add a carpet',
    ])
      expect(asksFunctionChange(w), w).toBe(true);
    for (const w of [
      'Make the bed walnut',
      'make it brighter',
      'More luxurious',
      '',
      'a calm room',
    ])
      expect(asksFunctionChange(w), w).toBe(false);
    const s = withDirections(base({ prompt_text: 'Turn this into a home office' }));
    const p = preservationOf(compile(s, FAKE_FEATURES, opts(7)));
    expect(p).toContain(DEFAULT_FRAGMENTS_V7['preservation.function.asked']);
    expect(p).not.toContain(DEFAULT_FRAGMENTS_V7['preservation.function']);
    expect(p).not.toContain('stays a bedroom');
    // The fixed elements still stay.
    expect(p).toContain(DEFAULT_FRAGMENTS_V7['preservation.fixed']);
  });

  it('conceptual keeps positions but may change finishes; flexible keeps the full fixed list', () => {
    const conceptual = preservationOf(
      compile(withDirections(base({ preservation: 'conceptual' })), FAKE_FEATURES, opts(7)),
    );
    expect(conceptual).toContain(DEFAULT_FRAGMENTS_V7['preservation.fixed.conceptual']);
    expect(conceptual).not.toContain(DEFAULT_FRAGMENTS_V7['preservation.fixed']);
    expect(conceptual).toContain(DEFAULT_FRAGMENTS_V7['preservation.function']);
    const flexible = preservationOf(
      compile(withDirections(base({ preservation: 'flexible' })), FAKE_FEATURES, opts(7)),
    );
    expect(flexible).toContain(DEFAULT_FRAGMENTS_V7['preservation.fixed']);
    expect(flexible).toContain(DEFAULT_FRAGMENTS_V7['preservation.frame']);
    expect(conceptual).toContain(DEFAULT_FRAGMENTS_V7['preservation.frame']);
  });

  it('sacred objects are named by the sacred rule, not as furniture', () => {
    const r: RoomReadingV3 = {
      ...BEDROOM,
      furniture: [
        ...BEDROOM.furniture,
        {
          category: 'mandir-unit',
          material: null,
          condition: 'good',
          box: null,
          confidence: conf('high', 0.9),
        },
      ],
    };
    expect(furnitureFromReading(r)).toEqual(['the bed', 'the wardrobe']);
  });

  it('a long request stays inside the limit; the named lists go before the words are cut', () => {
    const words = 'Warm, calm and earthy with cane and linen. '.repeat(30);
    const s = withDirections(base({ prompt_text: words, concepts: 1 }));
    const c = compile(s, FAKE_FEATURES, opts(7, { keepList: ['wall colour', 'floor'] }));
    expect(c.warnings).toContain('trimmed');
    expect(c.instruction.length).toBeLessThanOrEqual(INSTRUCTION_MAX);
    const p = preservationOf(c);
    expect(p).toContain(DEFAULT_FRAGMENTS_V7['preservation.frame']);
    expect(p).toContain(DEFAULT_FRAGMENTS_V7['preservation.fixed']);
    expect(p).toContain('This room is a bedroom and stays a bedroom.');
    expect(p).not.toContain('Here they include');
    // A short request keeps the lists.
    expect(
      preservationOf(
        compile(withDirections(base({ prompt_text: 'Calm' })), FAKE_FEATURES, opts(7)),
      ),
    ).toContain('Here they include');
  });

  it('snapshot: strict bedroom, no words', () => {
    expect(compile(withDirections(base()), FAKE_FEATURES, opts(7)).instruction).toMatchSnapshot();
  });

  it('the c7 map: no measurement, money or em dash; seed 080 stores it and e4, inactive', () => {
    for (const k of FRAGMENT_KEYS_V7) {
      expect(MEASUREMENT_RE.test(DEFAULT_FRAGMENTS_V7[k]), k).toBe(false);
      expect(MONEY_RE.test(DEFAULT_FRAGMENTS_V7[k]), k).toBe(false);
      expect(DEFAULT_FRAGMENTS_V7[k]).not.toMatch(/—/);
    }
    const sql = readFileSync(
      join(__dirname, '..', '..', '..', 'db', 'seeds', '080_aia_same_room.sql'),
      'utf8',
    );
    const c7 = /'c7',[\s\S]*?'(\{"kind":"compiler_fragments"[\s\S]*?\})', false\)/.exec(sql);
    expect(fragmentsV7FromSchema(JSON.parse(c7![1]!.replace(/''/g, "'")))).toEqual(
      DEFAULT_FRAGMENTS_V7,
    );
    const e4 = /'e4',[\s\S]*?'(\{"kind":"edit_fragments"[\s\S]*?\})', false\)/.exec(sql);
    const parsed = JSON.parse(e4![1]!.replace(/''/g, "'")) as {
      compiler_version: string;
      fragments: Record<string, string>;
    };
    expect(parsed.compiler_version).toBe('e4');
    expect(Object.keys(parsed.fragments).sort()).toEqual([...EDIT_FRAGMENT_KEYS_V4].sort());
    expect(parsed.fragments).toEqual(DEFAULT_EDIT_FRAGMENTS_V4);
    expect(editVersionFrom(parsed)).toBe('e4');
    expect(sql).not.toMatch(/—/);
    expect(sql).not.toMatch(/, true\)/);
  });
});

describe('edit e4 (AIA-2)', () => {
  const input = {
    kind: 'colour' as const,
    scope: 'local' as const,
    instruction: 'make the sofa beige',
    maskMode: 'none' as const,
    bounds: { x0: 0.3, y0: 0.6, x1: 0.6, y1: 0.9 },
  };
  it('e4 is e3 plus the fixed-element rule; e3 is unchanged', () => {
    const e3 = compileEdit({ ...input, version: 'e3', keepList: ['floor'] });
    const e4 = compileEdit({ ...input, version: 'e4', keepList: ['floor'] });
    expect(e4.compiler_version).toBe('e4');
    expect(e3.instruction).not.toContain(DEFAULT_EDIT_FRAGMENTS['edit.keep.fixed']);
    expect(e4.instruction).toContain(DEFAULT_EDIT_FRAGMENTS['edit.keep.fixed']);
    expect(e4.instruction.replace(` ${DEFAULT_EDIT_FRAGMENTS['edit.keep.fixed']}`, '')).toBe(
      e3.instruction,
    );
    expect(DEFAULT_EDIT_FRAGMENTS['edit.keep.fixed']).not.toMatch(/—/);
  });
});

describe('Auto styles v2 (AIA-3)', () => {
  const library = new Set(STYLE_SPECS.map((s) => s.slug as string));

  it('every room type has its own picks, all library styles', () => {
    for (const room of WorkspaceRoomType.options) {
      expect(AUTO_ROOM_STYLES[room].length, room).toBeGreaterThan(0);
      for (const slug of AUTO_ROOM_STYLES[room]) expect(library.has(slug), slug).toBe(true);
    }
  });

  it('the bedroom, study and seminar room no longer all get Contemporary Indian', () => {
    const bedroom = resolveAutoStylesV2({ room_type_guess: 'bedroom' }, null, 'auto', 1);
    const study = resolveAutoStylesV2({ room_type_guess: 'study' }, null, 'auto', 1);
    const unknown = resolveAutoStylesV2(null, null, 'auto', 1);
    for (const x of [bedroom, study, unknown]) expect(x[0]).not.toBe('contemporary-indian');
    // ARD 07 Auto with no reading (the baseline: every reading was blocked) gave this to every room.
    expect(resolveAutoStyles(null, null, 'auto', 1)).toEqual(['contemporary-indian']);
    expect(new Set([bedroom[0], study[0]]).size).toBe(2);
  });

  it('is deterministic, and the project key rotates among the first picks', () => {
    const a = resolveAutoStylesV2(null, null, 'bedroom_master', 3, { key: 'project-a' });
    expect(resolveAutoStylesV2(null, null, 'bedroom_master', 3, { key: 'project-a' })).toEqual(a);
    const firsts = new Set(
      Array.from(
        { length: 12 },
        (_, i) => resolveAutoStylesV2(null, null, 'bedroom_master', 1, { key: `p${i}` })[0],
      ),
    );
    expect(firsts.size).toBeGreaterThan(1);
    for (const f of firsts) expect(AUTO_ROOM_STYLES.bedroom_master.slice(0, 3)).toContain(f);
  });

  it('gives each concept a different style; "More like this" avoids the styles shown', () => {
    const four = resolveAutoStylesV2(null, null, 'pooja', 4, { key: 'k' });
    expect(new Set(four).size).toBe(4);
    const shown = resolveAutoStylesV2(null, null, 'living', 2, { key: 'k' });
    const again = resolveAutoStylesV2(null, null, 'living', 2, { key: 'k', avoid: shown });
    expect(again.filter((x) => shown.includes(x))).toEqual([]);
    // With every style shown, it still answers (the shown ones, in order).
    const all = STYLE_SPECS.map((s) => s.slug as string);
    expect(resolveAutoStylesV2(null, null, 'living', 2, { avoid: all })).toHaveLength(2);
  });

  it('a kept style comes first and a disliked one never appears', () => {
    const prefs = {
      liked_styles: ['industrial'],
      disliked_styles: ['japandi'],
      liked_materials: [],
      avoid_materials: [],
      colour_mood: null,
    };
    const picks = resolveAutoStylesV2(null, prefs, 'bedroom_master', 15);
    expect(picks[0]).toBe('industrial');
    expect(picks).not.toContain('japandi');
  });

  it('candidateStyles uses v2 only when asked (compiler 7); words naming a style still win', () => {
    const s = base({ room_type: 'study_home_office', concepts: 2 });
    const v2 = candidateStyles(s, 2, { autoStyles: { key: 'k' } }).map((x) => x.slug);
    expect(v2).toEqual(resolveAutoStylesV2(null, null, 'study_home_office', 2, { key: 'k' }));
    expect(candidateStyles(s, 2).map((x) => x.slug)).toEqual(
      resolveAutoStyles(null, null, 'study_home_office', 2),
    );
    expect(
      candidateStyles(base({ prompt_text: 'a Scandinavian study' }), 2, { autoStyles: {} }).map(
        (x) => x.slug,
      ),
    ).toEqual(['scandinavian']);
    // Two concepts from the controls get two different library styles.
    const dirs = specFromControlsV3(s, null, { autoStyles: { key: 'k' } });
    expect(new Set(dirs.map((d) => d.style_slug)).size).toBe(2);
  });

  it('distinctConceptStyles replaces a repeated brief style with the next unused candidate', () => {
    const s = base({ room_type: 'living', concepts: 3 });
    const candidates = candidateStyles(s, 3, { autoStyles: { key: 'k' } });
    const dirs = specFromControlsV3(s, null, { autoStyles: { key: 'k' } });
    const repeated = [dirs[0]!, { ...dirs[1]!, style_slug: dirs[0]!.style_slug }, dirs[2]!];
    const fixed = distinctConceptStyles(repeated, s, candidates, []);
    expect(new Set(fixed.map((d) => d.style_slug)).size).toBe(3);
    expect(fixed[0]).toBe(repeated[0]);
    expect(fixed[2]).toBe(repeated[2]);
    expect(fixed[1]!.style_slug).toBe(dirs[1]!.style_slug);
    expect(fixed[1]!.index).toBe(2);
    // A chosen style is left alone.
    const chosen = base({ style_slug: 'japandi', concepts: 2 });
    expect(distinctConceptStyles(repeated, chosen, candidates, [])).toEqual(repeated);
  });
});
