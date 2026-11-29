import { describe, expect, it } from 'vitest';
import { AiRunErrorCode, AiStage, AiWorkspaceSettings } from './ai';
import {
  type ConceptDesign,
  ConceptDirection,
  DESIGN_SPEC_OUTPUT_JSON_SCHEMA,
  DESIGN_SPEC_OUTPUT_JSON_SCHEMA_P2,
  ExplanationLine,
  WorkspacePreferences,
  WorkspaceSettings,
  toExplanationLines,
  DesignSpecOutput,
  PROMPT_ASSIST_OUTPUT_JSON_SCHEMA,
  PromptAssistRequest,
  conceptsDistinct,
  workspaceRunStage,
} from './workspace';

/** ARD 06: the design spec output, its distinctness rule, and the new stages and error code. */

const warm: ConceptDesign = {
  index: 1,
  label: 'Warm Teak',
  style_slug: null,
  palette: ['#efe8dc', '#c8a27a', '#7d5d2e'],
  materials: ['teak', 'cane', 'linen'],
  furniture_language: ['low wooden seating'],
  lighting: ['warm lamps'],
  why: [{ text: 'Warm teak suits the light from the left.', cites: ['direction.materials'] }],
};
const cool: ConceptDesign = {
  index: 2,
  label: 'Calm Stone',
  style_slug: null,
  palette: ['#e6e9ea', '#9aa5a8', '#3c4a4f'],
  materials: ['stone', 'oak', 'wool'],
  furniture_language: ['slim metal frames'],
  lighting: ['cool daylight'],
  why: [{ text: 'Pale stone keeps the room bright.', cites: ['direction.materials'] }],
};

const output = (concepts: ConceptDesign[]) => ({
  concepts,
  explanation_summary: 'Two different ways to refresh the room.',
  flags: { injection_suspected: false },
});

describe('DesignSpecOutput (ARD 06)', () => {
  it('accepts two distinct concepts', () => {
    expect(DesignSpecOutput.safeParse(output([warm, cool])).success).toBe(true);
  });

  it('rejects two near-identical concepts (only the label differs)', () => {
    const twin = { ...warm, index: 2, label: 'Warm Teak Two' };
    const r = DesignSpecOutput.safeParse(output([warm, twin]));
    expect(r.success).toBe(false);
    expect(JSON.stringify(r.error?.issues)).toContain('concepts_not_distinct');
  });

  it('rejects duplicate labels and identical palettes', () => {
    expect(conceptsDistinct([warm, { ...cool, label: 'warm teak' }])).toBe(false);
    expect(conceptsDistinct([warm, { ...cool, palette: warm.palette }])).toBe(false);
  });

  it('a pair that differs only in palette is not distinct (needs two of three)', () => {
    const onlyPalette = { ...warm, index: 2, label: 'Other', palette: cool.palette };
    expect(conceptsDistinct([warm, onlyPalette])).toBe(false);
  });

  it('needs 2 to 4 concepts', () => {
    expect(DesignSpecOutput.safeParse(output([warm])).success).toBe(false);
  });

  it('the JSON schema has no $ref and lists the concept fields', () => {
    const text = JSON.stringify(DESIGN_SPEC_OUTPUT_JSON_SCHEMA);
    expect(text).not.toContain('$ref');
    for (const f of ['palette', 'materials', 'furniture_language', 'lighting', 'why'])
      expect(text).toContain(f);
    expect(JSON.stringify(PROMPT_ASSIST_OUTPUT_JSON_SCHEMA)).toContain('"prompt"');
  });
});

describe('engine additions (ARD 06)', () => {
  it('CHECK_FAILED is a run error code and the new stages are stages', () => {
    expect(AiRunErrorCode.safeParse('CHECK_FAILED').success).toBe(true);
    for (const s of ['preparing_brief', 'checking', 'saving'])
      expect(AiStage.safeParse(s).success).toBe(true);
  });

  it('maps the running stages to the workspace stage', () => {
    expect(workspaceRunStage('running', 'preparing_brief', 0)).toBe('preparing_brief');
    expect(workspaceRunStage('running', 'concept', 0)).toBe('generating');
    expect(workspaceRunStage('running', 'checking', 0)).toBe('checking');
    expect(workspaceRunStage('running', 'saving', 0)).toBe('saving');
    expect(workspaceRunStage('failed', undefined, 0)).toBe('failed');
    expect(workspaceRunStage('failed', undefined, 2)).toBe('partial');
  });

  it('output_checks is an optional field of ai.workspace', () => {
    const base = { max_concepts: 4, max_references: 3, prompt_max_chars: 1000, edit_feather_px: 8 };
    expect(AiWorkspaceSettings.safeParse(base).success).toBe(true);
    expect(
      AiWorkspaceSettings.safeParse({
        ...base,
        output_checks: {
          min_short_edge: 512,
          aspect_tolerance: 0.03,
          blank_stddev_min: 4,
          min_change_hamming: 6,
        },
      }).success,
    ).toBe(true);
  });

  it('prompt-assist takes non-empty words up to the limit', () => {
    expect(PromptAssistRequest.safeParse({ prompt: '' }).success).toBe(false);
    expect(PromptAssistRequest.safeParse({ prompt: 'warm and calm' }).success).toBe(true);
    expect(PromptAssistRequest.safeParse({ prompt: 'x'.repeat(1001) }).success).toBe(false);
  });
});

describe('ARD 07 additions', () => {
  it('a 06 plain why string is still a valid stored direction and reads as a cited line', () => {
    const d = ConceptDirection.parse({ index: 1, label: 'Warm Teak', why: ['Old line.'] });
    expect(toExplanationLines(d.why)).toEqual([{ text: 'Old line.', cites: ['direction'] }]);
    expect(ExplanationLine.safeParse({ text: 'x', cites: [] }).success).toBe(false);
    expect(ExplanationLine.safeParse({ text: 'x', cites: ['direction.palette[1]'] }).success).toBe(
      true,
    );
    expect(ExplanationLine.safeParse({ text: 'x', cites: ['elsewhere.x'] }).success).toBe(false);
    expect(JSON.stringify(DESIGN_SPEC_OUTPUT_JSON_SCHEMA_P2)).toContain('cites');
    expect(JSON.stringify(DESIGN_SPEC_OUTPUT_JSON_SCHEMA)).not.toContain('cites');
  });

  it('preferences and vastu are optional settings; preferences use the colour mood words', () => {
    expect(WorkspaceSettings.safeParse({ vastu: 'on' }).success).toBe(true);
    const p = {
      liked_styles: ['japandi'],
      disliked_styles: [],
      liked_materials: ['teak'],
      avoid_materials: [],
      colour_mood: 'earthy',
      updated_at: '2026-11-24T10:00:00.000Z',
    };
    expect(WorkspacePreferences.safeParse(p).success).toBe(true);
    expect(WorkspacePreferences.safeParse({ ...p, colour_mood: 'auto' }).success).toBe(false);
    expect(
      WorkspacePreferences.safeParse({ ...p, liked_styles: ['a', 'b', 'c', 'd', 'e', 'f'] })
        .success,
    ).toBe(false);
  });
});
