import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { GenerationSpec } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { FAKE_FEATURES, FAKE_ROOM_V3 } from '../fake';
import { MEASUREMENT_RE, MONEY_RE } from '../hooks';
import {
  DEFAULT_EDIT_FRAGMENTS,
  DEFAULT_EDIT_FRAGMENTS_V3,
  DEFAULT_FRAGMENTS_V5,
  DEFAULT_FRAGMENTS_V6,
  EDIT_FRAGMENT_KEYS_V3,
  FRAGMENT_KEYS_V6,
  KEEP_LIST_MAX,
  cleanKeepList,
  compile,
  compileEdit,
  editFragmentsFrom,
  editVersionFrom,
  fragmentsV6FromSchema,
  keepListWords,
  specFromControlsV3,
} from './index';

/** RR-5: compiler v6 (the chat keep list in the preservation section) and edit e3. */

const base = (over: Partial<GenerationSpec> = {}): GenerationSpec => ({
  spec_version: 1,
  room_type: 'living',
  style_id: null,
  preservation: 'strict',
  prompt_text: 'More luxurious, but do not change the floor.',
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
const spec = (over: Partial<GenerationSpec> = {}) => {
  const s = base(over);
  return { ...s, directions: specFromControlsV3(s, null, { reading: FAKE_ROOM_V3 }) };
};
const opts = (version: 5 | 6, over: Record<string, unknown> = {}) => ({
  compilerVersion: version,
  fragments: version === 6 ? DEFAULT_FRAGMENTS_V6 : DEFAULT_FRAGMENTS_V5,
  concept: 1,
  roomFacts: FAKE_ROOM_V3,
  provider: 'gemini',
  input: { width: 1400, height: 1053 },
  ...over,
});
const preservationOf = (c: ReturnType<typeof compile>) =>
  c.sections.find((s) => s.id === 'preservation')!.text;

describe('keep list words', () => {
  it('cleans, de-duplicates and caps the list', () => {
    expect(cleanKeepList([' Wall Colour ', 'wall colour', 'floor', 'x', 42, '<b>rug</b>'])).toEqual(
      ['wall colour', 'floor', 'b rug /b'],
    );
    expect(cleanKeepList(Array.from({ length: 20 }, (_, i) => `item ${i}`))).toHaveLength(
      KEEP_LIST_MAX,
    );
    expect(cleanKeepList(['call me on 9876543210'])[0]).not.toContain('9876543210');
    expect(keepListWords(['floor'])).toBe('floor');
    expect(keepListWords(['floor', 'wall colour', 'sofa'])).toBe('floor, wall colour and sofa');
  });
});

describe('compiler v6', () => {
  it('with no keep list, preservation is exactly v5 and the run records compiler 6', () => {
    const s = spec();
    const v5 = compile(s, FAKE_FEATURES, opts(5));
    const v6 = compile(s, FAKE_FEATURES, opts(6));
    const v6Empty = compile(s, FAKE_FEATURES, opts(6, { keepList: [] }));
    expect(preservationOf(v6)).toBe(preservationOf(v5));
    expect(v6Empty.instruction).toBe(v5.instruction);
    expect(v6.compiler_version).toBe(6);
    expect(v5.compiler_version).toBe(5);
  });
  it('states the keep list as must-not-change in the preservation section', () => {
    const s = spec();
    const c = compile(s, FAKE_FEATURES, opts(6, { keepList: ['wall colour', 'floor'] }));
    const p = preservationOf(c);
    expect(p).toContain(preservationOf(compile(s, FAKE_FEATURES, opts(5))));
    expect(p).toContain(
      'The homeowner asked to keep these exactly as they are in the room photo, with the same colour, material, pattern, shape and place: wall colour and floor. Do not change them',
    );
    expect(c.instruction).toMatchSnapshot();
  });
  it('v5 ignores a keep list (old runs re-compile byte-identically)', () => {
    const s = spec();
    expect(compile(s, FAKE_FEATURES, opts(5, { keepList: ['floor'] })).instruction).toBe(
      compile(s, FAKE_FEATURES, opts(5)).instruction,
    );
  });
  it('the c6 map: no measurement, money or em dash; seed 079 stores it, inactive', () => {
    for (const k of FRAGMENT_KEYS_V6) {
      expect(MEASUREMENT_RE.test(DEFAULT_FRAGMENTS_V6[k]), k).toBe(false);
      expect(MONEY_RE.test(DEFAULT_FRAGMENTS_V6[k]), k).toBe(false);
      expect(DEFAULT_FRAGMENTS_V6[k]).not.toMatch(/—/);
    }
    const sql = readFileSync(
      join(__dirname, '..', '..', '..', 'db', 'seeds', '079_rr5_chat_keep_list.sql'),
      'utf8',
    );
    const c6 = /'c6',[\s\S]*?'(\{"kind":"compiler_fragments"[\s\S]*?\})', false\)/.exec(sql);
    expect(fragmentsV6FromSchema(JSON.parse(c6![1]!.replace(/''/g, "'")))).toEqual(
      DEFAULT_FRAGMENTS_V6,
    );
    const e3 = /'e3',[\s\S]*?'(\{"kind":"edit_fragments"[\s\S]*?\})', false\)/.exec(sql);
    const parsed = JSON.parse(e3![1]!.replace(/''/g, "'")) as {
      compiler_version: string;
      fragments: Record<string, string>;
    };
    expect(parsed.compiler_version).toBe('e3');
    expect(Object.keys(parsed.fragments).sort()).toEqual([...EDIT_FRAGMENT_KEYS_V3].sort());
    // AIA-2: the defaults gained the e4 key, so the seed is compared with the e3 keys only.
    expect(parsed.fragments).toEqual(DEFAULT_EDIT_FRAGMENTS_V3);
    expect(editVersionFrom(parsed)).toBe('e3');
    expect(sql).not.toMatch(/—/);
    expect(sql).not.toMatch(/, true\)/);
  });
});

