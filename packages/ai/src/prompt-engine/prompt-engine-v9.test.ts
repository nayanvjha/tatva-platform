import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { STYLE_SPECS, styleSpec, type GenerationSpec, type RoomReadingV3 } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { FAKE_FEATURES, FAKE_ROOM_V3 } from '../fake';
import { MEASUREMENT_RE, MONEY_RE } from '../hooks';
import {
  AUTO_OFFICE_STYLES,
  AUTO_ROOM_STYLES,
  AUTO_ROOM_STYLES_V3,
  DEFAULT_EDIT_FRAGMENTS,
  DEFAULT_EDIT_FRAGMENTS_V5,
  DEFAULT_EDIT_FRAGMENTS_V6,
  DEFAULT_FRAGMENTS_V8,
  DEFAULT_FRAGMENTS_V9,
  EDIT_FRAGMENT_KEYS_V6,
  FRAGMENT_KEYS_V9,
  INSTRUCTION_MAX,
  buildDesignReport,
  candidateStyles,
  compile,
  compileEdit,
  editFragmentsFrom,
  editVersionFrom,
  fragmentsV9FromSchema,
  furnitureFromReadingV9,
  isBedSlug,
  isPersonalLabel,
  mentionsPersonal,
  personalFromReading,
  readingRoomKind,
  reportSummary,
  resolveAutoStylesV2,
  roomLogicV9,
  specFromControlsV3,
  suggestedTaskLighting,
} from './index';

/** Compiler v9 and edit e6 (personal items, per-piece strict), AIA-6 Auto styles, room kind, report. */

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

/** The founder's pink bedroom (as the v8 test): bed, fabric wardrobe, arched grilled window, AC unit. */
const BEDROOM: RoomReadingV3 = {
  ...FAKE_ROOM_V3,
  room_type_guess: 'bedroom',
  field_confidence: { ...FAKE_ROOM_V3.field_confidence, room_type: conf('high', 0.85) },
  windows: [
    {
      ...FAKE_ROOM_V3.windows[0]!,
      kind: 'window',
      wall: 'back',
      covering: 'arched-grille',
      confidence: conf('high', 0.9),
    },
    {
      ...FAKE_ROOM_V3.windows[1]!,
      kind: 'ventilator',
      wall: 'left',
      covering: null,
      confidence: conf('medium', 0.6),
    },
  ],
  doors: [{ ...FAKE_ROOM_V3.doors[0]!, wall: 'right', confidence: conf('high', 0.8) }],
  features: [
    { slug: 'ceiling_fan', wall: 'unclear', box: null, confidence: conf('high', 0.9) },
    { slug: 'grille', wall: 'back', box: null, confidence: conf('medium', 0.6) },
  ],
  furniture: [piece('bed'), piece('fabric-wardrobe'), piece('window-ac')],
  occlusions: [{ what: 'geyser', hides: 'wall', box: null }],
  relationships: [],
};

/**
 * The study-bedroom (staging reading c34ea1bc / fa5d5c49): a weak "study" guess, a bed, a desk, the
 * photo collage and the wall hanging (the reading names it only in a relationship).
 */
const STUDY_BEDROOM: RoomReadingV3 = {
  ...BEDROOM,
  room_type_guess: 'study',
  field_confidence: { ...FAKE_ROOM_V3.field_confidence, room_type: conf('low', 0.3) },
  furniture: [
    piece('desk'),
    piece('bed-frame'),
    piece('plastic-chair', 'medium'),
    piece('photo-collage', 'medium'),
  ],
  features: [],
  occlusions: [],
  relationships: [{ subject: 'wall-hanging', relation: 'behind', object: 'desk' }],
};

/** The seminar room (staging reading 319e5afa): guess "other", desks, monitor, projector screen. */
const SEMINAR: RoomReadingV3 = {
  ...BEDROOM,
  room_type_guess: 'other',
  field_confidence: { ...FAKE_ROOM_V3.field_confidence, room_type: conf('medium', 0.6) },
  windows: [],
  features: [{ slug: 'ceiling_fan', wall: 'unclear', box: null, confidence: conf('high', 0.9) }],
  furniture: [
    piece('desk'),
    piece('desk'),
    piece('leather-chair', 'medium'),
    piece('monitor', 'medium'),
    piece('projector-screen'),
  ],
  occlusions: [],
  relationships: [],
};

