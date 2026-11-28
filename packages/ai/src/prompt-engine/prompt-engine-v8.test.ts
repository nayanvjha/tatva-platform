import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { styleSpec, type GenerationSpec, type RoomReadingV3 } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { FAKE_FEATURES, FAKE_ROOM_V3 } from '../fake';
import { GEMINI_FEATURES } from '../gemini';
import { MEASUREMENT_RE, MONEY_RE } from '../hooks';
import {
  DEFAULT_EDIT_FRAGMENTS,
  DEFAULT_EDIT_FRAGMENTS_V5,
  DEFAULT_FRAGMENTS_V7,
  DEFAULT_FRAGMENTS_V8,
  EDIT_FRAGMENT_KEYS_V5,
  FRAGMENT_KEYS_V8,
  INSTRUCTION_MAX,
  appliancesFromReading,
  applianceWords,
  buildDesignReport,
  compile,
  compileEdit,
  editFragmentsFrom,
  editVersionFrom,
  fixedFromReadingV8,
  fragmentsV8FromSchema,
  furnitureFromReadingV8,
  grillesFromReading,
  outputLongEdge,
  reportLighting,
  specFromControlsV3,
} from './index';

/** Compiler v8 and edit e5 (windows, wall appliances, a strict that still designs), AIA-4 size, AIA-5 report. */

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

/**
 * The founder's pink bedroom (d8c6754e view): bed, fabric wardrobe, an arched grilled window with a
 * window AC unit, a ventilator, a door, a ceiling fan, a geyser seen behind the wardrobe.
 */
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
      category: 'window-ac',
      material: null,
      condition: 'good',
      box: null,
      confidence: conf('high', 0.85),
    },
  ],
  occlusions: [{ what: 'geyser', hides: 'wall', box: null }],
};

