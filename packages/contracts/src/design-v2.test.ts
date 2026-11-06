import { describe, expect, it } from 'vitest';
import {
  AdaptResultV2,
  DESIGN_SCENE_V2_SCHEMA_VERSION,
  DesignProject,
  DesignProjectV2,
  DesignScene,
  DesignSceneAny,
  DesignSceneV2,
  ERROR_STATUS,
  HEADER,
  RuleOverride,
  SaveDesignScene,
  SaveDesignSceneAny,
  StructureElement,
} from './index';

// TB-8 (D-TB-55 to D-TB-57, D-TB-61): scene v2 beside v1; the v1 shapes stay strict.

const m = (value_mm: number) => ({
  value_mm,
  state: 'site_verified' as const,
  source: 'tape' as const,
  uncertainty_mm: 10,
  on_site_confirmed: true,
});

const v1 = {
  schema_version: 1,
  units: 'mm',
  room: {
    id: 'room',
    name: 'Living',
    room_type: 'living',
    shape: 'rectangle',
    width: m(4_200),
    depth: m(5_500),
    ceiling_height: m(2_900),
    air_conditioned: false,
    openings: [],
    floor_material_id: null,
    wall_material_id: null,
  },
  ceiling: { style: 'none', drop_mm: 0, band_mm: 0, corner_radius_mm: 0, material_id: null },
  objects: [],
  origin: { kind: 'blank', idea_id: null, strategy: null },
};

const v2 = {
  ...v1,
  schema_version: DESIGN_SCENE_V2_SCHEMA_VERSION,
  room: {
    ...v1.room,
    shape: 'l_shape',
    notches: [{ corner: 'ne', width: m(1_500), depth: m(1_500) }],
    wall_thickness_mm: 230,
  },
  structure: [
    { id: 'col-1', kind: 'column', x_mm: 150, y_mm: 3_000, width: m(300), depth: m(300) },
    { id: 'beam-1', kind: 'beam', axis: 'x', offset_mm: 2_000, width_mm: 300, depth_below: m(450) },
  ],
  services: [
    { id: 'sb-1', kind: 'switch_board', wall: 'west', position: m(1_000), height_mm: 300 },
  ],
  rule_overrides: [
    {
      rule_id: 'BED-01',
      values: { value_mm: 400 },
      reason: '  The wall side is only for making the bed  ',
      by_user_id: null,
      at: null,
    },
  ],
};

describe('design scene v2', () => {
  it('parses v1 and v2 through DesignSceneAny; v1 shapes refuse v2', () => {
    expect(DesignSceneAny.parse(v1).schema_version).toBe(1);
    const parsed = DesignSceneAny.parse(v2);
    expect(parsed.schema_version).toBe(2);
    expect(DesignSceneV2.parse(v2).rule_overrides[0]?.reason).toBe(
      'The wall side is only for making the bed',
    );
    expect(DesignScene.safeParse(v2).success).toBe(false);
    expect(SaveDesignScene.safeParse({ base_version: 1, scene: v2 }).success).toBe(false);
    expect(SaveDesignSceneAny.safeParse({ base_version: 1, scene: v2 }).success).toBe(true);
    expect(SaveDesignSceneAny.safeParse({ base_version: 1, scene: v1 }).success).toBe(true);
  });

  it('checks the shape, the notches, the ids and the overrides', () => {
    const bad = (patch: object) => DesignSceneV2.safeParse({ ...v2, ...patch }).success;
    expect(bad({ room: { ...v2.room, notches: [] } })).toBe(false);
    expect(bad({ room: { ...v2.room, shape: 'rectangle' } })).toBe(false);
    expect(bad({ room: { ...v2.room, notches: [v2.room.notches[0], v2.room.notches[0]] } })).toBe(
      false,
    );
    expect(
      bad({ room: { ...v2.room, notches: [{ corner: 'ne', width: m(4_200), depth: m(100) }] } }),
    ).toBe(false);
    expect(bad({ services: [{ ...v2.services[0], id: 'col-1' }] })).toBe(false);
    expect(bad({ rule_overrides: [{ ...v2.rule_overrides[0], reason: 'short' }] })).toBe(false);
    expect(bad({ extra: true })).toBe(false);
    expect(StructureElement.safeParse({ ...v2.structure[1], kind: 'column' }).success).toBe(false);
    expect(RuleOverride.safeParse({ ...v2.rule_overrides[0], values: {} }).success).toBe(false);
  });

  it('keeps the v1 responses strict and adds v2 ones', () => {
    const project = {
      id: '0b9f1e4a-7c2d-4e8b-9a61-2f3c4d5e6f70',
      title: 'Living',
      room_type: 'living',
      visibility: 'private',
      version: 1,
      scene: v2,
      validation: null,
      attribution: null,
      created_at: '2026-11-06T10:00:00.000Z',
      updated_at: '2026-11-06T10:00:00.000Z',
    };
    expect(DesignProject.safeParse(project).success).toBe(false);
    expect(DesignProjectV2.safeParse(project).success).toBe(true);
    expect(DesignProjectV2.safeParse({ ...project, scene: v1 }).success).toBe(false);
    expect(
      AdaptResultV2.safeParse({ method: 'rule_based_layout_v1', dna: null, candidates: [] })
        .success,
    ).toBe(true);
  });

  it('adds the error codes and the header', () => {
    expect(ERROR_STATUS.DESIGN_SCENE_NEWER).toBe(409);
    expect(ERROR_STATUS.DESIGN_OVERRIDE_NOT_ALLOWED).toBe(422);
    expect(HEADER.sceneVersions).toBe('x-tatva-scene-versions');
  });
});
