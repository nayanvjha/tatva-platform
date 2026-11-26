import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { GenerationSpec, RoomReadingV3 } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { FakeAdapter, FAKE_FEATURES, FAKE_ROOM_V3 } from '../fake';
import { MEASUREMENT_RE, MONEY_RE } from '../hooks';
import { AiRegistry, effectiveRoute } from '../registry';
import {
  DEFAULT_EDIT_FRAGMENTS,
  DEFAULT_EDIT_FRAGMENTS_V2,
  DEFAULT_FRAGMENTS_V4,
  DEFAULT_FRAGMENTS_V5,
  EDIT_FRAGMENT_KEYS_V2,
  FRAGMENT_KEYS_V5,
  PRESERVATION_V5_TEXT,
  candidateStyles,
  compile,
  compileEdit,
  editVersionFrom,
  fragmentsV5FromSchema,
  isSacredLabel,
  mentionsSacred,
  namedStyles,
  sacredFromReading,
  specFromControlsV3,
} from './index';

/** LIVE-02 (F-2): compiler v5 (camera and sacred object rules), edit e2, named styles, routing. */

const base = (over: Partial<GenerationSpec> = {}): GenerationSpec => ({
  spec_version: 1,
  room_type: 'living',
  style_id: null,
  preservation: 'strict',
  prompt_text: 'Bright Scandinavian living room for daytime family use.',
  lighting: { time_of_day: 'auto', fixtures: 'auto' },
  colour_mood: 'auto',
  furnishing: 'auto',
  plants: 'auto',
  accessories: 'auto',
  materials: { floor: null, walls: null },
  camera: { mode: 'auto' },
  references: [],
  concepts: 2,
  directions: [],
  seed: null,
  nonce: 'n'.repeat(32),
  ...over,
});

const withDirs = (spec: GenerationSpec, reading: RoomReadingV3 | null = FAKE_ROOM_V3) => ({
  ...spec,
  directions: specFromControlsV3(spec, null, { reading }),
});

const opts = (over: Record<string, unknown> = {}) => ({
  compilerVersion: 5 as const,
  fragments: DEFAULT_FRAGMENTS_V5,
  concept: 1,
  roomFacts: FAKE_ROOM_V3,
  provider: 'gemini',
  input: { width: 1400, height: 1053 },
  ...over,
});

const NICHE_ROOM: RoomReadingV3 = {
  ...FAKE_ROOM_V3,
  features: [
    ...FAKE_ROOM_V3.features.slice(0, 6),
    {
      slug: 'niche',
      wall: 'back',
      box: null,
      confidence: { level: 'high', score: 0.9 },
    },
  ],
  furniture: [
    ...FAKE_ROOM_V3.furniture.slice(0, 14),
    {
      category: 'mandir-unit',
      material: null,
      condition: 'good',
      box: null,
      confidence: { level: 'medium', score: 0.6 },
    },
  ],
};

const preservationOf = (c: ReturnType<typeof compile>) =>
  c.sections.find((s) => s.id === 'preservation')!.text;

describe('sacred objects', () => {
  it('finds sacred labels and words on whole words only', () => {
    for (const w of ['idol', 'mandir-unit', 'pooja_unit', 'Ganesha murti', 'diya', 'rangoli'])
      expect(isSacredLabel(w), w).toBe(true);
    for (const w of ['sofa', 'godown', 'cross-ventilation', 'shelf', 'goddamned', null])
      expect(isSacredLabel(w), String(w)).toBe(false);
    expect(mentionsSacred('Move the idol to the left niche')).toBe(true);
    expect(mentionsSacred('Bright Scandinavian living room')).toBe(false);
  });
  it('names the pooja unit, niche and sacred furniture a reading saw', () => {
    expect(sacredFromReading(null)).toEqual([]);
    expect(sacredFromReading(NICHE_ROOM)).toEqual([
      'the wall niche and anything standing in it',
      'the mandir unit',
    ]);
  });
});