const opts = (version: 7 | 8, over: Record<string, unknown> = {}) => ({
  compilerVersion: version,
  fragments: version === 8 ? DEFAULT_FRAGMENTS_V8 : DEFAULT_FRAGMENTS_V7,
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

describe('compiler v8 preservation', () => {
  it('strict keeps the furniture and still designs: soft furnishings, bedding, declutter', () => {
    const c = compile(withDirections(base()), FAKE_FEATURES, opts(8));
    const p = preservationOf(c);
    expect(c.compiler_version).toBe(8);
    expect(p.startsWith(DEFAULT_FRAGMENTS_V8['preservation.strict.styled'])).toBe(true);
    expect(p).not.toContain(DEFAULT_FRAGMENTS_V8['preservation.strict']);
    expect(p).toContain(DEFAULT_FRAGMENTS_V8['preservation.soft']);
    expect(p).toContain('never rumpled');
    expect(p).toContain('Clear loose clothes, bags, cables and clutter');
    expect(p).toContain('curtains or blinds on the existing windows');
    expect(p).toContain(DEFAULT_FRAGMENTS_V8['preservation.frame8']);
    expect(p).toContain(DEFAULT_FRAGMENTS_V8['preservation.function8']);
    expect(p).toContain('This room is a bedroom and stays a bedroom.');
    expect(p).toContain(DEFAULT_FRAGMENTS_V8['preservation.sacred']);
  });

  it('strict and flexible keep grilles, their pattern, the frame material and colour, and wall appliances', () => {
    for (const mode of ['strict', 'flexible'] as const) {
      const p = preservationOf(
        compile(withDirections(base({ preservation: mode })), FAKE_FEATURES, opts(8)),
      );
      expect(p, mode).toContain(DEFAULT_FRAGMENTS_V8['preservation.fixed.windows']);
      expect(p, mode).toContain('grilles and bars in the same pattern, arched or straight');
      expect(p, mode).toContain('never a plain frame, glass or shutters instead');
      expect(p, mode).toContain('frames of the same material and colour');
      expect(p, mode).toContain('window and wall AC units, coolers and geysers');
    }
    const flexible = preservationOf(
      compile(withDirections(base({ preservation: 'flexible' })), FAKE_FEATURES, opts(8)),
    );
    // Soft styling is the strict rule; flexible already restyles freely.
    expect(flexible).not.toContain(DEFAULT_FRAGMENTS_V8['preservation.soft']);
    expect(flexible.startsWith(DEFAULT_FRAGMENTS_V8['preservation.flexible'])).toBe(true);
    const conceptual = preservationOf(
      compile(withDirections(base({ preservation: 'conceptual' })), FAKE_FEATURES, opts(8)),
    );
    expect(conceptual).toContain(DEFAULT_FRAGMENTS_V8['preservation.fixed.conceptual']);
    expect(conceptual).not.toContain(DEFAULT_FRAGMENTS_V8['preservation.fixed.windows']);
  });

  it('names the window grille, the AC unit and the geyser from the reading', () => {
    expect(grillesFromReading(BEDROOM)).toEqual(['the arched window grille']);
    expect(appliancesFromReading(BEDROOM)).toEqual(['the window AC unit', 'the geyser']);
    expect(fixedFromReadingV8(BEDROOM)).toEqual([
      'the window',
      'the ventilator',
      'the door',
      'the ceiling fan',
      'the arched window grille',
      'the window AC unit',
      'the geyser',
    ]);
    // The AC unit is a fixed element, not furniture.
    expect(furnitureFromReadingV8(BEDROOM)).toEqual(['the bed', 'the wardrobe']);
    const p = preservationOf(compile(withDirections(base()), FAKE_FEATURES, opts(8)));
    expect(p).toContain(
      'Here they include the window, the ventilator, the door, the ceiling fan, the arched window grille, the window AC unit and the geyser.',
    );
    expect(p).toContain('Its main furniture is the bed and the wardrobe.');
  });

  it('appliance and grille words', () => {
    expect(applianceWords('split-ac')).toBe('the split AC unit');
    expect(applianceWords('air-conditioner')).toBe('the AC unit');
    expect(applianceWords('air-cooler')).toBe('the air cooler');
    expect(applianceWords('water-heater')).toBe('the geyser');
    expect(applianceWords('cabinet')).toBeNull();
    expect(applianceWords('accent-chair')).toBeNull();
    const straight: RoomReadingV3 = {
      ...BEDROOM,
      windows: [{ ...BEDROOM.windows[0]!, covering: 'iron-bars' }],
      features: [],
    };
    expect(grillesFromReading(straight)).toEqual(['the window bars']);
    const featureOnly: RoomReadingV3 = {
      ...BEDROOM,
      windows: [{ ...BEDROOM.windows[0]!, covering: 'curtain' }],
    };
    expect(grillesFromReading(featureOnly)).toEqual(['the window grille']);
    expect(grillesFromReading(null)).toEqual([]);
  });

  it('every other section is v7, and v7 itself is unchanged by v8', () => {
    const s = withDirections(base());
    const v7 = compile(s, FAKE_FEATURES, opts(7));
    const v8 = compile(s, FAKE_FEATURES, opts(8));
    expect(v7.compiler_version).toBe(7);
    expect(preservationOf(v7)).toContain(DEFAULT_FRAGMENTS_V7['preservation.fixed']);
    expect(preservationOf(v7)).not.toContain(DEFAULT_FRAGMENTS_V8['preservation.soft']);
    for (const id of ['system_rules', 'room_facts', 'negative', 'provider_format'])
      expect(v8.sections.find((x) => x.id === id)!.text).toBe(
        v7.sections.find((x) => x.id === id)!.text,
      );
  });

  it('always fits the 3800-character instruction, with sacred objects, a keep list and long words', () => {
    const sacred: RoomReadingV3 = {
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
    const cases = [
      { spec: base(), reading: BEDROOM, keep: [] },
      { spec: base(), reading: sacred, keep: ['wall colour', 'floor', 'the study table'] },
      {
        spec: base({ prompt_text: 'Warm, calm and earthy with cane and linen. '.repeat(30) }),
        reading: sacred,
        keep: ['wall colour', 'floor'],
      },
      { spec: base({ preservation: 'flexible' as const }), reading: FAKE_ROOM_V3, keep: [] },
      { spec: base(), reading: null, keep: [] },
    ];
    for (const [i, x] of cases.entries()) {
      const c = compile(
        withDirections(x.spec, x.reading),
        FAKE_FEATURES,
        opts(8, { roomFacts: x.reading, keepList: x.keep }),
      );
      expect(c.instruction.length, `case ${i}`).toBeLessThanOrEqual(INSTRUCTION_MAX);
      const p = preservationOf(c);
      // The rules themselves are never dropped.
      expect(p, `case ${i}`).toContain('grilles and bars in the same pattern');
      expect(p, `case ${i}`).toContain(DEFAULT_FRAGMENTS_V8['preservation.frame8']);
    }
  });

  it('snapshot: strict bedroom, no words', () => {
    expect(compile(withDirections(base()), FAKE_FEATURES, opts(8)).instruction).toMatchSnapshot();
  });

  it('the c8 map: no measurement, money or em dash; seed 082 stores it and e5, inactive', () => {
    for (const k of FRAGMENT_KEYS_V8) {
      expect(MEASUREMENT_RE.test(DEFAULT_FRAGMENTS_V8[k]), k).toBe(false);
      expect(MONEY_RE.test(DEFAULT_FRAGMENTS_V8[k]), k).toBe(false);
      expect(DEFAULT_FRAGMENTS_V8[k]).not.toMatch(/—/);
    }
    const sql = readFileSync(
      join(__dirname, '..', '..', '..', 'db', 'seeds', '082_aia_designed_strict.sql'),
      'utf8',
    );
    const c8 = /'c8',[\s\S]*?'(\{"kind":"compiler_fragments"[\s\S]*?\})', false\)/.exec(sql);
    expect(fragmentsV8FromSchema(JSON.parse(c8![1]!.replace(/''/g, "'")))).toEqual(
      DEFAULT_FRAGMENTS_V8,
    );
    const e5 = /'e5',[\s\S]*?'(\{"kind":"edit_fragments"[\s\S]*?\})', false\)/.exec(sql);
    const parsed = JSON.parse(e5![1]!.replace(/''/g, "'")) as {
      compiler_version: string;
      fragments: Record<string, string>;
    };
    expect(parsed.compiler_version).toBe('e5');
    expect(Object.keys(parsed.fragments).sort()).toEqual([...EDIT_FRAGMENT_KEYS_V5].sort());
    // AIA-6: e6 adds a key to the defaults; seed 082 holds the e5 keys only.
    expect(parsed.fragments).toEqual(DEFAULT_EDIT_FRAGMENTS_V5);
    expect(editVersionFrom(parsed)).toBe('e5');
    expect(sql).not.toMatch(/—/);
    expect(sql).not.toMatch(/, true\)/);
  });
});