const opts = (version: 8 | 9, over: Record<string, unknown> = {}) => ({
  compilerVersion: version,
  fragments: version === 9 ? DEFAULT_FRAGMENTS_V9 : DEFAULT_FRAGMENTS_V8,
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
const v9 = (s: GenerationSpec, reading: RoomReadingV3 | null = BEDROOM, over = {}) =>
  compile(withDirections(s, reading), FAKE_FEATURES, opts(9, { roomFacts: reading, ...over }));

describe('compiler v9: furniture type by mode', () => {
  it('strict keeps each piece as the same type, size and place and only restyles it', () => {
    const c = v9(base());
    const p = section(c, 'preservation');
    expect(c.compiler_version).toBe(9);
    expect(p.startsWith(DEFAULT_FRAGMENTS_V9['preservation.strict9'])).toBe(true);
    expect(p).toContain('never a built-in');
    expect(p).toContain('a cot stays a cot or bed; a desk stays a desk');
    expect(p).toContain('only restyle it: finish, upholstery, cover or bedding');
    expect(p).not.toContain(DEFAULT_FRAGMENTS_V8['preservation.strict.styled']);
    // v8's soft styling, framing, function, fixed-element and sacred rules are kept.
    expect(p).toContain(DEFAULT_FRAGMENTS_V9['preservation.soft9']);
    expect(p).toContain('never rumpled');
    expect(p).toContain(DEFAULT_FRAGMENTS_V9['preservation.frame8']);
    expect(p).toContain(DEFAULT_FRAGMENTS_V9['preservation.function9']);
    expect(p).toContain(DEFAULT_FRAGMENTS_V9['preservation.fixed.windows9']);
    expect(p).toContain('grilles and bars in the same pattern, arched or straight');
    expect(p).toContain('window and wall AC units, coolers and geysers');
    expect(p).toContain(DEFAULT_FRAGMENTS_V9['preservation.keepsakes9']);
    expect(p).toContain('Religious and devotional objects');
    expect(p).toContain('This is a bedroom; it stays one.');
    expect(p).toContain('Its main furniture is the bed and the fabric wardrobe.');
    expect(p).toContain('the arched window grille, the window AC unit and the geyser');
  });

  it('flexible may replace a piece only with the same type and a similar footprint', () => {
    const p = section(v9(base({ preservation: 'flexible' })), 'preservation');
    expect(p.startsWith(DEFAULT_FRAGMENTS_V9['preservation.flexible9'])).toBe(true);
    expect(p).toContain('same type and a similar footprint');
    expect(p).toContain(DEFAULT_FRAGMENTS_V9['preservation.function9']);
    expect(p).not.toContain(DEFAULT_FRAGMENTS_V9['preservation.soft9']);
    expect(p).toContain(DEFAULT_FRAGMENTS_V9['preservation.fixed.windows9']);
  });

  it('conceptual may change furniture types but keeps the room use and fixed places', () => {
    const p = section(v9(base({ preservation: 'conceptual' })), 'preservation');
    expect(p).toContain(DEFAULT_FRAGMENTS_V9['preservation.function9.conceptual']);
    expect(p).toContain('Other pieces may change type');
    expect(p).not.toContain(DEFAULT_FRAGMENTS_V9['preservation.function9']);
    expect(p).not.toContain('Its main furniture is');
    expect(p).toContain(DEFAULT_FRAGMENTS_V9['preservation.fixed.conceptual']);
  });

  it('words that change the room or its furniture still win in every mode', () => {
    for (const mode of ['strict', 'flexible', 'conceptual'] as const) {
      const p = section(
        v9(base({ preservation: mode, prompt_text: 'replace the cot with a sofa' })),
        'preservation',
      );
      expect(p, mode).toContain(DEFAULT_FRAGMENTS_V9['preservation.function.asked']);
    }
  });
});

describe('compiler v9: personal and sentimental items', () => {
  it('stay like sacred objects in every mode, named from the reading', () => {
    for (const mode of ['strict', 'flexible', 'conceptual'] as const) {
      const p = section(v9(base({ preservation: mode }), STUDY_BEDROOM), 'preservation');
      expect(p, mode).toContain(DEFAULT_FRAGMENTS_V9['preservation.keepsakes9']);
      expect(p, mode).toContain('photo walls and collages, family photos, posters and banners');
      expect(p, mode).toContain(
        'In this photo they include the photo collage and the wall hanging.',
      );
    }
    // The collage is a personal item, not furniture.
    expect(furnitureFromReadingV9(STUDY_BEDROOM)).not.toContain('the photo collage');
  });

  it("the member's words that name a personal item change only that item", () => {
    const p = section(
      v9(
        base({ preservation: 'flexible', prompt_text: 'move the family photos above the desk' }),
        STUDY_BEDROOM,
      ),
      'preservation',
    );
    expect(p).toContain(DEFAULT_FRAGMENTS_V9['preservation.personal.asked']);
    expect(p).not.toContain(DEFAULT_FRAGMENTS_V9['preservation.keepsakes9']);
    // The sacred rules then stand apart, as in v8.
    expect(p).toContain(DEFAULT_FRAGMENTS_V9['preservation.sacred']);
  });

  it('sacred and personal objects the reading saw are named together', () => {
    const r: RoomReadingV3 = {
      ...STUDY_BEDROOM,
      furniture: [...STUDY_BEDROOM.furniture, piece('mandir-unit')],
    };
    const p = section(v9(base(), r), 'preservation');
    expect(p).toContain(
      'In this photo they include the mandir unit, the photo collage and the wall hanging.',
    );
    // Words naming a sacred object in flexible: v5's asked rule, the personal rule apart.
    const asked = section(
      v9(base({ preservation: 'flexible', prompt_text: 'polish the brass diya' }), r),
      'preservation',
    );
    expect(asked).toContain(DEFAULT_FRAGMENTS_V9['preservation.sacred.asked']);
    expect(asked).toContain(DEFAULT_FRAGMENTS_V9['preservation.personal']);
    expect(asked).toContain('In this room photo that includes the mandir unit.');
  });

  it('personal words: whole words, never sacred, never a drawing room', () => {
    expect(isPersonalLabel('photo-collage')).toBe(true);
    expect(isPersonalLabel('wall-hanging')).toBe(true);
    expect(isPersonalLabel('poster')).toBe(true);
    expect(isPersonalLabel('trophy-shelf')).toBe(true);
    expect(isPersonalLabel('certificate-frame')).toBe(true);
    expect(isPersonalLabel('wardrobe')).toBe(false);
    expect(isPersonalLabel('wall-art')).toBe(false);
    expect(isPersonalLabel('photo-of-ganesha')).toBe(false);
    expect(mentionsPersonal('make the drawing room cosy')).toBe(false);
    expect(mentionsPersonal("keep my children's drawings")).toBe(true);
    expect(personalFromReading(BEDROOM)).toEqual([]);
    expect(personalFromReading(null)).toEqual([]);
  });
});

describe('room kind from the reading', () => {
  it('a weak bedroom guess with a bed, a weak study guess with a bed, a seminar room', () => {
    const weakBedroom: RoomReadingV3 = {
      ...BEDROOM,
      field_confidence: { ...BEDROOM.field_confidence, room_type: conf('low', 0.3) },
      furniture: [piece('bed', 'low'), piece('laptop')],
    };
    expect(readingRoomKind(BEDROOM)).toEqual({
      kind: 'bedroom',
      confidence: 'high',
      source: 'reading',
    });
    expect(readingRoomKind(weakBedroom)).toMatchObject({ kind: 'bedroom', confidence: 'medium' });
    expect(readingRoomKind(STUDY_BEDROOM)).toMatchObject({ kind: 'bedroom', source: 'furniture' });
    expect(readingRoomKind(SEMINAR)).toMatchObject({ kind: 'office', confidence: 'medium' });
    expect(readingRoomKind(null)).toBeNull();
    expect(readingRoomKind({ ...SEMINAR, furniture: [] })).toBeNull();
    expect(isBedSlug('folding-bed')).toBe(true);
    expect(isBedSlug('bedding')).toBe(false);
    expect(isBedSlug('bedside-table')).toBe(false);
    expect(isBedSlug('bed-side-table')).toBe(false);
  });

  it('compiler 9 names the room and writes room logic from it', () => {
    const seminar = v9(base(), SEMINAR);
    expect(section(seminar, 'preservation')).toContain(
      'This is a seminar room or office; it stays one.',
    );
    expect(section(seminar, 'room_logic')).toContain(DEFAULT_FRAGMENTS_V9['room.office9']);
    const study = v9(base(), STUDY_BEDROOM);
    expect(section(study, 'preservation')).toContain('This is a bedroom; it stays one.');
    expect(section(study, 'room_logic')).toContain(DEFAULT_FRAGMENTS_V9['room.bedroom9']);
    // v8 on the same seminar room names no room (the guess is "other").
    const v8 = compile(
      withDirections(base(), SEMINAR),
      FAKE_FEATURES,
      opts(8, { roomFacts: SEMINAR }),
    );
    expect(section(v8, 'preservation')).not.toContain('This room is');
  });

  it('room logic: no "nothing personal", no built-in storage or fewer pieces in strict', () => {
    const strict = roomLogicV9(DEFAULT_FRAGMENTS_V9, base(), {
      ...BEDROOM,
      space_impression: 'compact',
    });
    expect(strict).toBe(DEFAULT_FRAGMENTS_V9['room.bedroom9']);
    expect(strict).not.toContain('nothing personal');
    const guest = roomLogicV9(
      DEFAULT_FRAGMENTS_V9,
      base({ room_type: 'bedroom_guest', preservation: 'conceptual' }),
      BEDROOM,
    );
    expect(guest).toContain(DEFAULT_FRAGMENTS_V9['room.bedroom_guest9']);
    expect(guest).toContain(DEFAULT_FRAGMENTS_V9['logic.compact']);
    const master = roomLogicV9(
      DEFAULT_FRAGMENTS_V9,
      base({ room_type: 'bedroom_master', preservation: 'flexible' }),
      BEDROOM,
    );
    expect(master).not.toContain(DEFAULT_FRAGMENTS_V9['logic.storage']);
    expect(master).toContain(DEFAULT_FRAGMENTS_V9['room.bedroom_master']);
  });
});

describe('compiler v9: limits, older versions, seed 084', () => {
  it('always fits the 3800-character instruction; the rules are never dropped', () => {
    const sacred: RoomReadingV3 = {
      ...STUDY_BEDROOM,
      furniture: [...STUDY_BEDROOM.furniture, piece('mandir-unit')],
    };
    const cases = [
      { spec: base(), reading: BEDROOM, keep: [] as string[] },
      { spec: base(), reading: STUDY_BEDROOM, keep: [] },
      { spec: base(), reading: SEMINAR, keep: [] },
      { spec: base(), reading: sacred, keep: ['wall colour', 'floor', 'the study table'] },
      {
        spec: base({ prompt_text: 'Warm, calm and earthy with cane and linen. '.repeat(30) }),
        reading: sacred,
        keep: ['wall colour', 'floor'],
      },
      { spec: base({ preservation: 'flexible' as const }), reading: STUDY_BEDROOM, keep: [] },
      { spec: base({ preservation: 'conceptual' as const }), reading: SEMINAR, keep: [] },
      { spec: base(), reading: null, keep: [] },
    ];
    for (const [i, x] of cases.entries()) {
      const c = v9(x.spec, x.reading, { keepList: x.keep });
      expect(c.instruction.length, `case ${i}`).toBeLessThanOrEqual(INSTRUCTION_MAX);
      const p = section(c, 'preservation');
      expect(p, `case ${i}`).toContain(
        x.spec.preservation === 'conceptual'
          ? 'Doors, windows with their grilles'
          : 'grilles and bars in the same pattern',
      );
      expect(p, `case ${i}`).toContain(DEFAULT_FRAGMENTS_V9['preservation.frame8']);
      expect(p, `case ${i}`).toMatch(
        /personal keepsakes|Personal and sentimental items|mention a personal item/,
      );
      expect(p, `case ${i}`).toContain('Religious and devotional objects');
    }
    // With no words, the founder's bedroom keeps the reading's named lists.
    const plain = section(v9(base()), 'preservation');
    expect(plain).toContain('Its main furniture is');
    expect(plain).toContain('Here they include');
  });

  it('every other section is v8, and v8 itself is unchanged by v9', () => {
    const s = withDirections(base());
    const a = compile(s, FAKE_FEATURES, opts(8));
    const b = compile(s, FAKE_FEATURES, opts(9));
    expect(a.compiler_version).toBe(8);
    expect(section(a, 'preservation')).toContain(
      DEFAULT_FRAGMENTS_V8['preservation.strict.styled'],
    );
    expect(section(a, 'room_logic')).toContain('nothing personal on display');
    for (const id of ['system_rules', 'room_facts', 'style', 'negative', 'provider_format'])
      expect(section(b, id), id).toBe(section(a, id));
  });

  it('snapshot: strict bedroom, no words', () => {
    expect(v9(base()).instruction).toMatchSnapshot();
  });

  it('snapshot: strict study-bedroom with personal items, no words', () => {
    expect(v9(base(), STUDY_BEDROOM).instruction).toMatchSnapshot();
  });

  it('the c9 map: no measurement, money or em dash; seed 084 stores it and e6, inactive', () => {
    for (const k of FRAGMENT_KEYS_V9) {
      expect(MEASUREMENT_RE.test(DEFAULT_FRAGMENTS_V9[k]), k).toBe(false);
      expect(MONEY_RE.test(DEFAULT_FRAGMENTS_V9[k]), k).toBe(false);
      expect(DEFAULT_FRAGMENTS_V9[k]).not.toMatch(/—/);
    }
    const sql = readFileSync(
      join(__dirname, '..', '..', '..', 'db', 'seeds', '084_aia_personal_items.sql'),
      'utf8',
    );
    const c9 = /'c9',[\s\S]*?'(\{"kind":"compiler_fragments"[\s\S]*?\})', false\)/.exec(sql);
    expect(fragmentsV9FromSchema(JSON.parse(c9![1]!.replace(/''/g, "'")))).toEqual(
      DEFAULT_FRAGMENTS_V9,
    );
    const e6 = /'e6',[\s\S]*?'(\{"kind":"edit_fragments"[\s\S]*?\})', false\)/.exec(sql);
    const parsed = JSON.parse(e6![1]!.replace(/''/g, "'")) as {
      compiler_version: string;
      fragments: Record<string, string>;
    };
    expect(parsed.compiler_version).toBe('e6');
    expect(Object.keys(parsed.fragments).sort()).toEqual([...EDIT_FRAGMENT_KEYS_V6].sort());
    expect(parsed.fragments).toEqual(DEFAULT_EDIT_FRAGMENTS_V6);
    expect(editVersionFrom(parsed)).toBe('e6');
    expect(sql).not.toMatch(/—/);
    expect(sql).not.toMatch(/, true\)/);
  });
});