describe('compiler v5', () => {
  it('strict: v4 plus the camera rule and the sacred rule, other sections unchanged', () => {
    const spec = withDirs(base());
    const v4 = compile(spec, FAKE_FEATURES, {
      ...opts(),
      compilerVersion: 4,
      fragments: DEFAULT_FRAGMENTS_V4,
    });
    const v5 = compile(spec, FAKE_FEATURES, opts());
    expect(v5.compiler_version).toBe(5);
    const p = preservationOf(v5);
    expect(p).toContain(DEFAULT_FRAGMENTS_V5['preservation.strict']);
    expect(p).toContain(PRESERVATION_V5_TEXT['preservation.camera']);
    expect(p).toContain(PRESERVATION_V5_TEXT['preservation.sacred']);
    for (const s of v5.sections.filter((x) => x.id !== 'preservation'))
      expect(s.text).toBe(v4.sections.find((x) => x.id === s.id)!.text);
    expect(v5.instruction.length).toBeLessThanOrEqual(3800);
    expect(v5.output).toEqual(v4.output);
    expect(v5.instruction).toMatchSnapshot();
  });
  it('strict keeps sacred objects even when the words mention them', () => {
    const p = preservationOf(
      compile(
        withDirs(base({ prompt_text: 'Remove the idol and the diya.' })),
        FAKE_FEATURES,
        opts(),
      ),
    );
    expect(p).toContain(PRESERVATION_V5_TEXT['preservation.sacred']);
    expect(p).not.toContain(PRESERVATION_V5_TEXT['preservation.sacred.asked']);
  });
  it('flexible keeps them unless the member asks; conceptual has no camera rule', () => {
    const flex = preservationOf(
      compile(withDirs(base({ preservation: 'flexible' })), FAKE_FEATURES, opts()),
    );
    expect(flex).toContain(PRESERVATION_V5_TEXT['preservation.camera']);
    expect(flex).toContain(PRESERVATION_V5_TEXT['preservation.sacred']);
    const asked = preservationOf(
      compile(
        withDirs(
          base({ preservation: 'flexible', prompt_text: 'Give the pooja corner a brass diya.' }),
        ),
        FAKE_FEATURES,
        opts(),
      ),
    );
    expect(asked).toContain(PRESERVATION_V5_TEXT['preservation.sacred.asked']);
    expect(asked).not.toContain(PRESERVATION_V5_TEXT['preservation.sacred']);
    const concept = preservationOf(
      compile(withDirs(base({ preservation: 'conceptual' })), FAKE_FEATURES, opts()),
    );
    expect(concept).not.toContain(PRESERVATION_V5_TEXT['preservation.camera']);
    expect(concept).toContain(PRESERVATION_V5_TEXT['preservation.sacred']);
  });
  it('names the sacred objects the reading saw', () => {
    const c = compile(withDirs(base(), NICHE_ROOM), FAKE_FEATURES, opts({ roomFacts: NICHE_ROOM }));
    expect(preservationOf(c)).toContain(
      'In this room photo that includes the wall niche and anything standing in it and the mandir unit.',
    );
  });
  it('the c5 map: no measurement or money; seed 069 stores the same map, inactive', () => {
    for (const k of FRAGMENT_KEYS_V5) {
      expect(MEASUREMENT_RE.test(DEFAULT_FRAGMENTS_V5[k]), k).toBe(false);
      expect(MONEY_RE.test(DEFAULT_FRAGMENTS_V5[k]), k).toBe(false);
      expect(DEFAULT_FRAGMENTS_V5[k]).not.toMatch(/—/);
    }
    const sql = readFileSync(
      join(__dirname, '..', '..', '..', 'db', 'seeds', '069_ard_sacred_and_camera.sql'),
      'utf8',
    );
    const c5 = /'c5',[\s\S]*?'(\{"kind":"compiler_fragments"[\s\S]*?\})', false\)/.exec(sql);
    expect(fragmentsV5FromSchema(JSON.parse(c5![1]!.replace(/''/g, "'")))).toEqual(
      DEFAULT_FRAGMENTS_V5,
    );
    const e2 = /'e2',[\s\S]*?'(\{"kind":"edit_fragments"[\s\S]*?\})', false\)/.exec(sql);
    const parsed = JSON.parse(e2![1]!.replace(/''/g, "'")) as {
      compiler_version: string;
      fragments: Record<string, string>;
    };
    expect(parsed.compiler_version).toBe('e2');
    expect(Object.keys(parsed.fragments).sort()).toEqual([...EDIT_FRAGMENT_KEYS_V2].sort());
    // RR-5: e3 added `edit.keep.list` to the defaults; the e2 row holds the e2 keys only.
    expect(parsed.fragments).toEqual(DEFAULT_EDIT_FRAGMENTS_V2);
    expect(editVersionFrom(parsed)).toBe('e2');
  });
});

