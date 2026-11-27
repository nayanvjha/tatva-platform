import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  ConceptDesignReport,
  STYLE_SPECS,
  styleSpec,
  type GenerationSpec,
  type RoomReadingV3,
} from '@tatva/contracts';
import { MATERIAL_CARDS, materialCardFor, paletteRoles } from '@tatva/core';
import { describe, expect, it } from 'vitest';
import { FAKE_FEATURES, FAKE_ROOM_V3 } from '../fake';
import { MEASUREMENT_RE, MONEY_RE } from '../hooks';
import {
  DEFAULT_FRAGMENTS_V10,
  DEFAULT_FRAGMENTS_V11,
  FRAGMENT_KEYS_V11,
  INSTRUCTION_MAX,
  buildDesignReport,
  colourWord,
  compile,
  fragmentsV11FromSchema,
  materialGuideLine,
  paletteJobs,
  reportPalette,
  safeLocal,
  safeWhere,
  specFromControlsV3,
  wallsLocked,
} from './index';

/** Compiler v11 (T2-5): the design knowledge (palette jobs, material cards) in the generation brief. */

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
  concepts: 3,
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
) => ({
  kind: 'door' as const,
  wall,
  horizontal,
  box: null,
  covering,
  confidence: conf('high', 0.85),
});

/** The staging bedroom of the AIA-7 tests (laminate door, bed, fabric wardrobe, grille, wall mirror). */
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

/** The longest realistic bedroom of the AIA-7 tests. */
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