describe('edit e6', () => {
  const input = {
    kind: 'colour' as const,
    scope: 'local' as const,
    instruction: 'make the curtains beige',
    maskMode: 'none' as const,
    bounds: { x0: 0.3, y0: 0.2, x1: 0.6, y1: 0.5 },
  };
  it('e6 is e5 plus the personal item rule; e5 is unchanged', () => {
    const e5 = compileEdit({ ...input, version: 'e5', keepList: ['floor'] });
    const e6 = compileEdit({ ...input, version: 'e6', keepList: ['floor'] });
    expect(e6.compiler_version).toBe('e6');
    expect(e5.compiler_version).toBe('e5');
    expect(e5.instruction).not.toContain(DEFAULT_EDIT_FRAGMENTS['edit.keep.personal']);
    expect(e6.instruction).toContain(DEFAULT_EDIT_FRAGMENTS['edit.keep.personal']);
    expect(e6.instruction.replace(` ${DEFAULT_EDIT_FRAGMENTS['edit.keep.personal']}`, '')).toBe(
      e5.instruction,
    );
    expect(DEFAULT_EDIT_FRAGMENTS['edit.keep.personal']).not.toMatch(/—/);
    expect(Object.keys(DEFAULT_EDIT_FRAGMENTS_V5)).not.toContain('edit.keep.personal');
    expect(editFragmentsFrom({ fragments: {} })['edit.keep.personal']).toBe(
      DEFAULT_EDIT_FRAGMENTS['edit.keep.personal'],
    );
  });
});

