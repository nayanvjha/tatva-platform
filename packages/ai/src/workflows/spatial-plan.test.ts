import { describe, expect, it } from 'vitest';
import {
  CONCEPT_INSTRUCTION_MAX,
  SPATIAL_PLAN_PROMPT_VERSION,
  compileSpatialConceptInstruction,
} from './concepts';
import type { InstructionRule } from './context';
import { planWorkflow, stepsToRun } from './plan';
import { WORKFLOWS } from './registry';

/** The engine's layout words for the AI3-11 golden 12 x 14 ft bedroom (packages/design test). */
const LAYOUT = [
  'A bedroom, a little deeper than it is wide, seen from the doorway.',
  'The door is on the wall behind the viewer, in the middle.',
  'A window is on the far wall, in the middle.',
  'The bed has its headboard against the right wall, halfway along, with open floor at its foot.',
  'The wardrobe stands against the left wall, halfway along.',
  'The side table stands against the right wall, at the far end.',
];
const TEMPLATE = 'A realistic interior photograph of one room of an Indian home, as described.';
const rule: InstructionRule = {
  id: 'SPA-01',
  version: 1,
  domain: 'spatial',
  title: 'Keep the walking path',
  text: 'Keep a clear walking path from the door.',
};

describe('AI3-11 spatial_plan workflow', () => {
  it('runs requirements (optional, from the form), scene, explain and concept with no human stop', () => {
    const w = WORKFLOWS.spatial_plan;
    expect(w.steps.map((s) => [s.id, s.executor, s.optional])).toEqual([
      ['requirements', 'claude', true],
      ['scene', 'engine', false],
      ['explain', 'claude', true],
      ['concept', 'gemini', true],
    ]);
    const plan = planWorkflow({
      intent: 'spatial',
      state: { hasPhoto: false, hasVersion: false, hasRoomSizes: true },
      inputHash: 'h',
      omit: ['requirements'],
    })!;
    expect(plan.stopped_at).toBeNull();
    expect(stepsToRun(plan)).toEqual(['scene', 'explain', 'concept']);
  });

  it('compiles the concept words with the layout before the member words', () => {
    const out = compileSpatialConceptInstruction({
      template: TEMPLATE,
      brief: {
        room: 'bedroom',
        furniture: ['Queen bed', 'Wardrobe with sliding doors'],
        style: 'warm modern',
        notes: 'Call me on 9876543210 about it',
      },
      layout: LAYOUT,
      rules: [rule],
    });
    expect(SPATIAL_PLAN_PROMPT_VERSION).toBe('spatial_plan.p1');
    expect(out.layout).toBe(6);
    expect(out.rules).toBe(1);
    const lines = out.instruction.split('\n');
    expect(lines[0]).toBe(TEMPLATE);
    expect(lines[1]).toBe('Room: bedroom.');
    expect(lines[2]).toBe('Layout to follow (keep every piece where it is said to be):');
    expect(lines.slice(3, 9)).toEqual(LAYOUT.map((l) => `- ${l}`));
    expect(lines[9]).toBe('Furniture: Queen bed; Wardrobe with sliding doors.');
    expect(out.instruction).not.toContain('9876543210');
    expect(out.instruction).toContain('Tatva design rules to follow:\n- Keep a clear walking path');
    // Byte-stable.
    expect(
      compileSpatialConceptInstruction({
        template: TEMPLATE,
        brief: {
          room: 'bedroom',
          furniture: ['Queen bed', 'Wardrobe with sliding doors'],
          style: 'warm modern',
          notes: 'Call me on 9876543210 about it',
        },
        layout: LAYOUT,
        rules: [rule],
      }).instruction,
    ).toBe(out.instruction);
  });

  it('keeps the layout inside the limit when the brief is long', () => {
    const out = compileSpatialConceptInstruction({
      template: TEMPLATE,
      brief: { room: 'bedroom', furniture: ['bed'], notes: 'n'.repeat(500) },
      layout: Array.from({ length: 20 }, (_, i) => `Line ${i} ${'x'.repeat(250)}`),
      rules: [],
    });
    expect(out.layout).toBe(12);
    expect(out.instruction.length).toBeLessThanOrEqual(CONCEPT_INSTRUCTION_MAX);
    expect(out.instruction).toContain('- Line 11');
  });
});
