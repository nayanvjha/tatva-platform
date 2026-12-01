import {
  DesignScene,
  DesignSpec,
  type ConceptDirection,
  type DesignSceneAny,
  type Measurement,
} from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import {
  buildDesignSpec,
  designSpecMaterialNames,
  roomDesignStatus,
  specMaterialKey,
  type DesignSpecInput,
  type DesignSpecProductInput,
} from './index';

// AI3-08. Every size and name here is a TEST FIXTURE, not a product claim.

const PROJECT = '11111111-1111-4111-8111-111111111111';
const OUTPUT = '22222222-2222-4222-8222-222222222222';
const ROOM = '33333333-3333-4333-8333-333333333333';
const PRODUCT = '44444444-4444-4444-8444-444444444444';
const NOTE = '55555555-5555-4555-8555-555555555555';

const m = (value_mm: number, state: Measurement['state']): Measurement => ({
  value_mm,
  state,
  source: state === 'site_verified' ? 'tape' : 'typed_by_user',
  uncertainty_mm: state === 'site_verified' ? 5 : 100,
  ...(state === 'site_verified' ? { on_site_confirmed: true } : {}),
});

const direction: ConceptDirection = {
  index: 1,
  label: 'Warm Japandi',
  style_slug: 'japandi',
  materials: ['oak', 'linen'],
  furniture_language: [
    'low platform bed',
    'slatted oak bench at the foot of the bed',
    'paper screens to divide space',
  ],
  lighting: ['warm cove light', 'paper floor lamp'],
};

function scene(state: Measurement['state'], withConcept = true): DesignSceneAny {
  return DesignScene.parse({
    schema_version: 1,
    units: 'mm',
    room: {
      id: 'room-1',
      name: 'Bedroom',
      room_type: 'bedroom',
      shape: 'rectangle',
      width: m(4200, state),
      depth: m(3600, state),
      ceiling_height: m(2900, state),
      air_conditioned: false,
      openings: [
        {
          id: 'door-0',
          kind: 'door',
          wall: 'west',
          offset_mm: 300,
          width: m(900, state),
          height_mm: 2100,
          sill_mm: 0,
          swing: 'in_left',
        },
      ],
      floor_material_id: 'oak-natural',
      wall_material_id: 'paint-ivory',
    },
    ceiling: {
      style: 'none',
      drop_mm: 0,
      band_mm: 0,
      corner_radius_mm: 0,
      material_id: null,
    },
    objects: [
      ...(withConcept
        ? [
            {
              id: 'concept-0',
              catalog_id: 'bed-queen-panel',
              category: 'bed',
              label: 'Low platform bed, estimated size',
              x_mm: 2100,
              y_mm: 1500,
              rotation_deg: 0,
              width_mm: 1620,
              depth_mm: 2100,
              height_mm: 900,
              elevation_mm: 0,
              material_id: 'oak-natural',
              front_access: 'none',
              floor_layer: false,
              locked: false,
              group_id: null,
            },
          ]
        : []),
      {
        id: 'wardrobe-1',
        catalog_id: 'not-in-the-library',
        category: 'wardrobe',
        label: 'My wardrobe',
        x_mm: 3700,
        y_mm: 300,
        rotation_deg: 0,
        width_mm: 1200,
        depth_mm: 600,
        height_mm: 2100,
        elevation_mm: 0,
        material_id: null,
        front_access: 'hinged_doors',
        floor_layer: false,
        locked: false,
        group_id: null,
      },
    ],
    origin: { kind: 'from_photo', idea_id: null, strategy: 'approximate_from_photo' },
  });
}

const input = (over: Partial<DesignSpecInput> = {}): DesignSpecInput => ({
  projectId: PROJECT,
  concept: {
    outputId: OUTPUT,
    label: 'Warm Japandi',
    direction,
    spec: null,
    roomType: 'bedroom',
  },
  room: null,
  ...over,
});

const product = (over: Partial<DesignSpecProductInput> = {}): DesignSpecProductInput => ({
  id: PRODUCT,
  name: 'Test bench',
  brand: 'Test maker',
  category: 'bench',
  size: {
    min_width_mm: 1100,
    max_width_mm: 1100,
    min_depth_mm: 400,
    max_depth_mm: 400,
    min_height_mm: 450,
    max_height_mm: 450,
  },
  size_count: 1,
  ...over,
});