describe('edit e2', () => {
  const input = {
    kind: 'replace' as const,
    scope: 'local' as const,
    instruction: 'a light oak coffee table',
    maskMode: 'none' as const,
    bounds: { x0: 0.3, y0: 0.6, x1: 0.6, y1: 0.9 },
  };
  it('e1 is unchanged; e2 adds the camera and sacred rules and records e2', () => {
    const e1 = compileEdit(input);
    expect(e1.compiler_version).toBe('e1');
    expect(e1.instruction).not.toContain(DEFAULT_EDIT_FRAGMENTS['edit.keep.sacred']);
    const e2 = compileEdit({ ...input, version: 'e2' });
    expect(e2.compiler_version).toBe('e2');
    expect(e2.instruction).toContain(DEFAULT_EDIT_FRAGMENTS['edit.keep.sacred']);
    expect(e2.instruction).toContain(DEFAULT_EDIT_FRAGMENTS['edit.keep.camera']);
    expect(e2.instruction).toContain('the part in the lower centre of the picture');
    expect(e2.instruction).toMatchSnapshot();
  });
  it('reads the version from a stored row', () => {
    expect(editVersionFrom(null)).toBe('e1');
    expect(editVersionFrom({ compiler_version: 'e1' })).toBe('e1');
    expect(editVersionFrom({ compiler_version: 'e2' })).toBe('e2');
  });
});

describe('concept names follow the named style', () => {
  it('finds library styles the words name, in order, never a bare "minimal"', () => {
    expect(namedStyles('Bright Scandinavian living room').map((s) => s.slug)).toEqual([
      'scandinavian',
    ]);
    expect(namedStyles('scandi with a japandi touch').map((s) => s.slug)).toEqual([
      'scandinavian',
      'japandi',
    ]);
    expect(namedStyles('minimal clutter, warm light')).toEqual([]);
    expect(namedStyles('a minimalist room').map((s) => s.slug)).toEqual(['minimal']);
  });
  it('Auto with a named style gives that style only; a chosen style still wins', () => {
    expect(candidateStyles(base(), 2).map((s) => s.slug)).toEqual(['scandinavian']);
    expect(candidateStyles(base({ style_slug: 'japandi' }), 2).map((s) => s.slug)).toEqual([
      'japandi',
    ]);
    const dirs = specFromControlsV3(base(), null, { reading: FAKE_ROOM_V3 });
    expect(dirs.map((d) => d.label)).toEqual(['Scandinavian', 'Scandinavian Light']);
  });
});

describe('routing with a missing primary (LIVE-02 F-5)', () => {
  const route = {
    primary: 'openai-image',
    fallback: 'fake',
    model_id: 'gpt-image-2',
    fallback_model_id: 'fake-model',
    region: 'global',
  };
  it('the set-up fallback serves as the primary with its own model', () => {
    expect(effectiveRoute(route, (n) => n === 'fake')).toEqual({
      primary: 'fake',
      model_id: 'fake-model',
      region: 'global',
    });
    expect(effectiveRoute(route, () => true)).toBe(route);
    expect(effectiveRoute(route, () => false)).toBeNull();
    expect(effectiveRoute(undefined, () => true)).toBeNull();
  });
  it('the registry resolves the fallback when the primary adapter is missing', () => {
    const reg = new AiRegistry([new FakeAdapter()]);
    const r = reg.resolve('room_edit', { room_edit: route }, { fake: { enabled: true } });
    expect(r.primary.name).toBe('fake');
    expect(r.modelId).toBe('fake-model');
    expect(r.fallback).toBeUndefined();
    expect(() =>
      reg.resolve('room_edit', { room_edit: route }, { fake: { enabled: false } }),
    ).toThrow(/no_adapter/);
  });
});
