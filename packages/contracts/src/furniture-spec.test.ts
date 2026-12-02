import { describe, expect, it } from 'vitest';
import { z } from './zod';
import {
  CreateFurnitureSpec,
  FURNITURE_PARAMETERS,
  FURNITURE_PARAMETER_INFO,
  FURNITURE_REQUIRED_PARAMETERS,
  FURNITURE_SPEC_CATEGORIES,
  FURNITURE_SPEC_PROMPT_SCHEMA,
  FurnitureSpecModelOutput,
  FurnitureSpecView,
  UpdateFurnitureSpec,
  furnitureConceptBrief,
  furnitureValueText,
} from './furniture-spec';
import { CONCEPT_SUBJECTS, ConceptBrief } from './image-engine';

const ID = '00000000-0000-4000-8000-000000000001';

describe('AI3-09 furniture spec contracts', () => {
  it('needs words or a typed value, refuses unknown keys and parameters outside the category', () => {
    expect(CreateFurnitureSpec.safeParse({ category: 'chair' }).success).toBe(false);
    expect(CreateFurnitureSpec.safeParse({ category: 'chair', text: 'oak', x: 1 }).success).toBe(
      false,
    );
    expect(
      CreateFurnitureSpec.safeParse({
        category: 'chair',
        given: [{ parameter: 'table_height', value: 760 }],
      }).success,
    ).toBe(false);
    const ok = CreateFurnitureSpec.parse({ category: 'chair', text: 'A dining chair in oak' });
    expect(ok.given).toEqual([]);
  });

  it('types each value by its unit and refuses repeats', () => {
    const p = (given: unknown[]) => CreateFurnitureSpec.safeParse({ category: 'chair', given });
    expect(p([{ parameter: 'seat_height', value: 450 }]).success).toBe(true);
    expect(p([{ parameter: 'seat_height', value: '450' }]).success).toBe(false);
    expect(p([{ parameter: 'seat_height', value: 0 }]).success).toBe(false);
    expect(p([{ parameter: 'seat_height', value: 450.5 }]).success).toBe(false);
    expect(p([{ parameter: 'back_angle', value: 200 }]).success).toBe(false);
    expect(p([{ parameter: 'joint_types', value: 12 }]).success).toBe(false);
    expect(p([{ parameter: 'joint_types', value: 'dowel' }]).success).toBe(true);
    expect(
      p([
        { parameter: 'seat_height', value: 450 },
        { parameter: 'seat_height', value: 460 },
      ]).success,
    ).toBe(false);
  });

  it('edits with a version and clears with null', () => {
    expect(
      UpdateFurnitureSpec.safeParse({
        version: 1,
        values: [{ parameter: 'seat_height', value: null }],
      }).success,
    ).toBe(true);
    expect(
      UpdateFurnitureSpec.safeParse({ values: [{ parameter: 'seat_height', value: 1 }] }).success,
    ).toBe(false);
    expect(UpdateFurnitureSpec.safeParse({ version: 1, values: [] }).success).toBe(false);
  });

  it('keeps every category an AI3-07 furniture subject with known parameters', () => {
    for (const c of FURNITURE_SPEC_CATEGORIES) {
      expect(CONCEPT_SUBJECTS.furniture).toContain(c);
      for (const p of FURNITURE_REQUIRED_PARAMETERS[c]) expect(FURNITURE_PARAMETERS).toContain(p);
      // The spec's eight parameters for every category: grade, joints and load.
      expect(FURNITURE_REQUIRED_PARAMETERS[c]).toEqual(
        expect.arrayContaining(['material_grade', 'joint_types', 'intended_load']),
      );
    }
    expect(FURNITURE_REQUIRED_PARAMETERS.chair).toEqual([
      'seat_height',
      'seat_depth',
      'seat_width',
      'back_angle',
      'leg_section',
      'material_grade',
      'joint_types',
      'intended_load',
    ]);
  });

  it('stores the prompt schema from the model contract', () => {
    expect(FURNITURE_SPEC_PROMPT_SCHEMA).toEqual(z.toJSONSchema(FurnitureSpecModelOutput));
    expect(JSON.stringify(FURNITURE_SPEC_PROMPT_SCHEMA)).not.toContain('"type":["');
  });

  it('writes values with their unit in words', () => {
    expect(furnitureValueText('mm', 450)).toBe('450 mm');
    expect(furnitureValueText('deg', 95)).toBe('95 degrees');
    expect(furnitureValueText('count', 1)).toBe('1 seat');
    expect(furnitureValueText('text', 'oak')).toBe('oak');
    expect(FURNITURE_PARAMETER_INFO.intended_load.unit).toBe('text');
  });

  it('makes an AI3-07 brief with no sizes and no load', () => {
    const spec = FurnitureSpecView.parse({
      id: ID,
      project_id: ID,
      category: 'chair',
      title: 'Oak dining chair',
      version: 1,
      values: [
        {
          parameter: 'seat_height',
          label: 'Seat height',
          unit: 'mm',
          value: 450,
          origin: 'specified',
          rule: null,
          range: null,
        },
        {
          parameter: 'joint_types',
          label: 'Joint types',
          unit: 'text',
          value: 'mortise and tenon',
          origin: 'specified',
          rule: null,
          range: null,
        },
        {
          parameter: 'intended_load',
          label: 'Intended load',
          unit: 'text',
          value: 'one adult',
          origin: 'specified',
          rule: null,
          range: null,
        },
      ],
      missing: [],
      materials: [{ part: 'frame', source: 'knowledge', ref_id: ID, name: 'Oak', note: null }],
      structure: { state: 'needs_test_data' },
      design_status: 'preliminary_design',
      created_at: '2026-12-02T00:00:00.000Z',
      updated_at: '2026-12-02T00:00:00.000Z',
    });
    const brief = ConceptBrief.parse(furnitureConceptBrief(spec));
    expect(brief).toEqual({
      category: 'furniture',
      subject: 'chair',
      materials: ['Oak'],
      notes: 'Oak dining chair. joint types: mortise and tenon',
    });
  });
});