describe('buildDesignSpec without a room (AI3-08)', () => {
  it('sizes the concept pieces from templates, lists the unsizeable one and every open item', () => {
    const spec = DesignSpec.parse(buildDesignSpec(input()));
    expect(spec.room).toBeNull();
    expect(spec.pieces.map((p) => [p.ref, p.category, p.source, p.placed])).toEqual([
      ['concept-0', 'bed', 'template_estimate', false],
      ['concept-1', 'bench', 'template_estimate', false],
      ['concept-2', null, null, false],
    ]);
    expect(spec.pieces[2]!.size).toBeNull();
    expect(spec.open_items.map((o) => [o.kind, o.ref])).toEqual([
      ['no_room', null],
      ['piece_estimated', 'concept-0'],
      ['piece_estimated', 'concept-1'],
      ['piece_no_size', 'concept-2'],
    ]);
    expect(spec.lighting_ideas).toEqual(['warm cove light', 'paper floor lamp']);
    expect(spec.lighting_points).toEqual([]);
  });

  it('is the concept status (a picture), as the chip shows it', () => {
    expect(buildDesignSpec(input()).design_status).toBe('visual_concept');
  });

  it('takes a size from one catalogue product with one size, never from a size range', () => {
    const one = buildDesignSpec(input({ products: [product()] }));
    const bench = one.pieces.find((p) => p.ref === 'concept-1')!;
    expect(bench.source).toBe('catalogue');
    expect(bench.size).toEqual({ width_mm: 1100, depth_mm: 400, height_mm: 450 });
    expect(bench.product).toEqual({ id: PRODUCT, name: 'Test bench', brand: 'Test maker' });
    // The member has not chosen that product, so its size stays an open item.
    expect(one.open_items.find((o) => o.ref === 'concept-1')?.text).toMatch(
      /similar product\. Confirm the product you choose/,
    );

    const range = buildDesignSpec(
      input({
        products: [product({ size_count: 2, size: { ...product().size, max_width_mm: 1400 } })],
      }),
    );
    expect(range.pieces.find((p) => p.ref === 'concept-1')!.source).toBe('template_estimate');
  });

  it('lists the concept materials without a surface and attaches knowledge notes by name', () => {
    const names = designSpecMaterialNames(input());
    expect(names).toEqual(['Oak', 'Linen']);
    const note = { knowledge_id: NOTE, title: 'Oak', text: 'A hard wood.' };
    const spec = buildDesignSpec(input({ knowledge: new Map([[specMaterialKey('Oak'), note]]) }));
    expect(
      spec.materials.map((x) => [x.surface, x.name, x.source, x.note?.knowledge_id ?? null]),
    ).toEqual([
      ['not_set', 'Oak', 'concept', NOTE],
      ['not_set', 'Linen', 'concept', null],
    ]);
  });

  it('with no concept and no room says to make a design first', () => {
    const spec = DesignSpec.parse(buildDesignSpec(input({ concept: null })));
    expect(spec.pieces).toEqual([]);
    expect(spec.open_items).toEqual([
      { kind: 'no_concept', ref: null, text: 'No design yet. Make a Tatva AI design first.' },
    ]);
    expect(spec.design_status).toBe('visual_concept');
  });
});

describe('buildDesignSpec with a room (AI3-08)', () => {
  it("uses the room's sizes for placed pieces and lists the concept pieces left out", () => {
    const s = scene('estimated');
    const spec = DesignSpec.parse(
      buildDesignSpec(input({ room: { designProjectId: ROOM, title: 'Bedroom', scene: s } })),
    );
    expect(spec.room?.width).toEqual({ value_mm: 4200, state: 'estimated' });
    expect(spec.pieces.map((p) => [p.ref, p.source, p.placed])).toEqual([
      ['concept-0', 'template_estimate', true],
      ['wardrobe-1', 'template_estimate', true],
      ['concept-1', 'template_estimate', false],
      ['concept-2', null, false],
    ]);
    expect(spec.pieces[0]!.name).toBe('Low platform bed');
    expect(spec.pieces[1]!.source_note).toMatch(/not confirmed as measured/i);
    expect(spec.materials.map((x) => [x.surface, x.name, x.source])).toEqual([
      ['floor', 'Natural oak', 'room'],
      ['walls', 'Warm ivory paint', 'room'],
      ['furniture', 'Natural oak', 'room'],
      ['not_set', 'Oak', 'concept'],
      ['not_set', 'Linen', 'concept'],
    ]);
  });

  it('lists every room size not measured on site as an open item', () => {
    const spec = buildDesignSpec(
      input({ room: { designProjectId: ROOM, title: 'Bedroom', scene: scene('estimated') } }),
    );
    expect(spec.open_items.filter((o) => o.kind === 'room_not_measured').map((o) => o.ref)).toEqual(
      ['room.width', 'room.depth', 'room.ceiling_height', 'door-0'],
    );
    expect(spec.open_items.some((o) => o.kind === 'no_room')).toBe(false);
  });

  it('derives the status exactly as the room chip does (AI3-02)', () => {
    for (const [state, withConcept] of [
      ['estimated', true],
      ['site_verified', true],
      ['site_verified', false],
    ] as const) {
      const s = scene(state, withConcept);
      const spec = buildDesignSpec(
        input({ room: { designProjectId: ROOM, title: 'Bedroom', scene: s } }),
      );
      expect(spec.design_status).toBe(roomDesignStatus(s));
    }
    // Measured room, no concept piece in it: a design with sizes.
    expect(
      buildDesignSpec(
        input({
          room: {
            designProjectId: ROOM,
            title: 'Bedroom',
            scene: scene('site_verified', false),
          },
        }),
      ).design_status,
    ).toBe('dimensioned_design');
    // A concept piece standing in a measured room is still an estimate.
    expect(
      buildDesignSpec(
        input({
          room: { designProjectId: ROOM, title: 'Bedroom', scene: scene('site_verified') },
        }),
      ).design_status,
    ).toBe('preliminary_design');
  });
});