describe('edit e5', () => {
  const input = {
    kind: 'colour' as const,
    scope: 'local' as const,
    instruction: 'make the curtains beige',
    maskMode: 'none' as const,
    bounds: { x0: 0.3, y0: 0.2, x1: 0.6, y1: 0.5 },
  };
  it('e5 is e4 plus the window and wall appliance rule; e4 is unchanged', () => {
    const e4 = compileEdit({ ...input, version: 'e4', keepList: ['floor'] });
    const e5 = compileEdit({ ...input, version: 'e5', keepList: ['floor'] });
    expect(e5.compiler_version).toBe('e5');
    expect(e4.compiler_version).toBe('e4');
    expect(e4.instruction).not.toContain(DEFAULT_EDIT_FRAGMENTS['edit.keep.windows']);
    expect(e5.instruction).toContain(DEFAULT_EDIT_FRAGMENTS['edit.keep.windows']);
    expect(e5.instruction.replace(` ${DEFAULT_EDIT_FRAGMENTS['edit.keep.windows']}`, '')).toBe(
      e4.instruction,
    );
    expect(DEFAULT_EDIT_FRAGMENTS['edit.keep.windows']).not.toMatch(/—/);
    // A stored e4 row (no windows key) still compiles e4 exactly.
    expect(editFragmentsFrom({ fragments: {} })['edit.keep.windows']).toBe(
      DEFAULT_EDIT_FRAGMENTS['edit.keep.windows'],
    );
  });
});

describe('AIA-4 output size', () => {
  it('defaults to the 1024 of before and follows the setting up to the adapter limit', () => {
    expect(outputLongEdge(GEMINI_FEATURES)).toBe(1024);
    expect(outputLongEdge(GEMINI_FEATURES, 2048)).toBe(2048);
    expect(outputLongEdge(GEMINI_FEATURES, 4096)).toBe(2048);
    expect(outputLongEdge({ ...GEMINI_FEATURES, max_long_edge: 1024 }, 2048)).toBe(1024);
    const s = withDirections(base());
    const plain = compile(s, GEMINI_FEATURES, opts(8));
    expect(plain.output).toEqual({ aspect: '3:4', long_edge: 1024 });
    const big = compile(s, GEMINI_FEATURES, opts(8, { outputLongEdge: 2048 }));
    expect(big.output).toEqual({ aspect: '3:4', long_edge: 2048 });
    // The instruction does not change with the size.
    expect(big.instruction).toBe(plain.instruction);
    // Older compilers get the same output rule.
    expect(compile(s, GEMINI_FEATURES, opts(7, { outputLongEdge: 2048 })).output?.long_edge).toBe(
      2048,
    );
    expect(compile(s, GEMINI_FEATURES, opts(7)).output?.long_edge).toBe(1024);
  });
});

