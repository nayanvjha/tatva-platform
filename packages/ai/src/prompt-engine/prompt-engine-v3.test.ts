import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  DESIGN_SPEC_OUTPUT_JSON_SCHEMA_P2,
  DesignSpecOutput,
  STYLE_SPECS,
  conceptsDistinct,
  type GenerationSpec,
  type PreservationMode,
  type WorkspaceRoomType,
} from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { FAKE_FEATURES, FAKE_ROOM_V3, fakeDesignSpec } from '../fake';
import { MEASUREMENT_RE, MONEY_RE } from '../hooks';
import {
  DEFAULT_FRAGMENTS_V3,
  FRAGMENT_KEYS_V3,
  compile,
  fragmentsV3FromSchema,
  groundExplanation,
  lineGrounded,
  resolveAutoStyles,
  specFromControlsV3,
  specRoomLogic,
  templateLine,
} from './index';

/** ARD 07: compiler v3, Auto style resolution and grounded explanations (prompt 07 section I). */

const base = (over: Partial<GenerationSpec> = {}): GenerationSpec => ({
  spec_version: 1,
  room_type: 'living',
  style_id: null,
  preservation: 'strict',
  prompt_text: 'Calm and warm, keep the sofa.',
  lighting: { time_of_day: 'evening', fixtures: 'warm' },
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

const opts = (over: Record<string, unknown> = {}) => ({
  compilerVersion: 3 as const,
  fragments: DEFAULT_FRAGMENTS_V3,
  concept: 1,
  roomFacts: FAKE_ROOM_V3,
  provider: 'fake',
  input: { width: 800, height: 600 },
  ...over,
});

const words = (slug: string) => slug.replace(/[_-]+/g, ' ');
const ID = '00000000-0000-4000-8000-000000000001';

describe('compiler v3', () => {
  const rooms: WorkspaceRoomType[] = ['living', 'pooja', 'kitchen_modular'];
  const modes: PreservationMode[] = ['strict', 'flexible', 'conceptual'];

  it('every style compiles for 3 room types and 3 modes, with its first two materials and no avoid item outside the negative', () => {
    for (const s of STYLE_SPECS) {
      for (const room_type of rooms) {
        for (const preservation of modes) {
          const spec = base({ room_type, preservation, style_id: ID, style_slug: s.slug });
          const dirs = specFromControlsV3(spec, s.display_name, { reading: FAKE_ROOM_V3 });
          const c = compile({ ...spec, directions: dirs }, FAKE_FEATURES, opts());
          expect(c.compiler_version).toBe(3);
          expect(c.sections[0]!.id).toBe('system_rules');
          expect(c.instruction).toContain(c.sections[0]!.text);
          expect(c.instruction.length).toBeLessThanOrEqual(3800);
          expect(c.instruction).toContain(words(s.materials[0]!));
          expect(c.instruction).toContain(words(s.materials[1]!));
          const outside = c.sections
            .filter((x) => x.id !== 'negative')
            .map((x) => x.text)
            .join(' ')
            .toLowerCase();
          for (const a of s.avoid) expect(outside).not.toContain(a.toLowerCase());
          const negative = c.sections.find((x) => x.id === 'negative')!.text;
          for (const a of s.avoid) expect(negative).toContain(a);
          expect(MEASUREMENT_RE.test(c.instruction)).toBe(false);
          expect(MONEY_RE.test(c.instruction)).toBe(false);
        }
      }
    }
  });

  it('section order and room logic (pooja, compact)', () => {
    const spec = base({ room_type: 'pooja', style_id: ID, style_slug: 'traditional-indian' });
    const c = compile(
      { ...spec, directions: specFromControlsV3(spec, null) },
      FAKE_FEATURES,
      opts({ roomFacts: { ...FAKE_ROOM_V3, space_impression: 'compact' } }),
    );
    expect(c.sections.map((x) => x.id)).toEqual([
      'system_rules',
      'room_facts',
      'room_logic',
      'style',
      'preferences',
      'user_instruction',
      'preservation',
      'reference_guidance',
      'negative',
      'provider_format',
    ]);
    const logic = c.sections.find((x) => x.id === 'room_logic')!.text;
    expect(logic).toContain(DEFAULT_FRAGMENTS_V3['room.pooja']);
    expect(logic).toContain(DEFAULT_FRAGMENTS_V3['logic.compact']);
  });

  it('preferences: liked materials soft, avoided materials and disliked styles in the negative', () => {
    const spec = base({
      style_id: ID,
      style_slug: 'japandi',
      preferences: {
        liked_styles: ['japandi'],
        disliked_styles: ['industrial'],
        liked_materials: ['cane'],
        avoid_materials: ['acrylic'],
        colour_mood: 'earthy',
      },
    });
    const c = compile(
      { ...spec, directions: specFromControlsV3(spec, null) },
      FAKE_FEATURES,
      opts(),
    );
    const prefs = c.sections.find((x) => x.id === 'preferences')!.text;
    expect(prefs).toContain('cane');
    expect(prefs).toContain('earthy');
    const negative = c.sections.find((x) => x.id === 'negative')!.text;
    expect(negative).toContain('acrylic');
    expect(negative).toContain('Industrial');
  });

  it('is stable (snapshots for four styles)', () => {
    for (const slug of ['contemporary-indian', 'japandi', 'mediterranean', 'art-deco']) {
      const spec = base({ style_id: ID, style_slug: slug });
      const c = compile(
        { ...spec, directions: specFromControlsV3(spec, null) },
        FAKE_FEATURES,
        opts(),
      );
      expect(c.instruction).toMatchSnapshot(slug);
    }
  });

  it('Vastu never enters the instruction', () => {
    const spec = base({ room_type: 'kitchen_modular' });
    const c = compile(
      { ...spec, directions: specFromControlsV3(spec, null) },
      FAKE_FEATURES,
      opts(),
    );
    expect(c.instruction.toLowerCase()).not.toContain('vastu');
    expect(c.instruction.toLowerCase()).not.toContain('south-east');
  });

  it('fragments: no measurement or money; seed 064 stores the same c3 map and p2 schema', () => {
    for (const k of FRAGMENT_KEYS_V3) {
      expect(MEASUREMENT_RE.test(DEFAULT_FRAGMENTS_V3[k])).toBe(false);
      expect(MONEY_RE.test(DEFAULT_FRAGMENTS_V3[k])).toBe(false);
    }
    const sql = readFileSync(
      join(__dirname, '..', '..', '..', 'db', 'seeds', '064_ard_design_intelligence.sql'),
      'utf8',
    );
    const m = /'c3',[\s\S]*?'(\{"kind":"compiler_fragments"[\s\S]*?\})'/.exec(sql);
    expect(fragmentsV3FromSchema(JSON.parse(m![1]!.replace(/''/g, "'")))).toEqual(
      DEFAULT_FRAGMENTS_V3,
    );
    const p2 = /'p2',[\s\S]*?\n {3}'(\{"\$schema"[\s\S]*?\})', false\)/.exec(sql);
    expect(JSON.parse(p2![1]!.replace(/''/g, "'"))).toEqual(DESIGN_SPEC_OUTPUT_JSON_SCHEMA_P2);
  });
});

describe('resolveAutoStyles', () => {
  it('a pooja room picks a style listing pooja first', () => {
    const [first] = resolveAutoStyles(null, null, 'pooja', 3);
    expect(STYLE_SPECS.find((s) => s.slug === first)!.best_room_types).toContain('pooja');
  });

  it('Auto room uses the reading guess; disliked never returned; liked ranks first', () => {
    const picks = resolveAutoStyles({ room_type_guess: 'balcony' }, null, 'auto', 3);
    expect(
      picks.every((p) =>
        STYLE_SPECS.find((s) => s.slug === p)!.best_room_types.includes('balcony'),
      ),
    ).toBe(true);
    const prefs = {
      liked_styles: ['art-deco'],
      disliked_styles: ['contemporary-indian', 'modern-indian'],
      liked_materials: [],
      avoid_materials: [],
      colour_mood: null,
    };
    const all = resolveAutoStyles(null, prefs, 'living', 15);
    expect(all).not.toContain('contemporary-indian');
    expect(all).not.toContain('modern-indian');
    expect(all[0]).toBe('art-deco');
    expect(
      resolveAutoStyles(null, { ...prefs, disliked_styles: ['art-deco'] }, 'living', 15),
    ).not.toContain('art-deco');
  });

  it('the current-style guess breaks ties', () => {
    const plain = resolveAutoStyles(null, null, 'living', 15);
    const last = plain.at(-1)!;
    const tied = plain.filter((s) =>
      STYLE_SPECS.find((x) => x.slug === s)!.best_room_types.includes('living'),
    );
    const nudged = resolveAutoStyles(null, null, 'living', 15, [tied.at(-1)!]);
    expect(nudged[0]).toBe(tied.at(-1));
    expect(plain).toContain(last);
  });

  it('Auto directions from different styles are distinct concepts', () => {
    for (const room_type of [
      'living',
      'pooja',
      'balcony',
      'study_home_office',
    ] as WorkspaceRoomType[]) {
      const dirs = specFromControlsV3(base({ room_type, concepts: 4 }), null);
      expect(conceptsDistinct(dirs)).toBe(true);
    }
    for (const s of STYLE_SPECS) {
      const dirs = specFromControlsV3(
        base({ style_id: ID, style_slug: s.slug, concepts: 4 }),
        null,
      );
      expect(conceptsDistinct(dirs), s.slug).toBe(true);
    }
  });
});

describe('groundExplanation', () => {
  const spec = base({ style_id: ID, style_slug: 'modern-indian' });
  const d = specFromControlsV3(spec, null)[0]!;
  const keys = specRoomLogic(spec, null);

  it('removes a line citing a missing palette entry and one naming a material its cites lack', () => {
    const r = groundExplanation(d, null, null, keys, [
      { text: 'A bright accent.', cites: ['direction.palette[9]'] },
      { text: 'Marble floors add calm.', cites: ['direction.materials'] },
      { text: 'Cane and sheesham carry the look.', cites: ['direction.materials'] },
    ]);
    expect(r.removed).toBe(2);
    expect(r.lines).toEqual([
      { text: 'Cane and sheesham carry the look.', cites: ['direction.materials'] },
    ]);
  });

  it('falls back to a grounded template line when every line is removed', () => {
    const r = groundExplanation(
      d,
      null,
      null,
      keys,
      [{ text: 'x', cites: ['style.nothing'] }],
      'living',
    );
    expect(r.removed).toBe(1);
    expect(r.lines).toHaveLength(1);
    expect(r.lines[0]!.text).toMatch(/Modern Indian palette into your living room/);
    expect(
      lineGrounded(r.lines[0]!, {
        direction: d,
        style: null,
        preferences: null,
        roomLogicKeys: keys,
      }),
    ).toBe(true);
    expect(templateLine(undefined, null, 'auto').cites).toEqual(['direction']);
  });

  it('colour words must belong to a cited colour', () => {
    const lines = [
      { text: 'An ivory base.', cites: ['direction.palette[0]'] },
      { text: 'An ivory base.', cites: ['direction.materials'] },
    ];
    const r = groundExplanation(d, null, null, keys, lines);
    expect(r.lines.map((l) => l.cites[0])).toEqual(['direction.palette[0]']);
  });

  it('100 percent of stored why lines resolve their cites over 20 generated specs', () => {
    const rooms: WorkspaceRoomType[] = ['auto', 'living', 'pooja', 'balcony', 'utility'];
    let checked = 0;
    for (let k = 0; k < 20; k++) {
      const room_type = rooms[k % rooms.length]!;
      const slug = k % 2 === 0 ? STYLE_SPECS[k % 15]!.slug : null;
      const s = base({
        room_type,
        style_id: slug ? ID : null,
        style_slug: slug,
        concepts: 2 + (k % 3),
      });
      // Half from code, half from the fake brief (p2) after grounding, as the worker stores them.
      const dirs =
        k % 4 < 2
          ? specFromControlsV3(s, null, { reading: FAKE_ROOM_V3 })
          : DesignSpecOutput.parse(fakeDesignSpec(`Concepts: ${s.concepts}`, 'p2')).concepts.map(
              (c) => ({
                ...c,
                why: groundExplanation(
                  c,
                  null,
                  null,
                  specRoomLogic(s, FAKE_ROOM_V3),
                  c.why,
                  room_type,
                ).lines,
              }),
            );
      for (const dir of dirs) {
        for (const line of dir.why) {
          checked += 1;
          expect(
            lineGrounded(line, {
              direction: dir,
              style: STYLE_SPECS.find((x) => x.slug === dir.style_slug) ?? null,
              preferences: s.preferences,
              roomLogicKeys: specRoomLogic(s, FAKE_ROOM_V3),
            }),
            `${dir.label}: ${line.text}`,
          ).toBe(true);
        }
      }
    }
    expect(checked).toBeGreaterThan(40);
  });
});