describe('edit e3', () => {
  const input = {
    kind: 'colour' as const,
    scope: 'local' as const,
    instruction: 'make the sofa beige',
    maskMode: 'none' as const,
    bounds: { x0: 0.3, y0: 0.6, x1: 0.6, y1: 0.9 },
  };
  it('e2 is unchanged by a keep list; e3 adds the keep rule and records e3', () => {
    const e2 = compileEdit({ ...input, version: 'e2' });
    expect(compileEdit({ ...input, version: 'e2', keepList: ['floor'] }).instruction).toBe(
      e2.instruction,
    );
    const e3 = compileEdit({ ...input, version: 'e3', keepList: ['wall colour', 'floor'] });
    expect(e3.compiler_version).toBe('e3');
    expect(e3.instruction).toContain(DEFAULT_EDIT_FRAGMENTS['edit.keep.sacred']);
    expect(e3.instruction).toContain(
      'The homeowner asked to keep these exactly as they are, with the same colour, material, pattern, shape and place: wall colour and floor.',
    );
    // With an empty list, e3 says what e2 says (only the recorded version differs).
    const e3Empty = compileEdit({ ...input, version: 'e3' });
    expect(e3Empty.instruction).toBe(e2.instruction);
    expect(e3Empty.compiler_version).toBe('e3');
  });
  it('reads e3 from a stored row and fills the keep rule from the defaults on an e2 row', () => {
    expect(editVersionFrom({ compiler_version: 'e3' })).toBe('e3');
    expect(editVersionFrom({ compiler_version: 'e9' })).toBe('e1');
    expect(editFragmentsFrom({ fragments: {} })['edit.keep.list']).toBe(
      DEFAULT_EDIT_FRAGMENTS['edit.keep.list'],
    );
  });
});