describe('AIA-6 Auto styles', () => {
  const keys = Array.from({ length: 40 }, (_, i) => `project-${i}`);
  const library = new Set(STYLE_SPECS.map((s) => s.slug as string));

  it('every table slug is a library style; bedrooms never list Minimalist first', () => {
    for (const list of [...Object.values(AUTO_ROOM_STYLES_V3), AUTO_OFFICE_STYLES])
      for (const slug of list) expect(library.has(slug), slug).toBe(true);
    for (const room of ['bedroom_master', 'bedroom_guest', 'bedroom_kids'] as const)
      expect(AUTO_ROOM_STYLES_V3[room].slice(0, 3)).not.toContain('minimal');
    // Rooms not tuned keep their AIA-3 picks.
    expect(AUTO_ROOM_STYLES_V3.kitchen_modular).toEqual(AUTO_ROOM_STYLES.kitchen_modular);
  });

  it('a read bedroom with no words leads with a warm style, rotates, never repeats', () => {
    const firsts = new Set<string>();
    for (const key of keys) {
      for (const reading of [BEDROOM, { room_type_guess: 'bedroom' as const }]) {
        const got = resolveAutoStylesV2(reading, null, 'auto', 3, { key, table: 'v3' });
        expect(got[0], key).not.toBe('minimal');
        expect(['transitional', 'contemporary-indian', 'japandi']).toContain(got[0]);
        expect(new Set(got).size).toBe(3);
        firsts.add(got[0]!);
      }
    }
    expect(firsts.size).toBeGreaterThan(1);
    // The AIA-3 table (compiler 7 and 8) is unchanged: a guest bedroom can still lead with Minimalist.
    expect(
      keys.some((key) => resolveAutoStylesV2(BEDROOM, null, 'auto', 1, { key })[0] === 'minimal'),
    ).toBe(true);
  });

  it('Minimalist leads a bedroom only when the member kept it; avoid still applies', () => {
    const kept = resolveAutoStylesV2(
      BEDROOM,
      {
        liked_styles: ['minimal'],
        disliked_styles: [],
        liked_materials: [],
        avoid_materials: [],
        colour_mood: null,
      },
      'auto',
      2,
      { table: 'v3' },
    );
    expect(kept[0]).toBe('minimal');
    const shown = resolveAutoStylesV2(BEDROOM, null, 'bedroom_master', 2, {
      table: 'v3',
      avoid: ['contemporary-indian', 'japandi', 'transitional'],
    });
    expect(shown).not.toContain('contemporary-indian');
    expect(shown[0]).not.toBe('minimal');
  });

  it('a seminar room or office leads with professional styles; a study with warm ones', () => {
    for (const key of keys) {
      const got = resolveAutoStylesV2(SEMINAR, null, 'auto', 2, { key, table: 'v3' });
      expect(['transitional', 'contemporary-classic', 'mid-century-modern']).toContain(got[0]);
      const study = resolveAutoStylesV2(null, null, 'study_home_office', 1, { key, table: 'v3' });
      expect(['mid-century-modern', 'transitional', 'japandi']).toContain(study[0]);
    }
    // A study-bedroom (weak study guess, a bed seen) is a bedroom.
    expect(['transitional', 'contemporary-indian', 'japandi']).toContain(
      resolveAutoStylesV2(STUDY_BEDROOM, null, 'auto', 1, { key: 'x', table: 'v3' })[0],
    );
  });

  it('the brief candidates follow the table, and words that name a style still win', () => {
    const c = candidateStyles(base({ concepts: 2 }), 2, {
      reading: BEDROOM,
      autoStyles: { key: 'p', table: 'v3' },
    });
    expect(c.map((x) => x.slug)).not.toContain('minimal');
    const named = candidateStyles(base({ prompt_text: 'a minimalist bedroom' }), 1, {
      reading: BEDROOM,
      autoStyles: { key: 'p', table: 'v3' },
    });
    expect(named[0]!.slug).toBe('minimal');
  });
});

