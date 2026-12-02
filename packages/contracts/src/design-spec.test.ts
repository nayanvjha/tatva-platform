import { describe, expect, it } from 'vitest';
import {
  CreateDesignSpecExport,
  DESIGN_SPEC_SOURCE_LABELS,
  DesignSpec,
  DesignSpecExport,
  DesignSpecQuery,
  DesignSpecSizeSource,
} from './design-spec';

// AI3-08. Illustrative values only.
const ID = '11111111-1111-4111-8111-111111111111';

const spec = {
  project_id: ID,
  concept: { output_id: ID, label: 'Warm Japandi' },
  room: null,
  pieces: [
    {
      ref: 'concept-0',
      name: 'Low platform bed',
      category: 'bed',
      size: { width_mm: 1620, depth_mm: 2100, height_mm: 900 },
      source: 'template_estimate',
      source_note: 'Tatva demo template size, not a product.',
      product: null,
      placed: false,
    },
    {
      ref: 'concept-1',
      name: 'Paper screens',
      category: null,
      size: null,
      source: null,
      source_note: 'Tatva cannot size this yet.',
      product: null,
      placed: false,
    },
  ],
  materials: [
    { surface: 'not_set', name: 'Oak', material_id: null, source: 'concept', note: null },
  ],
  lighting_points: [],
  lighting_ideas: ['warm cove light'],
  open_items: [{ kind: 'no_room', ref: null, text: 'No room with sizes yet.' }],
  design_status: 'visual_concept',
};

describe('AI3-08 design spec contracts', () => {
  it('accepts a spec and refuses an unknown key or source', () => {
    expect(DesignSpec.safeParse(spec).success).toBe(true);
    expect(DesignSpec.safeParse({ ...spec, price: 1 }).success).toBe(false);
    expect(
      DesignSpec.safeParse({
        ...spec,
        pieces: [{ ...spec.pieces[0], source: 'guessed' }],
      }).success,
    ).toBe(false);
  });

  it('has a member word for every size source', () => {
    for (const s of DesignSpecSizeSource.options) expect(DESIGN_SPEC_SOURCE_LABELS[s]).toBeTruthy();
    expect(DesignSpecSizeSource.options).toEqual(['measured', 'catalogue', 'template_estimate']);
  });

  it('takes no query and an empty export body (strict)', () => {
    expect(DesignSpecQuery.safeParse({}).success).toBe(true);
    expect(DesignSpecQuery.safeParse({ output_id: ID }).success).toBe(false);
    expect(CreateDesignSpecExport.safeParse({}).success).toBe(true);
    expect(CreateDesignSpecExport.safeParse({ kind: 'image' }).success).toBe(false);
  });

  it('an export is always kind spec_pdf', () => {
    const e = {
      id: ID,
      project_id: ID,
      kind: 'spec_pdf',
      status: 'queued',
      stage: 'queued',
      byte_size: null,
      file_name: 'Bedroom, design specification, Tatva.pdf',
      url: null,
      url_expires_at: null,
      failure_reason: null,
      created_at: '2026-12-02T00:00:00.000Z',
    };
    expect(DesignSpecExport.safeParse(e).success).toBe(true);
    expect(DesignSpecExport.safeParse({ ...e, kind: 'image' }).success).toBe(false);
  });
});
