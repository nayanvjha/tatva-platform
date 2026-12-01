import { describe, expect, it } from 'vitest';
import { ImageGenerateRequest } from './ai';
import {
  AiImageRun,
  CONCEPT_CATEGORIES,
  CONCEPT_SUBJECTS,
  ImageConceptBody,
  ImageRunParams,
} from './image-engine';

/** AI3-07: "Start from an idea" contracts. */
describe('ImageConceptBody', () => {
  it('takes a brief per category with a subject from that category only', () => {
    for (const c of CONCEPT_CATEGORIES) {
      const subject = CONCEPT_SUBJECTS[c][0]!;
      expect(
        ImageConceptBody.safeParse({ brief: { category: c, subject }, count: 1 }).success,
      ).toBe(true);
    }
    expect(
      ImageConceptBody.safeParse({ brief: { category: 'ceiling', subject: 'sofa' }, count: 1 })
        .success,
    ).toBe(false);
  });

  it('is strict and bounded: no free instruction, count 1 to 4, no auto aspect, five materials at most', () => {
    const brief = { category: 'wall', subject: 'tv_wall' };
    expect(ImageConceptBody.safeParse({ brief, count: 1, instruction: 'x' }).success).toBe(false);
    expect(ImageConceptBody.safeParse({ brief, count: 5 }).success).toBe(false);
    expect(ImageConceptBody.safeParse({ brief, count: 1, aspect: 'auto' }).success).toBe(false);
    expect(
      ImageConceptBody.safeParse({
        brief: { ...brief, materials: ['a', 'b', 'c', 'd', 'e', 'f'] },
        count: 1,
      }).success,
    ).toBe(false);
    expect(ImageConceptBody.safeParse({ brief: { ...brief, extra: 1 }, count: 1 }).success).toBe(
      false,
    );
  });
});

describe('image_generate run params and run view', () => {
  it('keeps a concept run brief and prompt version; a plain run still parses', () => {
    expect(
      ImageRunParams.image_generate.safeParse({ instruction: 'A hall', concepts: 1 }).success,
    ).toBe(true);
    expect(
      ImageRunParams.image_generate.safeParse({
        instruction: 'A facade',
        concepts: 2,
        concept: {
          category: 'exterior',
          brief: { category: 'exterior', subject: 'villa' },
          prompt_version: 'exterior_concept.p1',
          rules: 0,
        },
      }).success,
    ).toBe(true);
  });

  it('AiImageRun may carry the concept category and visual_concept status', () => {
    const run = {
      run_id: '00000000-0000-4000-8000-000000000001',
      capability: 'image_generate',
      status: 'done',
      error_code: null,
      outputs: [],
      labels: ['made_with_ai'],
      notes: [],
      home_project_id: null,
      created_at: '2026-12-01T10:00:00.000Z',
    };
    expect(AiImageRun.safeParse(run).success).toBe(true);
    expect(
      AiImageRun.safeParse({ ...run, concept_category: 'wall', design_status: 'visual_concept' })
        .success,
    ).toBe(true);
  });

  it('the port takes up to 10 references (each adapter enforces its own maximum)', () => {
    const ref = {
      file_id: '00000000-0000-4000-8000-000000000002',
      url: 'https://files.example/r.png',
      mime: 'image/png',
      width: 10,
      height: 10,
      sha256: 'a'.repeat(64),
      role: 'reference_style',
    };
    const base = {
      capability: 'image_generate',
      model_id: 'm',
      prompt_version: 'p1',
      instruction: 'x',
      concepts: 1,
    };
    expect(
      ImageGenerateRequest.safeParse({ ...base, references: Array(10).fill(ref) }).success,
    ).toBe(true);
    expect(
      ImageGenerateRequest.safeParse({ ...base, references: Array(11).fill(ref) }).success,
    ).toBe(false);
  });
});
