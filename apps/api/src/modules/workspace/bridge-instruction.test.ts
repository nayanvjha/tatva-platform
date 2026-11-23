import { REDESIGN_RULES, redesignInstruction, type GenerationSpec } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import {
  BRIDGE_MAX_CHARS,
  CONCEPTUAL_SENTENCE,
  bridgeInstruction,
  controlSentences,
} from './bridge-instruction';

const auto: GenerationSpec = {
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
};

describe('bridge instruction, compiler version 1 (D-ARD-11, R-09)', () => {
  it('Auto adds nothing: the output is redesignInstruction for the mode alone', () => {
    expect(controlSentences(auto)).toEqual([]);
    const out = bridgeInstruction(auto, null);
    expect(out.instruction).toBe(
      redesignInstruction({
        description: '',
        style_name: null,
        budget: 'moderate',
        keep: ['windows', 'doors', 'ceiling'],
        area: null,
      }),
    );
    expect(out.instruction.startsWith(REDESIGN_RULES)).toBe(true);
    expect(out.instruction).not.toContain('The person asks');
  });

  it('maps each preservation mode to the budget and keep list', () => {
    expect(bridgeInstruction(auto, null)).toMatchObject({
      budget: 'moderate',
      keep: ['windows', 'doors', 'ceiling'],
    });
    expect(bridgeInstruction({ ...auto, preservation: 'flexible' }, null)).toMatchObject({
      budget: 'makeover',
      keep: ['windows', 'doors'],
    });
    const conceptual = bridgeInstruction({ ...auto, preservation: 'conceptual' }, null);
    expect(conceptual).toMatchObject({ budget: 'makeover', keep: [] });
    expect(conceptual.description).toBe(CONCEPTUAL_SENTENCE);
    expect(conceptual.instruction).toContain(CONCEPTUAL_SENTENCE);
  });

  it('adds one fixed sentence per non-Auto control, inside the description, words last', () => {
    const spec: GenerationSpec = {
      ...auto,
      preservation: 'flexible',
      prompt_text: 'Lighter, with a teak sofa',
      lighting: { time_of_day: 'golden_hour', fixtures: 'warm' },
      colour_mood: 'earthy',
      furnishing: 'minimal',
      plants: 'lush',
      accessories: 'styled',
      materials: { floor: 'terrazzo', walls: 'textured_plaster' },
      camera: { mode: 'manual', direction: 'corner_left', height: 'eye', lens: 'wide' },
    };
    const sentences = controlSentences(spec);
    expect(sentences).toHaveLength(9);
    const out = bridgeInstruction(spec, 'Japandi');
    expect(out.description).toBe([...sentences, 'Lighter, with a teak sofa'].join(' '));
    // Byte-identical to the existing builder for the same inputs (never appended after it).
    expect(out.instruction).toBe(
      redesignInstruction({
        description: out.description,
        style_name: 'Japandi',
        budget: 'makeover',
        keep: ['windows', 'doors'],
        area: null,
      }),
    );
    for (const s of sentences) expect(out.instruction).toContain(s);
    expect(out.instruction).toContain('Style: Japandi.');
    expect(out.instruction.indexOf('Lighter')).toBeGreaterThan(out.instruction.indexOf('Floor:'));
  });

  it('covers every value of every control with a sentence', () => {
    const times = ['morning', 'daylight', 'golden_hour', 'evening', 'night'] as const;
    for (const t of times)
      expect(
        controlSentences({ ...auto, lighting: { time_of_day: t, fixtures: 'auto' } }),
      ).toHaveLength(1);
    for (const f of ['off', 'warm', 'mixed'] as const)
      expect(
        controlSentences({ ...auto, lighting: { time_of_day: 'auto', fixtures: f } }),
      ).toHaveLength(1);
    for (const m of [
      'warm_neutrals',
      'cool_neutrals',
      'earthy',
      'light_airy',
      'deep_moody',
      'bold_accents',
    ] as const)
      expect(controlSentences({ ...auto, colour_mood: m })).toHaveLength(1);
    for (const f of ['empty', 'minimal', 'moderate', 'full'] as const)
      expect(controlSentences({ ...auto, furnishing: f })).toHaveLength(1);
    for (const p of ['none', 'some', 'lush'] as const)
      expect(controlSentences({ ...auto, plants: p })).toHaveLength(1);
    for (const a of ['none', 'styled'] as const)
      expect(controlSentences({ ...auto, accessories: a })).toHaveLength(1);
    for (const f of [
      'keep',
      'vitrified_tile',
      'marble',
      'wood',
      'terrazzo',
      'stone',
      'polished_concrete',
    ] as const)
      expect(controlSentences({ ...auto, materials: { floor: f, walls: null } })).toHaveLength(1);
    for (const w of [
      'keep',
      'paint',
      'wallpaper',
      'wood_panelling',
      'textured_plaster',
      'stone_cladding',
    ] as const)
      expect(controlSentences({ ...auto, materials: { floor: null, walls: w } })).toHaveLength(1);
    const all = new Set<string>();
    for (const t of times)
      all.add(controlSentences({ ...auto, lighting: { time_of_day: t, fixtures: 'auto' } })[0]!);
    expect(all.size).toBe(times.length);
  });

  it('Strict keeps the camera: a manual camera adds nothing under Strict', () => {
    const camera = { mode: 'manual', direction: 'back', height: 'top', lens: 'close' } as const;
    expect(controlSentences({ ...auto, camera })).toEqual([]);
    expect(controlSentences({ ...auto, preservation: 'flexible', camera })).toEqual([
      'Show the room from the opposite side, from directly above, close up.',
    ]);
  });

  it('replaces double quotes in the words and never passes 3800 characters', () => {
    const quoted = bridgeInstruction({ ...auto, prompt_text: 'a "cosy" corner' }, null);
    expect(quoted.instruction).toContain(`The person asks: "a 'cosy' corner"`);
    const long = bridgeInstruction(
      {
        ...auto,
        preservation: 'conceptual',
        prompt_text: 'x'.repeat(1000),
        lighting: { time_of_day: 'night', fixtures: 'mixed' },
        colour_mood: 'deep_moody',
        materials: { floor: 'marble', walls: 'wallpaper' },
      },
      'Contemporary Indian'.repeat(5),
    );
    expect(long.instruction.length).toBeLessThanOrEqual(BRIDGE_MAX_CHARS);
    const huge = bridgeInstruction({ ...auto, prompt_text: 'y'.repeat(5000) }, null);
    expect(huge.instruction.length).toBe(BRIDGE_MAX_CHARS);
  });

  it('uses no em dash in any sentence', () => {
    const spec: GenerationSpec = {
      ...auto,
      preservation: 'conceptual',
      lighting: { time_of_day: 'evening', fixtures: 'off' },
      colour_mood: 'bold_accents',
      furnishing: 'full',
      plants: 'some',
      accessories: 'none',
      materials: { floor: 'stone', walls: 'paint' },
      camera: { mode: 'manual', direction: 'right', height: 'low', lens: 'normal' },
    };
    expect(bridgeInstruction(spec, null).instruction).not.toMatch(/—/);
  });
});