describe('AIA-5 design report', () => {
  const spec = (): GenerationSpec => {
    const s = base({ room_type: 'bedroom_master', concepts: 1 });
    const [d] = specFromControlsV3(s, null, { reading: BEDROOM, autoStyles: { key: 'p' } });
    return {
      ...s,
      directions: [
        {
          ...d!,
          lighting: ['Warm ceiling light for the whole room', 'A bedside reading lamp'],
          why: [
            { text: 'Soft sand walls keep the room calm.', cites: ['direction.palette[0]'] },
            ...(d!.why ?? [])
              .slice(0, 2)
              .map((w) => (typeof w === 'string' ? { text: w, cites: ['direction' as const] } : w)),
          ],
        },
      ],
    };
  };

  it('builds every part from the stored spec, style and reading', () => {
    const s = spec();
    const d = s.directions[0]!;
    const style = styleSpec(d.style_slug);
    const r = buildDesignReport({
      outputId: '00000000-0000-4000-8000-000000000001',
      conceptLabel: d.label,
      spec: s,
      index: 0,
      style,
      reading: BEDROOM,
      keepList: ['wall clock'],
      compilerVersion: 8,
    });
    expect(r.summary).toContain(`A ${style!.display_name} design for your master bedroom.`);
    expect(r.summary.length).toBeLessThanOrEqual(400);
    expect(r.palette.map((p) => p.hex)).toEqual(d.palette);
    expect(r.palette[0]).toMatchObject({
      use: 'Soft sand walls keep the room calm.',
      suggested: false,
    });
    expect(r.palette.every((p) => p.share === null)).toBe(true);
    expect(r.palette.slice(1).every((p) => p.suggested)).toBe(true);
    expect(r.materials.length).toBeGreaterThan(0);
    expect(r.lighting.ambient).toContain('Warm ceiling light for the whole room');
    expect(r.lighting.task).toContain('A bedside reading lamp');
    expect(r.kept.every((k) => k.status === 'existing')).toBe(true);
    const kept = r.kept.map((k) => k.text);
    expect(kept).toContain('The room stays a master bedroom.');
    expect(kept).toContain('Bed, in the same place');
    expect(kept).toContain('Arched window grille, as it is');
    expect(kept).toContain('Window AC unit, as it is');
    expect(kept).toContain('Wall clock, as you asked');
    expect(r.changes.every((c) => c.status === 'proposed')).toBe(true);
    expect(r.changes.map((c) => c.text).join(' ')).toContain('styled bedding');
    expect(r.notes.at(-1)).toContain('idea made with Tatva AI');
    // No price, measurement or em dash anywhere.
    const all = JSON.stringify(r);
    expect(MONEY_RE.test(all)).toBe(false);
    expect(all).not.toMatch(/—/);
  });

  it('without a reading or a direction it still answers, with nothing invented', () => {
    const r = buildDesignReport({
      outputId: '00000000-0000-4000-8000-000000000001',
      conceptLabel: null,
      spec: base(),
      index: 0,
      style: null,
      reading: null,
    });
    expect(r.summary).toBe('A design for your room.');
    expect(r.palette).toEqual([]);
    expect(r.lighting).toEqual({ ambient: [], task: [], accent: [] });
    expect(r.kept[1]!.text).toContain('Doors, windows with their grilles');
    // The soft-furnishing changes are compiler 8's strict rule only.
    expect(r.changes).toEqual([]);
  });

  it('lighting layers come from the words of each line', () => {
    const l = reportLighting(
      { index: 1, label: 'Calm', lighting: ['Cove glow along the ceiling', 'Desk lamp for study'] },
      styleSpec('japandi'),
    );
    expect(l.ambient[0]).toBe('Cove glow along the ceiling');
    expect(l.task).toContain('Desk lamp for study');
    expect([...l.ambient, ...l.task, ...l.accent].length).toBeGreaterThanOrEqual(3);
  });
});