describe('AIA-6 design report', () => {
  const report = (over: {
    label?: string | null;
    spec?: GenerationSpec;
    reading?: RoomReadingV3 | null;
    slug?: string;
  }) => {
    const spec = over.spec ?? base();
    const style = styleSpec(over.slug ?? 'scandinavian');
    return buildDesignReport({
      outputId: '00000000-0000-4000-8000-000000000001',
      conceptLabel: over.label ?? null,
      spec: {
        ...spec,
        directions: [
          {
            index: 1,
            label: over.label ?? style!.display_name,
            style_slug: style!.slug,
            lighting: [],
          },
        ],
      },
      index: 0,
      style: { ...style!, lighting_approach: [] },
      reading: over.reading === undefined ? BEDROOM : over.reading,
      compilerVersion: 9,
    });
  };

  it('the summary never repeats the style name', () => {
    const r = report({ label: 'Scandinavian' });
    expect(r.summary.startsWith('A Scandinavian design for your bedroom.')).toBe(true);
    expect(r.summary).not.toMatch(/Scandinavian: A Scandinavian/);
    expect(reportSummary('Warm Japandi retreat', 'Japandi', 'bedroom', [])).toBe(
      'Warm Japandi retreat for your bedroom.',
    );
    expect(reportSummary('Calm corner', 'Art Deco', 'study', ['Japandi'])).toBe(
      'Calm corner: An Art Deco design for your study. Japandi.',
    );
    expect(reportSummary('Japandi', 'Japandi', 'room', ['Japandi'])).toBe(
      'A Japandi design for your room.',
    );
  });

  it('task lighting is suggested from the room when the style has none', () => {
    const bed = report({});
    expect(bed.lighting.task).toEqual(['Suggested: a reading lamp or wall light beside the bed']);
    const studyBed = report({ reading: STUDY_BEDROOM });
    expect(studyBed.lighting.task).toEqual([
      'Suggested: a reading lamp or wall light beside the bed',
      'Suggested: a desk lamp on the desk',
    ]);
    const seminar = report({ reading: SEMINAR });
    expect(seminar.lighting.task[0]).toContain('even overhead light over the desks');
    expect(seminar.summary).toContain('your seminar room or office');
    expect(suggestedTaskLighting(base({ room_type: 'study_home_office' }), null)[0]).toContain(
      'desk lamp',
    );
    // Nothing known: nothing suggested.
    expect(report({ reading: null }).lighting.task).toEqual([]);
    // A task line from the direction or style wins; nothing is added.
    expect(suggestedTaskLighting(base(), null)).toEqual([]);
  });

  it('personal items are listed as kept; no price, measurement or em dash', () => {
    const r = report({ reading: STUDY_BEDROOM });
    const kept = r.kept.map((k) => k.text);
    expect(kept).toContain('Photo collage, untouched');
    expect(kept).toContain('Wall hanging, untouched');
    expect(kept).toContain('The room stays a bedroom.');
    const all = JSON.stringify(r);
    expect(MONEY_RE.test(all)).toBe(false);
    expect(all).not.toMatch(/—/);
  });
});