const opts = (version: 10 | 11, over: Record<string, unknown> = {}) => ({
  compilerVersion: version,
  fragments: version === 11 ? DEFAULT_FRAGMENTS_V11 : DEFAULT_FRAGMENTS_V10,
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
const run = (
  version: 10 | 11,
  s: GenerationSpec,
  reading: RoomReadingV3 | null = BEDROOM,
  over: Record<string, unknown> = {},
) =>
  compile(
    withDirections(s, reading),
    FAKE_FEATURES,
    opts(version, { roomFacts: reading, ...over }),
  );

/** One direction in a given style with the given materials (palette and the rest from the style). */
const styled = (slug: string, materials: string[], over: Partial<GenerationSpec> = {}) => {
  const st = styleSpec(slug)!;
  return base({
    concepts: 1,
    directions: [
      {
        index: 1,
        label: st.display_name,
        style_slug: slug,
        palette: st.palette,
        materials,
        lighting: [],
      },
    ],
    ...over,
  });
};

const UNSAFE =
  /\b(doors?|windows?|sills?|floors?|kitchen|vanity|bathroom|shutters?|pendant|sofa|bed|dining|wardrobes?|handles?)\b/i;

describe('compiler v11: palette jobs', () => {
  it('each colour gets the core paletteRoles job, about 60/30/10', () => {
    const palette = ['#e9dfcf', '#b9a184', '#9a6b4b', '#55604a', '#2c2a25'];
    const jobs = paletteJobs(palette);
    expect(jobs.map((j) => j.role)).toEqual(
      paletteRoles(palette.map((hex) => ({ hex, name: colourWord(hex) }))).map((c) => c.role),
    );
    const st = section(run(11, base()), 'style');
    expect(st).toContain('Colours by job: ');
    expect(st).toMatch(/\(#[0-9a-f]{6}\) on the walls \(about 60%\)/);
    expect(st).toMatch(/\(#[0-9a-f]{6}\) on curtains, upholstery and rugs \(about 30%\)/);
    expect(st).toMatch(/\(#[0-9a-f]{6}\) as small accents \(about 10%\)/);
    // The plain v10 colour list is replaced, not repeated.
    expect(st).not.toContain('Colours: ');
  });

  it('when the member keeps the walls, the main colour goes on the largest surfaces except them', () => {
    expect(wallsLocked(base(), ['wall colour'])).toBe(true);
    expect(wallsLocked(base({ materials: { floor: null, walls: 'keep' } }), [])).toBe(true);
    expect(wallsLocked(base({ materials: { floor: null, walls: 'paint' } }), [])).toBe(false);
    expect(wallsLocked(base(), ['the wall mirror', 'floor'])).toBe(false);
    expect(wallsLocked(base(), ['the walls'])).toBe(true);
    expect(wallsLocked(base(), ['the paint'])).toBe(true);
    for (const k of ['wall shelves', 'wall art', 'the wall light', 'the door on the back wall'])
      expect(wallsLocked(base(), [k]), k).toBe(false);
    expect(wallsLocked(base(), [])).toBe(false);
    for (const c of [
      run(11, base(), BEDROOM, { keepList: ['wall colour'] }),
      run(11, base({ materials: { floor: null, walls: 'keep' } })),
    ]) {
      const st = section(c, 'style');
      expect(st).toContain('on the largest surfaces except the walls (about 60%)');
      expect(st).not.toContain('on the walls (about 60%)');
    }
  });
});

describe('compiler v11: materials and where they go', () => {
  it('matches material words to cards, unmatched ones stay plain names', () => {
    expect(materialCardFor('light-oak')?.slug).toBe('oak');
    expect(materialCardFor('raw-linen')?.slug).toBe('linen');
    expect(materialCardFor('walnut-veneer')?.slug).toBe('walnut');
    expect(materialCardFor('kota-stone')?.slug).toBe('stone');
    expect(materialCardFor('boucle')).toBeNull();
    const line = materialGuideLine(DEFAULT_FRAGMENTS_V11, ['raw-linen', 'boucle', 'teak'], 2);
    expect(line).toBe(
      'Materials: raw linen for curtains and cushion covers, as Indian linen and linen-cotton blends; boucle; teak, as sagwan from local mills.',
    );
    expect(materialGuideLine(DEFAULT_FRAGMENTS_V11, ['raw-linen', 'teak'], 1)).toBe(
      'Materials: raw linen for curtains; teak.',
    );
    expect(materialGuideLine(DEFAULT_FRAGMENTS_V11, ['raw-linen', 'teak'], 0)).toBe(
      'Materials: raw linen; teak.',
    );
  });

  it('never sends a card place that contradicts the preservation rules, nor a size or brands', () => {
    for (const [slug, card] of Object.entries(MATERIAL_CARDS)) {
      for (const w of safeWhere(card.use)) expect(w, slug).not.toMatch(UNSAFE);
      const local = safeLocal(card.local);
      if (local) {
        expect(MEASUREMENT_RE.test(local), slug).toBe(false);
        expect(local, slug).not.toMatch(/brand/i);
      }
    }
    expect(safeLocal(MATERIAL_CARDS.laminate!.local)).toBeNull();
    expect(safeWhere(MATERIAL_CARDS.teak!.use)).toEqual([]);
    expect(safeWhere(MATERIAL_CARDS.cane!.use)).toEqual([]);
  });

  it('every card in every mode: no fixed element, measurement, price or em dash in the brief', () => {
    for (const mode of ['strict', 'flexible', 'conceptual'] as const) {
      for (const slug of Object.keys(MATERIAL_CARDS)) {
        const c = compile(
          styled('japandi', [slug], { preservation: mode }),
          FAKE_FEATURES,
          opts(11, { roomFacts: null }),
        );
        const mats = /Materials: [^.]*\./.exec(section(c, 'style'))?.[0] ?? '';
        expect(mats, `${mode} ${slug}`).not.toMatch(UNSAFE);
        expect(MEASUREMENT_RE.test(c.instruction), `${mode} ${slug}`).toBe(false);
        expect(MONEY_RE.test(c.instruction), `${mode} ${slug}`).toBe(false);
        expect(c.instruction, `${mode} ${slug}`).not.toMatch(/—/);
        expect(c.instruction.length).toBeLessThanOrEqual(INSTRUCTION_MAX);
      }
    }
  });
});

describe('compiler v11: limits and older versions', () => {
  it('the staging bedroom: every v10 named list, room logic and the knowledge, under the limit', () => {
    for (const concept of [1, 2, 3]) {
      const a = run(10, base(), BEDROOM, { concept });
      const b = run(11, base(), BEDROOM, { concept });
      expect(b.compiler_version).toBe(11);
      expect(b.instruction.length, `concept ${concept}`).toBeLessThanOrEqual(INSTRUCTION_MAX);
      expect(section(b, 'preservation'), `concept ${concept}`).toBe(section(a, 'preservation'));
      expect(section(b, 'room_logic')).toBe(section(a, 'room_logic'));
      const p = section(b, 'preservation');
      expect(p).toContain('Each door stays as it is now: the door on the back wall at the right');
      expect(p).toContain('Here they include the wall mirror.');
      expect(section(b, 'style')).toContain('(about 60%)');
      // At least one material is told where it goes on this room.
      expect(section(b, 'style'), `concept ${concept}`).toMatch(/Materials: [^.]* for [a-z]/);
    }
  });

  it('an unsure room fact c10 keeps is never lost to the knowledge', () => {
    // A smaller room than the staging bedroom, so c10 has room for the unsure fact.
    const unsure: RoomReadingV3 = {
      ...BEDROOM,
      doors: [],
      furniture: [piece('bed')],
      windows: [
        ...BEDROOM.windows,
        {
          ...FAKE_ROOM_V3.windows[0]!,
          kind: 'window',
          wall: 'right',
          covering: null,
          confidence: conf('low', 0.3),
        },
      ],
    };
    for (const concept of [1, 2, 3]) {
      const a = run(10, base(), unsure, { concept });
      const b = run(11, base(), unsure, { concept });
      expect(section(a, 'room_facts')).toContain('f there is a window on the right wall, keep it');
      expect(section(b, 'room_facts'), `concept ${concept}`).toBe(section(a, 'room_facts'));
      expect(section(b, 'preservation'), `concept ${concept}`).toBe(section(a, 'preservation'));
      expect(b.instruction.length).toBeLessThanOrEqual(INSTRUCTION_MAX);
    }
  });

  it('long rooms and long words: v11 never cuts more than v10 does, and fits', () => {
    const words = 'Warm, calm and earthy with cane and linen. '.repeat(30);
    const cases = [
      { spec: base({ prompt_text: words }), keep: ['wall colour', 'floor'] },
      { spec: base({ prompt_text: words.slice(0, 300) }), keep: ['the bed'] },
      { spec: base({ preservation: 'flexible' as const }), keep: [] },
      { spec: base({ preservation: 'conceptual' as const, prompt_text: words }), keep: [] },
      { spec: base(), keep: ['wall colour', 'floor', 'the study table', 'the mirror'] },
    ];
    for (const [i, x] of cases.entries()) {
      const a = run(10, x.spec, LONGEST, { keepList: x.keep });
      const b = run(11, x.spec, LONGEST, { keepList: x.keep });
      expect(b.instruction.length, `case ${i}`).toBeLessThanOrEqual(INSTRUCTION_MAX);
      expect(section(b, 'style'), `case ${i}`).toContain('Colours by job: ');
      const pb = section(b, 'preservation');
      expect(pb, `case ${i}`).toContain(DEFAULT_FRAGMENTS_V11['preservation.frame10']);
      expect(pb, `case ${i}`).toContain('the photo collage');
      if (x.spec.preservation !== 'conceptual')
        expect(pb, `case ${i}`).toContain('each door with its shape, panels or flush face');
      // Doors stay named whenever v10 named them.
      if (section(a, 'preservation').includes('Each door stays as it is now'))
        expect(pb, `case ${i}`).toContain('Each door stays as it is now');
    }
  });

  it('every section other than style is v10, and v10 is unchanged by v11', () => {
    const s = withDirections(base());
    const a = compile(s, FAKE_FEATURES, opts(10));
    const b = compile(s, FAKE_FEATURES, opts(11));
    expect(a.compiler_version).toBe(10);
    expect(section(a, 'style')).toContain('Colours: ');
    expect(section(a, 'style')).not.toContain('Colours by job');
    for (const id of [
      'system_rules',
      'room_facts',
      'room_logic',
      'preferences',
      'user_instruction',
      'preservation',
      'negative',
      'provider_format',
    ])
      expect(section(b, id), id).toBe(section(a, id));
  });

  it('snapshot: strict bedroom, concept 1, no words', () => {
    expect(run(11, base()).instruction).toMatchSnapshot();
  });

  it('snapshot: strict, no reading', () => {
    expect(run(11, base(), null).instruction).toMatchSnapshot();
  });

  it('every style in the library compiles under the limit in each mode', () => {
    for (const st of STYLE_SPECS)
      for (const mode of ['strict', 'flexible', 'conceptual'] as const) {
        const c = compile(
          styled(st.slug, st.materials, { preservation: mode }),
          FAKE_FEATURES,
          opts(11, { roomFacts: LONGEST }),
        );
        expect(c.instruction.length, `${st.slug} ${mode}`).toBeLessThanOrEqual(INSTRUCTION_MAX);
        expect(c.instruction, st.slug).not.toMatch(/—/);
        expect(MEASUREMENT_RE.test(c.instruction), st.slug).toBe(false);
      }
  });
});

describe('seed 090 and the c11 map', () => {
  it('no measurement, money or em dash; seed 090 stores c11, inactive, and no edit row', () => {
    for (const k of FRAGMENT_KEYS_V11) {
      expect(MEASUREMENT_RE.test(DEFAULT_FRAGMENTS_V11[k]), k).toBe(false);
      expect(MONEY_RE.test(DEFAULT_FRAGMENTS_V11[k]), k).toBe(false);
      expect(DEFAULT_FRAGMENTS_V11[k]).not.toMatch(/—/);
    }
    const sql = readFileSync(
      join(__dirname, '..', '..', '..', 'db', 'seeds', '090_t25_design_knowledge.sql'),
      'utf8',
    );
    const c11 = /'c11',[\s\S]*?'(\{"kind":"compiler_fragments"[\s\S]*?\})', false\)/.exec(sql);
    expect(fragmentsV11FromSchema(JSON.parse(c11![1]!.replace(/''/g, "'")))).toEqual(
      DEFAULT_FRAGMENTS_V11,
    );
    expect(sql).not.toContain("'room_edit'");
    expect(sql).not.toMatch(/—/);
    expect(sql).not.toMatch(/, true\)/);
  });
});

describe('design report: palette shares for c11 runs only', () => {
  const st = styleSpec('japandi')!;
  const direction = {
    index: 1,
    label: st.display_name,
    style_slug: st.slug,
    palette: st.palette,
    materials: st.materials,
    lighting: [],
  };
  const report = (compilerVersion: number, keepList: string[] = []) =>
    buildDesignReport({
      outputId: '00000000-0000-4000-8000-000000000001',
      conceptLabel: null,
      spec: base({ concepts: 1, directions: [direction] }),
      index: 0,
      style: st,
      reading: BEDROOM,
      keepList,
      compilerVersion,
    });

  it('c10 reports keep share null and the lightness uses, exactly as before', () => {
    const r = report(10);
    expect(r.palette).toEqual(reportPalette(direction));
    expect(r.palette.every((p) => p.share === null)).toBe(true);
  });

  it('c11 reports fill 60/30/10 from the same jobs the image model was given', () => {
    const r = report(11);
    expect(ConceptDesignReport.safeParse(r).success).toBe(true);
    const jobs = paletteJobs(st.palette);
    const shareOf = { main: 60, secondary: 30, accent: 10, anchor: null, support: null } as const;
    expect(r.palette.map((p) => p.share)).toEqual(jobs.map((j) => shareOf[j.role]));
    expect(
      r.palette
        .filter((p) => p.share !== null)
        .map((p) => p.share)
        .sort(),
    ).toEqual([10, 30, 60]);
    expect(r.palette.find((p) => p.share === 60)!.use).toBe('Walls and large surfaces');
    expect(r.changes[0]!.text).toMatch(/^Walls refinished in /);
    const kept = report(11, ['wall colour']);
    expect(kept.palette.find((p) => p.share === 60)!.use).toBe('Largest surfaces except the walls');
    expect(kept.changes.some((c) => c.text.startsWith('Walls refinished'))).toBe(false);
  });
});
