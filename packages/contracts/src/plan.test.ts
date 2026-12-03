import { describe, expect, it } from 'vitest';
import {
  SaveCabinets,
  CreatePlan,
  HOME_KIND_MESSAGE,
  PLAN_DUPLEX_KITCHEN_MESSAGE,
  PLAN_FLOOR_LIMIT_MESSAGE,
  PLAN_MAX_FLOORS,
  PlanBrief,
  PlanScoreComponent,
  PlanScoreReason,
  PLAN_SCHEMA,
  PLAN_SCHEMA_V1,
  type PlanAnnotation,
  type PlanDimension,
  type PlanFurniture,
  PlanFinding,
  PlanLayerSystemKey,
  PlanLevelLimits,
  PlanLimits,
  PlanLimitsV1,
  PlanScene,
  PlanSceneAny,
  PlanSceneV1,
  type PlanUnderlay,
  SavePlan,
  GeneratePlanRequest,
  GeneratePlanResult,
  PlanCannotFit,
  PlanGeneratorStamp,
  PlanRelaxSuggestion,
  PLAN_ATTACHED_OVER_BATHS_MESSAGE,
  PLAN_ATTACHED_OVER_BEDROOMS_MESSAGE,
  PLAN_PARKING_GROUND_ONLY_MESSAGE,
  PlanSite,
  PlanVariant,
  isSimpleRing,
} from './index';

// DS-006: plan-2 beside plan-1. These tests use hand-built documents (the contract only parses).

const prov = (source: 'user' | 'ai_estimate' | 'site_verified' = 'user') => ({
  source,
  confidence: null,
  uncertainty_mm: 50,
  note: null,
});
const len = (value_mm: number) => ({ value_mm, provenance: prov() });

const underlay: PlanUnderlay = {
  file_name: 'plan.png',
  width_px: 1_000,
  height_px: 800,
  mm_per_px: 10,
  calibrated: false,
  opacity: 0.5,
};

const v1 = {
  schema: PLAN_SCHEMA_V1,
  units: 'mm',
  name: 'Flat',
  plot: { width: len(9_000), depth: len(12_000) },
  facing: 'east',
  wall_height: len(3_000),
  nodes: [
    { id: 'n1', x_mm: 0, y_mm: 0 },
    { id: 'n2', x_mm: 4_000, y_mm: 0 },
  ],
  walls: [{ id: 'w1', a: 'n1', b: 'n2', thickness_mm: 230, kind: 'exterior', length: prov() }],
  openings: [
    {
      id: 'door1',
      wall_id: 'w1',
      kind: 'door',
      offset_mm: 2_000,
      width_mm: 900,
      height_mm: 2_100,
      sill_mm: 0,
      swing: 'left',
      side: 1,
      provenance: prov(),
    },
  ],
  rooms: [{ id: 'room1', name: 'Living', type: 'living', anchor: { x_mm: 2_000, y_mm: 1_500 } }],
  underlay,
  brief: null,
  origin: { kind: 'blank', variant: null, seed: null, edited: false },
  style: { floor: 'tile-vitrified-ivory', wall: 'paint-ivory' },
  reviews: [],
};

const systemLayers = PlanLayerSystemKey.options.map((k) => ({
  id: `ly-${k}`,
  name: k,
  kind: 'system' as const,
  system_key: k,
  visible: true,
  locked: false,
}));

const level = (id: string, order: number, elevation_mm: number) => ({
  id,
  name: order === 0 ? 'Ground floor' : `Level ${order}`,
  order,
  elevation: { value_mm: elevation_mm, provenance: elevation_mm === 0 ? null : prov() },
  wall_height: null,
  slab_mm: null,
  underlay: null,
});

const furniture = (id: string, level_id: string): PlanFurniture => ({
  id,
  level_id,
  item: { kind: 'demo_template', ref: 'sofa-3', variant_ref: null, label: 'Sofa' },
  category: 'sofa',
  x_mm: 2_000,
  y_mm: 1_500,
  rotation_deg: 90,
  size: { width_mm: 2_000, depth_mm: 900, height_mm: 800, source: 'demo_template', note: null },
  elevation_mm: 0,
  front_access: 'seat',
  floor_layer: false,
  layer_id: null,
  locked: false,
});

const v2 = () => ({
  schema: PLAN_SCHEMA,
  units: 'mm' as const,
  name: 'Flat',
  display_units: 'both' as const,
  plot: {
    width: len(9_000),
    depth: len(12_000),
    outline: null,
    road_sides: ['top' as const],
    rule_set_id: null,
  },
  facing: 'east' as const,
  north: { bearing_deg: 270, source: 'user' as const, note: null },
  wall_height: len(3_000),
  levels: [{ ...level('l1', 0, 0), underlay }, level('l2', 1, 3_150)],
  nodes: [
    { id: 'n1', level_id: 'l1', x_mm: 0, y_mm: 0 },
    { id: 'n2', level_id: 'l1', x_mm: 4_000, y_mm: 0 },
    { id: 'n3', level_id: 'l2', x_mm: 0, y_mm: 0 },
    { id: 'n4', level_id: 'l2', x_mm: 4_000, y_mm: 0 },
  ],
  walls: [
    { id: 'w1', a: 'n1', b: 'n2', thickness_mm: 230, kind: 'exterior' as const, length: prov() },
    { id: 'w2', a: 'n3', b: 'n4', thickness_mm: 100, kind: 'glass' as const, length: prov() },
  ],
  openings: [{ ...v1.openings[0]!, swing: 'left' as const, side: 1 as const }],
  rooms: [
    {
      id: 'room1',
      level_id: 'l1',
      name: 'Living',
      type: 'living' as const,
      anchor: { x_mm: 2_000, y_mm: 1_500 },
      finishes: { floor: 'marble-white', wall: null, ceiling: null },
    },
  ],
  columns: [
    {
      id: 'c1',
      level_id: 'l1',
      x_mm: 0,
      y_mm: 0,
      width_mm: 230,
      depth_mm: 450,
      provenance: prov(),
    },
  ],
  stairs: [
    {
      id: 's1',
      from_level_id: 'l1',
      to_level_id: 'l2',
      kind: 'dog_leg' as const,
      x_mm: 3_000,
      y_mm: 3_000,
      rotation_deg: 90 as const,
      width: len(1_000),
      run: len(3_000),
      risers: 18,
      riser_mm: 175,
      tread_mm: 250,
    },
  ],
  voids: [
    {
      id: 'v1',
      level_id: 'l2',
      kind: 'stair_well' as const,
      outline: [
        { x_mm: 3_000, y_mm: 3_000 },
        { x_mm: 5_000, y_mm: 3_000 },
        { x_mm: 5_000, y_mm: 6_000 },
      ],
      stair_id: 's1',
      provenance: prov(),
    },
  ],
  furniture: [furniture('f1', 'l1'), { ...furniture('f2', 'l2'), category: 'swing_chair' }],
  annotations: [
    {
      id: 'a1',
      level_id: 'l1',
      kind: 'leader' as const,
      at: { x_mm: 1_000, y_mm: 1_000 },
      text: 'Keep this wall',
      target_id: 'w1',
      rotation_deg: 0,
      size: 'medium' as const,
      layer_id: null,
    } satisfies PlanAnnotation,
  ],
  dimensions: [
    {
      id: 'd1',
      level_id: 'l1',
      kind: 'aligned' as const,
      a: { type: 'node' as const, node_id: 'n1' },
      b: { type: 'point' as const, x_mm: 4_000, y_mm: 0 },
      offset_mm: -600,
      layer_id: 'ly-mine',
    } satisfies PlanDimension,
  ],
  layers: [
    ...systemLayers,
    {
      id: 'ly-mine',
      name: 'My notes',
      kind: 'user' as const,
      system_key: null,
      visible: true,
      locked: false,
    },
  ],
  brief: null,
  origin: { kind: 'blank' as const, variant: null, seed: null, edited: false },
  style: { floor: 'tile-vitrified-ivory', wall: 'paint-ivory' },
  reviews: [],
});

type V2 = ReturnType<typeof v2>;
const fails = (patch: (p: V2) => unknown, message: RegExp) => {
  const res = PlanScene.safeParse(patch(v2()));
  expect(res.success).toBe(false);
  if (!res.success) expect(res.error.issues.map((i) => i.message).join(' | ')).toMatch(message);
};

describe('PlanSceneV1 (plan-1, kept for reading)', () => {
  it('accepts a PS-1 document and keeps the PS-1 limits and checks', () => {
    expect(PlanSceneV1.safeParse(v1).success).toBe(true);
    expect(PlanLimitsV1).toEqual({ walls: 400, nodes: 800, openings: 200, rooms: 100 });
    expect(PlanSceneV1.safeParse({ ...v1, walls: [{ ...v1.walls[0], b: 'n1' }] }).success).toBe(
      false,
    );
    expect(
      PlanSceneV1.safeParse({ ...v1, walls: [{ ...v1.walls[0], kind: 'glass' }] }).success,
    ).toBe(false);
    // plan-2 fields are not plan-1.
    expect(PlanSceneV1.safeParse({ ...v1, display_units: 'both' }).success).toBe(false);
  });
});

describe('PlanScene (plan-2)', () => {
  it('accepts a two-level plan with every part', () => {
    const res = PlanScene.safeParse(v2());
    expect(res.success ? 'ok' : res.error.issues.map((i) => i.message).join(' | ')).toBe('ok');
  });

  it('accepts the DS-015 stair landing, turn and finding level (0.61.0)', () => {
    const p = v2();
    const withLanding = {
      ...p,
      stairs: [{ ...p.stairs[0]!, landing_mm: len(1_100), turn: 'left' as const }],
    };
    expect(PlanScene.safeParse(withLanding).success).toBe(true);
    const nulls = { ...p, stairs: [{ ...p.stairs[0]!, landing_mm: null, turn: null }] };
    expect(PlanScene.safeParse(nulls).success).toBe(true);
    const finding = {
      rule_id: 'PL-STAIR-01',
      severity: 'warning',
      basis: 'regulation',
      message: 'x',
      element_ids: ['s1'],
      source: null,
    };
    expect(PlanFinding.safeParse(finding).success).toBe(true);
    expect(PlanFinding.safeParse({ ...finding, level_id: 'l1' }).success).toBe(true);
  });

  it('PlanSceneAny discriminates on schema', () => {
    expect(PlanSceneAny.parse(v1).schema).toBe('plan-1');
    expect(PlanSceneAny.parse(v2()).schema).toBe('plan-2');
    expect(PlanSceneAny.safeParse({ ...v1, schema: 'plan-3' }).success).toBe(false);
    // A plan-1 body with plan-2 parts is neither.
    expect(PlanSceneAny.safeParse({ ...v2(), schema: 'plan-1' }).success).toBe(false);
    expect(CreatePlan.safeParse({ scene: v1 }).success).toBe(true);
    expect(SavePlan.safeParse({ base_version: 1, scene: v2() }).success).toBe(true);
  });

  it('rejects duplicate ids across every array', () => {
    fails((p) => ({ ...p, furniture: [furniture('w1', 'l1')] }), /Duplicate id w1/);
    fails(
      (p) => ({ ...p, layers: [...p.layers.slice(0, -1), { ...p.layers.at(-1)!, id: 'l1' }] }),
      /Duplicate id l1/,
    );
  });

  it('checks levels: unique order, rising elevation, datum provenance', () => {
    fails(
      (p) => ({ ...p, levels: [p.levels[0], { ...p.levels[1]!, order: 0 }] }),
      /order 0 repeats/,
    );
    fails(
      (p) => ({
        ...p,
        levels: [p.levels[0], { ...p.levels[1]!, elevation: { value_mm: 0, provenance: null } }],
      }),
      /higher than the level below/,
    );
    fails(
      (p) => ({
        ...p,
        levels: [
          p.levels[0],
          { ...p.levels[1]!, elevation: { value_mm: 3_150, provenance: null } },
        ],
      }),
      /needs provenance/,
    );
    fails((p) => ({ ...p, levels: [] }), /./);
  });

  it('checks nodes, walls, openings and rooms against levels', () => {
    fails(
      (p) => ({ ...p, nodes: [...p.nodes.slice(0, 3), { ...p.nodes[3]!, level_id: 'l9' }] }),
      /missing level/,
    );
    fails(
      (p) => ({ ...p, walls: [{ ...p.walls[0]!, b: 'n3' }, p.walls[1]] }),
      /joins nodes on two levels/,
    );
    fails(
      (p) => ({ ...p, walls: [{ ...p.walls[0]!, b: 'n1' }, p.walls[1]] }),
      /Wall w1 needs two different nodes/,
    );
    fails(
      (p) => ({ ...p, openings: [{ ...p.openings[0]!, wall_id: 'w9' }] }),
      /Opening door1 is on a missing wall/,
    );
    fails(
      (p) => ({ ...p, rooms: [{ ...p.rooms[0]!, level_id: 'l9' }] }),
      /Room room1 is on a missing level/,
    );
  });

  it('checks stairs and voids', () => {
    fails(
      (p) => ({ ...p, stairs: [{ ...p.stairs[0]!, to_level_id: 'l1' }] }),
      /must join two levels/,
    );
    fails(
      (p) => ({ ...p, stairs: [{ ...p.stairs[0]!, from_level_id: 'l2', to_level_id: 'l1' }] }),
      /must rise/,
    );
    fails((p) => ({ ...p, stairs: [{ ...p.stairs[0]!, to_level_id: 'l9' }] }), /missing level/);
    fails((p) => ({ ...p, stairs: [{ ...p.stairs[0]!, riser_mm: 260 }] }), /./);
    fails((p) => ({ ...p, voids: [{ ...p.voids[0]!, stair_id: 's9' }] }), /missing stair/);
    // DS-015: a stair's void is on the level the stair reaches.
    fails(
      (p) => ({ ...p, voids: [{ ...p.voids[0]!, level_id: 'l1' }] }),
      /must be on the level its stair reaches/,
    );
    fails((p) => ({ ...p, stairs: [{ ...p.stairs[0]!, turn: 'up' }] }), /./);
    fails((p) => ({ ...p, stairs: [{ ...p.stairs[0]!, landing_mm: { value_mm: 0 } }] }), /./);
    fails(
      (p) => ({ ...p, voids: [{ ...p.voids[0]!, outline: p.voids[0]!.outline.slice(0, 2) }] }),
      /./,
    );
  });

  it('checks furniture, annotations and dimensions', () => {
    fails(
      (p) => ({ ...p, furniture: [{ ...p.furniture[0]!, layer_id: 'ly-none' }] }),
      /missing layer/,
    );
    fails((p) => ({ ...p, furniture: [{ ...p.furniture[0]!, category: 'Sofa!' }] }), /./);
    fails(
      (p) => ({
        ...p,
        furniture: [
          { ...p.furniture[0]!, size: { ...p.furniture[0]!.size, source: 'ai_estimate' } },
        ],
      }),
      /./,
    );
    fails(
      (p) => ({ ...p, annotations: [{ ...p.annotations[0]!, target_id: 'w9' }] }),
      /missing element/,
    );
    fails(
      (p) => ({ ...p, annotations: [{ ...p.annotations[0]!, target_id: 'ly-walls' }] }),
      /missing element/,
    );
    fails(
      (p) => ({ ...p, dimensions: [{ ...p.dimensions[0]!, a: { type: 'node', node_id: 'n3' } }] }),
      /anchored to a node that is missing or on another level/,
    );
  });

  it('checks layers and the north source', () => {
    fails(
      (p) => ({ ...p, layers: p.layers.slice(1) }),
      /walls system layer must appear exactly once/,
    );
    fails(
      (p) => ({ ...p, layers: [...p.layers, { ...p.layers[0]!, id: 'ly-x' }] }),
      /exactly once/,
    );
    fails(
      (p) => ({
        ...p,
        layers: [...p.layers.slice(0, -1), { ...p.layers.at(-1)!, system_key: 'walls' }],
      }),
      /system key exactly when/,
    );
    fails((p) => ({ ...p, north: { bearing_deg: 0, source: 'ai_estimate', note: null } }), /./);
    fails((p) => ({ ...p, north: { bearing_deg: 360, source: 'user', note: null } }), /./);
    fails((p) => ({ ...p, plot: { ...p.plot, road_sides: ['top', 'top'] } }), /Road sides repeat/);
  });

  it('keeps per-level limits inside the per-plan limits', () => {
    expect(PlanLevelLimits).toEqual(PlanLimitsV1);
    const p = v2();
    const many = Array.from({ length: PlanLevelLimits.rooms + 1 }, (_, i) => ({
      ...p.rooms[0]!,
      id: `r${i}`,
    }));
    fails(() => ({ ...p, rooms: many }), /Level l1 has more than 100 rooms/);
    // The same count split over two levels is fine.
    const split = many.map((r, i) => ({ ...r, level_id: i % 2 ? 'l2' : 'l1' }));
    expect(PlanScene.safeParse({ ...p, rooms: split }).success).toBe(true);
    const tooMany = Array.from({ length: PlanLimits.furniture + 1 }, (_, i) =>
      furniture(`f${i}`, 'l1'),
    );
    fails(() => ({ ...p, furniture: tooMany }), /./);
  });
});

/** A plan at every per-plan limit with realistic values (ids of 4 to 6 characters, notes null). */
function planAtLimits() {
  const L = PlanLimits.levels;
  const per = (n: number) => Math.ceil(n / L);
  const levels = Array.from({ length: L }, (_, i) => ({
    ...level(`lvl${i}`, i, i * 3_150),
    wall_height: len(3_000),
    slab_mm: 150,
    underlay: { ...underlay, file_name: `level-${i}-plan.png`, calibrated: true },
  }));
  const nodes = Array.from({ length: PlanLimits.nodes }, (_, i) => ({
    id: `n${i}`,
    level_id: `lvl${Math.floor(i / per(PlanLimits.nodes))}`,
    x_mm: (i % 40) * 450,
    y_mm: Math.floor((i % per(PlanLimits.nodes)) / 40) * 450,
  }));
  const wallsPerLevel = per(PlanLimits.walls);
  const nodesPerLevel = per(PlanLimits.nodes);
  const walls = Array.from({ length: PlanLimits.walls }, (_, i) => {
    const l = Math.floor(i / wallsPerLevel);
    const k = i % wallsPerLevel;
    return {
      id: `w${i}`,
      a: `n${l * nodesPerLevel + k}`,
      b: `n${l * nodesPerLevel + k + 1}`,
      thickness_mm: 230,
      kind: 'interior' as const,
      length: prov('ai_estimate'),
    };
  });
  const openings = Array.from({ length: PlanLimits.openings }, (_, i) => ({
    ...v1.openings[0]!,
    id: `o${i}`,
    wall_id: `w${i * 2}`,
    swing: 'left' as const,
    side: 1 as const,
  }));
  const rooms = Array.from({ length: PlanLimits.rooms }, (_, i) => ({
    id: `r${i}`,
    level_id: `lvl${Math.floor(i / per(PlanLimits.rooms))}`,
    name: `Bedroom ${i}`,
    type: 'bedroom' as const,
    anchor: { x_mm: 12_345, y_mm: 6_789 },
    finishes: null,
  }));
  const columns = Array.from({ length: PlanLimits.columns }, (_, i) => ({
    id: `c${i}`,
    level_id: `lvl${i % L}`,
    x_mm: 4_500,
    y_mm: 9_000,
    width_mm: 230,
    depth_mm: 450,
    provenance: prov(),
  }));
  const stairs = Array.from({ length: PlanLimits.stairs }, (_, i) => ({
    ...v2().stairs[0]!,
    id: `s${i}`,
    from_level_id: `lvl${i % (L - 1)}`,
    to_level_id: `lvl${(i % (L - 1)) + 1}`,
  }));
  const voids = Array.from({ length: PlanLimits.voids }, (_, i) => ({
    id: `v${i}`,
    level_id: `lvl${i % L}`,
    kind: 'cutout' as const,
    outline: Array.from({ length: 64 }, (_, k) => ({
      x_mm: 10_000 + k * 31,
      y_mm: 12_000 - k * 17,
    })),
    stair_id: null,
    provenance: prov(),
  }));
  const furn = Array.from({ length: PlanLimits.furniture }, (_, i) => ({
    ...furniture(`f${i}`, `lvl${i % L}`),
    item: {
      kind: 'catalogue' as const,
      ref: `cat-${100_000 + i}`,
      variant_ref: 'teak-3-seat',
      label: 'Three-seat sofa, teak',
    },
    layer_id: 'ly-u0',
  }));
  const annotations = Array.from({ length: PlanLimits.annotations }, (_, i) => ({
    id: `a${i}`,
    level_id: `lvl${i % L}`,
    kind: 'room_note' as const,
    at: { x_mm: 3_210, y_mm: 4_560 },
    text: 'Keep the window sill at 900 mm for the desk.',
    target_id: `r${i}`,
    rotation_deg: 0,
    size: 'medium' as const,
    layer_id: null,
  }));
  const dimensions = Array.from({ length: PlanLimits.dimensions }, (_, i) => {
    const l = i % L;
    return {
      id: `d${i}`,
      level_id: `lvl${l}`,
      kind: 'aligned' as const,
      a: { type: 'node' as const, node_id: `n${l * nodesPerLevel + (i % 300)}` },
      b: { type: 'node' as const, node_id: `n${l * nodesPerLevel + (i % 300) + 1}` },
      offset_mm: -600,
      layer_id: null,
    };
  });
  const layers = [
    ...systemLayers,
    ...Array.from({ length: PlanLimits.layers - systemLayers.length }, (_, i) => ({
      id: `ly-u${i}`,
      name: `Layer ${i}`,
      kind: 'user' as const,
      system_key: null,
      visible: true,
      locked: false,
    })),
  ];
  const outline = Array.from({ length: 64 }, (_, k) => ({ x_mm: k * 140, y_mm: (k % 2) * 50 }));
  return {
    ...v2(),
    plot: {
      width: len(18_000),
      depth: len(24_000),
      outline,
      road_sides: ['top' as const, 'left' as const],
      rule_set_id: 'in-ka-bbmp-2023',
    },
    levels,
    nodes,
    walls,
    openings,
    rooms,
    columns,
    stairs,
    voids,
    furniture: furn,
    annotations,
    dimensions,
    layers,
    brief: {
      home: 'independent_house' as const,
      plot_width_mm: 18_000,
      plot_depth_mm: 24_000,
      facing: 'east' as const,
      bedrooms: 4,
      bathrooms: 4,
      kitchen: 'open' as const,
      extras: ['pooja' as const, 'study' as const],
      priorities: ['elders' as const],
      vastu: true,
      budget: 'comfort' as const,
    },
    reviews: Array.from({ length: 20 }, (_, i) => ({
      step: 'professionally_reviewed' as const,
      by_user_id: null,
      by_name: 'A. Architect',
      at: '2026-11-07T10:00:00.000Z',
      version: i + 1,
      note: null,
    })),
  };
}

describe('DS-014 wall kinds and columns (0.59.0)', () => {
  it('accepts the four wall kinds in plan-2 and only exterior and interior in plan-1', () => {
    for (const kind of ['exterior', 'interior', 'partition', 'glass']) {
      const p = v2();
      expect(PlanScene.safeParse({ ...p, walls: [{ ...p.walls[0], kind }] }).success).toBe(true);
    }
    expect(
      PlanScene.safeParse({ ...v2(), walls: [{ ...v2().walls[0], kind: 'curtain' }] }).success,
    ).toBe(false);
    expect(
      PlanSceneV1.safeParse({ ...v1, walls: [{ ...v1.walls[0], kind: 'partition' }] }).success,
    ).toBe(false);
  });

  it('takes an optional column rotation, so documents written before 0.59.0 parse unchanged', () => {
    const p = v2();
    const parsed = PlanScene.parse(p);
    expect(parsed.columns[0]!.rotation_deg).toBeUndefined();
    expect(parsed).toEqual(p);
    const turned = PlanScene.parse({ ...p, columns: [{ ...p.columns[0], rotation_deg: 30 }] });
    expect(turned.columns[0]!.rotation_deg).toBe(30);
    fails((x) => ({ ...x, columns: [{ ...x.columns[0], rotation_deg: 360 }] }), /360|less than/);
    fails((x) => ({ ...x, columns: [{ ...x.columns[0], width_mm: 99 }] }), /100|greater/);
    // An empty columns list is still required in plan-2 and absent in plan-1.
    expect(PlanScene.parse({ ...p, columns: [] }).columns).toEqual([]);
    expect(PlanSceneV1.safeParse(v1).success).toBe(true);
  });

  it('includes column ids in the duplicate-id check', () => {
    fails((x) => ({ ...x, columns: [{ ...x.columns[0], id: 'w1' }] }), /Duplicate id w1/);
  });
});

describe('size at the plan-2 limits (DS-006 sub-task 16)', () => {
  it('parses, and its JSON size is recorded', () => {
    const plan = planAtLimits();
    const res = PlanScene.safeParse(plan);
    expect(
      res.success
        ? 'ok'
        : res.error.issues
            .slice(0, 3)
            .map((i) => i.message)
            .join(' | '),
    ).toBe('ok');
    const json = JSON.stringify(plan);
    const bytes = Buffer.byteLength(json);
    // Measured 7 Nov 2026 (DS-006, D-DS-019): 985,460 bytes (all ASCII, so characters equal
    // bytes). The band catches a change in the shapes or limits that moves the size.
    expect(bytes).toBe(json.length);
    expect(bytes).toBeGreaterThan(900_000);
    expect(bytes).toBeLessThan(1_300_000);
  });
});

describe('DS-018 plot site (0.62.0)', () => {
  const edge = () => ({ length: prov(), class_override: null });
  const rect = (w: number, d: number) => [
    { x_mm: 0, y_mm: 0 },
    { x_mm: w, y_mm: 0 },
    { x_mm: w, y_mm: d },
    { x_mm: 0, y_mm: d },
  ];
  const site = (plot = rect(9_000, 12_000)) => ({
    plot,
    edges: plot.map(edge),
    road_edges: [{ edge_index: 0, road_width_mm: len(9_000) }],
    entrance_edge: 0,
    rule_set: {
      kind: 'custom' as const,
      setbacks_mm: { front: 3_000, rear: 1_500, side: 1_000 },
      ground_coverage_pct: 60,
      far: 1.8,
      max_height_mm: 12_000,
      max_floors: null,
    },
  });

  it('accepts a rectangle and an L-shaped plot, and plan-2 with or without a site', () => {
    expect(PlanSite.safeParse(site()).success).toBe(true);
    const L = [
      { x_mm: 0, y_mm: 0 },
      { x_mm: 12_000, y_mm: 0 },
      { x_mm: 12_000, y_mm: 6_000 },
      { x_mm: 6_000, y_mm: 6_000 },
      { x_mm: 6_000, y_mm: 12_000 },
      { x_mm: 0, y_mm: 12_000 },
    ];
    expect(PlanSite.safeParse(site(L)).success).toBe(true);
    expect(PlanScene.safeParse(v2()).success).toBe(true);
    expect(PlanScene.safeParse({ ...v2(), site: site() }).success).toBe(true);
    expect(PlanScene.safeParse({ ...v2(), site: null }).success).toBe(true);
  });

  it('rejects a self-crossing outline and the wrong winding', () => {
    const bow = [
      { x_mm: 0, y_mm: 0 },
      { x_mm: 9_000, y_mm: 9_000 },
      { x_mm: 9_000, y_mm: 0 },
      { x_mm: 0, y_mm: 9_000 },
    ];
    expect(isSimpleRing(bow)).toBe(false);
    expect(PlanSite.safeParse(site(bow)).success).toBe(false);
    expect(PlanSite.safeParse(site([...rect(9_000, 9_000)].reverse())).success).toBe(false);
  });

  it('bounds corners, edges, road indices and the entrance', () => {
    const many = Array.from({ length: 13 }, (_, i) => ({
      x_mm: Math.round(10_000 * Math.cos((i / 13) * 2 * Math.PI)),
      y_mm: Math.round(10_000 * Math.sin((i / 13) * 2 * Math.PI)),
    }));
    expect(PlanSite.safeParse(site(many)).success).toBe(false);
    const s = site();
    expect(PlanSite.safeParse({ ...s, edges: s.edges.slice(1) }).success).toBe(false);
    expect(
      PlanSite.safeParse({ ...s, road_edges: [{ edge_index: 4, road_width_mm: len(9_000) }] })
        .success,
    ).toBe(false);
    expect(
      PlanSite.safeParse({
        ...s,
        road_edges: [
          { edge_index: 1, road_width_mm: len(9_000) },
          { edge_index: 1, road_width_mm: len(6_000) },
        ],
      }).success,
    ).toBe(false);
    expect(PlanSite.safeParse({ ...s, entrance_edge: 7 }).success).toBe(false);
    expect(PlanSite.safeParse({ ...s, road_edges: [] }).success).toBe(true);
  });

  it('bounds the numbers a person types', () => {
    const s = site();
    const custom = s.rule_set;
    const bad = (patch: object) =>
      PlanSite.safeParse({ ...s, rule_set: { ...custom, ...patch } }).success;
    expect(bad({ setbacks_mm: { front: 50_001, rear: 0, side: 0 } })).toBe(false);
    expect(bad({ ground_coverage_pct: 101 })).toBe(false);
    expect(bad({ far: 10.5 })).toBe(false);
    expect(bad({ far: null, ground_coverage_pct: null, max_height_mm: null })).toBe(true);
    expect(
      PlanSite.safeParse({ ...s, rule_set: { kind: 'city', id: 'gurugram', version: 'x' } })
        .success,
    ).toBe(true);
  });

  it('GeneratePlanRequest takes an optional site', () => {
    const brief = {
      home: 'independent_house',
      plot_width_mm: 9_000,
      plot_depth_mm: 12_000,
      facing: null,
      bedrooms: 2,
      bathrooms: 2,
      kitchen: 'closed',
      extras: [],
      priorities: [],
      vastu: false,
      budget: 'unknown',
    };
    expect(GeneratePlanRequest.safeParse({ brief }).success).toBe(true);
    expect(GeneratePlanRequest.safeParse({ brief, site: site() }).success).toBe(true);
    expect(
      GeneratePlanRequest.safeParse({ brief, site: { ...site(), entrance_edge: 9 } }).success,
    ).toBe(false);
  });
});

describe('DS-019 generator v2 fields (0.63.0)', () => {
  const brief = {
    home: 'apartment',
    plot_width_mm: 9_000,
    plot_depth_mm: 12_000,
    facing: null,
    bedrooms: 2,
    bathrooms: 2,
    kitchen: 'closed',
    extras: [],
    priorities: [],
    vastu: false,
    budget: 'unknown',
  };
  const scene = PlanScene.parse(v2());

  it('GeneratePlanRequest takes an optional engine, v1 or v2 only', () => {
    expect(GeneratePlanRequest.safeParse({ brief, engine: 'v2' }).success).toBe(true);
    expect(GeneratePlanRequest.safeParse({ brief, engine: 'v1' }).success).toBe(true);
    expect(GeneratePlanRequest.safeParse({ brief, engine: 'v3' }).success).toBe(false);
    expect(GeneratePlanRequest.safeParse({ brief }).success).toBe(true);
  });

  it('BF-192 (0.83.0): Vastu mode on the brief, the vastu component, conflicts and summary', () => {
    expect(PlanBrief.safeParse({ ...brief, vastu: true, vastu_mode: 'practical' }).success).toBe(
      true,
    );
    expect(PlanBrief.safeParse({ ...brief, vastu: true, vastu_mode: 'unknown' }).success).toBe(
      false,
    );
    const conflict = {
      rule_id: 'VR-ROOM-07',
      wanted: 'Pooja room in the north-east',
      kept: 'it in the east',
      reason_code: 'hard_check:RM-02',
      reason_text:
        'a layout with it in the north-east would leave a room below the smallest allowed size',
      text: 'Pooja room in the north-east. We kept it in the east because a layout with it in the north-east would leave a room below the smallest allowed size.',
      alternatives: [
        {
          label: 'Move the pooja room to the north-east',
          cost: 'the living room gets 8 sq ft smaller',
        },
      ],
    };
    const v = {
      key: 'A',
      title: 'x',
      scene,
      findings: [],
      engine: 'v2',
      score: 80,
      components: Array.from({ length: 10 }, (_, i) => ({
        key: i === 9 ? 'vastu' : 'daylight',
        label: 'x',
        value: 50,
        weight: 10,
      })),
      vastu: {
        met: 2,
        of: 3,
        items: [],
        note: 'A preference, not a building rule.',
        label: 'Alternative suggested',
        mode: 'follow',
      },
      vastu_conflicts: [conflict],
      vastu_summary: 'Kitchen in the south-east. Pooja room is in the east, not the north-east.',
    };
    expect(PlanVariant.safeParse(v).success).toBe(true);
    for (const reason_code of ['lock:lk1', 'size_loss', 'no_space'])
      expect(
        PlanVariant.safeParse({ ...v, vastu_conflicts: [{ ...conflict, reason_code }] }).success,
      ).toBe(true);
    expect(
      PlanVariant.safeParse({ ...v, vastu_conflicts: [{ ...conflict, reason_code: 'because' }] })
        .success,
    ).toBe(false);
    expect(PlanVariant.safeParse({ ...v, vastu_conflicts: Array(4).fill(conflict) }).success).toBe(
      false,
    );
    expect(
      PlanVariant.safeParse({
        ...v,
        vastu_conflicts: [{ ...conflict, alternatives: Array(3).fill(conflict.alternatives[0]) }],
      }).success,
    ).toBe(false);
    expect(
      PlanVariant.safeParse({ ...v, components: [...v.components, v.components[0]] }).success,
    ).toBe(false);
    expect(PlanVariant.safeParse({ ...v, vastu: { ...v.vastu, mode: 'off' } }).success).toBe(false);
  });

  it('a v1 variant (no score fields) still parses', () => {
    expect(PlanVariant.safeParse({ key: 'A', title: 'x', scene, findings: [] }).success).toBe(true);
  });

  it('a v2 variant carries score, components, reasons and a separate Vastu score', () => {
    const v = {
      key: 'A',
      title: 'Living at the entrance',
      scene,
      findings: [],
      engine: 'v2',
      score: 86,
      components: [
        { key: 'daylight', label: 'Outside walls for daylight', value: 100, weight: 20 },
      ],
      reasons: [
        { tone: 'good', text: 'All 2 bedrooms have an outside wall' },
        { tone: 'bad', text: 'The kitchen does not touch the dining area' },
      ],
      vastu: {
        met: 2,
        of: 3,
        items: [
          { id: 'PL-VASTU-01', text: 'Kitchen in the south-east', met: true, room: 'Kitchen' },
        ],
        note: 'A preference, not a building rule.',
      },
    };
    expect(PlanVariant.safeParse(v).success).toBe(true);
    expect(PlanVariant.safeParse({ ...v, vastu: null }).success).toBe(true);
    // BF-191 (0.75.0): more than three items, a label, a status per item, north source, assumed.
    const item = {
      id: 'VR-ROOM-05',
      text: 'Kitchen in the south-east',
      met: false,
      room: 'Kitchen',
    };
    const wide = {
      ...v.vastu,
      met: 4,
      of: 5,
      items: Array.from({ length: 5 }, () => ({ ...item, status: 'partly_matches' })),
      label: 'Mostly aligned',
      north_source: 'from_facing',
      assumed: true,
    };
    expect(PlanVariant.safeParse({ ...v, vastu: wide }).success).toBe(true);
    expect(PlanVariant.safeParse({ ...v, vastu: { ...wide, label: '100% Vastu' } }).success).toBe(
      false,
    );
    expect(
      PlanVariant.safeParse({ ...v, vastu: { ...wide, items: [{ ...item, status: 'compliant' }] } })
        .success,
    ).toBe(false);
    expect(PlanVariant.safeParse({ ...v, vastu: { ...wide, north_source: 'model' } }).success).toBe(
      false,
    );
    expect(
      PlanVariant.safeParse({ ...v, vastu: { ...wide, items: Array(51).fill(item) } }).success,
    ).toBe(false);
    expect(PlanVariant.safeParse({ ...v, score: 101 }).success).toBe(false);
    expect(PlanVariant.safeParse({ ...v, score: 80.5 }).success).toBe(false);
    expect(
      PlanVariant.safeParse({ ...v, components: [{ ...v.components[0], key: 'beauty' }] }).success,
    ).toBe(false);
    // BF-191 (0.75.0) widened the cap of three to 50 (the Vastu engine v2 may read more rules).
    expect(PlanVariant.safeParse({ ...v, vastu: { ...v.vastu, met: 4 } }).success).toBe(true);
    expect(PlanVariant.safeParse({ ...v, vastu: { ...v.vastu, met: 51 } }).success).toBe(false);
  });

  it('GeneratePlanResult takes optional problems', () => {
    expect(GeneratePlanResult.safeParse({ variants: [], refused: null }).success).toBe(true);
    expect(
      GeneratePlanResult.safeParse({
        variants: [],
        refused: null,
        problems: ['Layout C (side corridor) did not fit this plot with every room reachable.'],
      }).success,
    ).toBe(true);
  });
});

describe('DS-021 multi-floor brief (0.64.0)', () => {
  const base = {
    home: 'independent_house',
    plot_width_mm: 9_000,
    plot_depth_mm: 15_000,
    facing: null,
    bedrooms: 4,
    bathrooms: 4,
    kitchen: 'closed',
    extras: [],
    priorities: [],
    vastu: false,
    budget: 'unknown',
  } as const;
  const floor = (bedrooms: number, bathrooms: number, kitchen: 'closed' | 'open' | 'none') => ({
    bedrooms,
    bathrooms,
    kitchen,
    extras: [],
  });
  const ok = (b: object) => PlanBrief.safeParse(b).success;
  const messages = (b: object) => {
    const r = PlanBrief.safeParse(b);
    return r.success ? [] : r.error.issues.map((i) => i.message);
  };

  it('a brief without floors keeps its PS-1 shape and meaning', () => {
    expect(ok(base)).toBe(true);
    expect(PlanBrief.parse(base)).toEqual(base);
    expect(ok({ ...base, stair: 'internal' })).toBe(false);
    expect(ok({ ...base, kind: 'duplex' })).toBe(false);
    expect(ok({ ...base, kind: 'single' })).toBe(true);
  });

  it('accepts a G+1 with two kitchens, a G+2, and a duplex with one kitchen', () => {
    const gPlus1 = {
      ...base,
      kind: 'g_plus',
      stair: 'either',
      floors: [floor(2, 2, 'closed'), floor(2, 2, 'open')],
    };
    expect(ok(gPlus1)).toBe(true);
    expect(ok({ ...gPlus1, floors: [...gPlus1.floors, floor(1, 1, 'none')] })).toBe(true);
    expect(
      ok({
        ...base,
        kind: 'duplex',
        stair: 'internal',
        floors: [floor(1, 1, 'closed'), floor(2, 2, 'none')],
      }),
    ).toBe(true);
    // kind absent with two floors reads as a G+1.
    expect(ok({ ...base, floors: [floor(2, 2, 'closed'), floor(2, 1, 'none')] })).toBe(true);
  });

  it('refuses four floors with the plain message', () => {
    const four = {
      ...base,
      floors: [
        floor(1, 1, 'closed'),
        floor(1, 1, 'none'),
        floor(1, 1, 'none'),
        floor(1, 1, 'none'),
      ],
    };
    expect(ok(four)).toBe(false);
    expect(messages(four)).toContain(PLAN_FLOOR_LIMIT_MESSAGE);
    expect(PLAN_MAX_FLOORS).toBe(3);
  });

  it('a duplex needs exactly two floors, one kitchen and an internal stair', () => {
    const two = { ...base, kind: 'duplex', floors: [floor(1, 1, 'closed'), floor(2, 2, 'open')] };
    expect(messages(two)).toContain(PLAN_DUPLEX_KITCHEN_MESSAGE);
    expect(ok({ ...two, floors: [floor(1, 1, 'none'), floor(2, 2, 'none')] })).toBe(false);
    expect(
      ok({ ...two, floors: [floor(1, 1, 'closed'), floor(1, 1, 'none'), floor(1, 1, 'none')] }),
    ).toBe(false);
    expect(
      ok({ ...two, stair: 'external', floors: [floor(1, 1, 'closed'), floor(2, 2, 'none')] }),
    ).toBe(false);
  });

  it('a G+1 needs a ground-floor kitchen, a bedroom and a bathroom somewhere', () => {
    expect(
      ok({ ...base, kind: 'g_plus', floors: [floor(1, 1, 'none'), floor(2, 2, 'closed')] }),
    ).toBe(false);
    expect(
      ok({ ...base, kind: 'g_plus', floors: [floor(0, 1, 'closed'), floor(0, 1, 'none')] }),
    ).toBe(false);
    expect(
      ok({ ...base, kind: 'g_plus', floors: [floor(1, 0, 'closed'), floor(1, 0, 'none')] }),
    ).toBe(false);
    expect(ok({ ...base, kind: 'g_plus', floors: [floor(2, 2, 'closed')] })).toBe(false);
  });

  it('per-floor limits follow the brief: up to 4 bedrooms and bathrooms, 6 extras, a short label', () => {
    const f = floor(2, 2, 'closed');
    expect(ok({ ...base, floors: [{ ...f, bedrooms: 5 }, floor(1, 1, 'none')] })).toBe(false);
    expect(ok({ ...base, floors: [{ ...f, label: 'Parents' }, floor(1, 1, 'none')] })).toBe(true);
    expect(ok({ ...base, floors: [{ ...f, label: 'x'.repeat(41) }, floor(1, 1, 'none')] })).toBe(
      false,
    );
    expect(ok({ ...base, floors: [{ ...f, living: false }, floor(1, 1, 'none')] })).toBe(false);
    expect(ok({ ...base, floors: [f, { ...floor(1, 1, 'none'), living: true }] })).toBe(true);
    expect(ok({ ...base, floors: [{ ...f, extras: ['gym'] }, floor(1, 1, 'none')] })).toBe(false);
  });

  it('variants carry whole-home components and info reasons', () => {
    expect(
      PlanScoreComponent.safeParse({
        key: 'wet_stacking',
        label: 'Wet rooms stacked',
        value: 80,
        weight: 15,
      }).success,
    ).toBe(true);
    expect(
      PlanScoreComponent.safeParse({ key: 'stair_position', label: 'x', value: 80, weight: 10 })
        .success,
    ).toBe(true);
    expect(
      PlanScoreComponent.safeParse({ key: 'floor_circulation', label: 'x', value: 80, weight: 5 })
        .success,
    ).toBe(true);
    expect(
      PlanScoreReason.safeParse({
        tone: 'info',
        text: 'Walls above are not checked for structure.',
      }).success,
    ).toBe(true);
    expect(PlanScoreReason.safeParse({ tone: 'maybe', text: 'x' }).success).toBe(false);
  });
});

describe('DS-051 home kinds and Vastu preference choices (additive)', () => {
  const brief = {
    home: 'apartment',
    plot_width_mm: 9_000,
    plot_depth_mm: 12_000,
    facing: 'east',
    bedrooms: 2,
    bathrooms: 2,
    kitchen: 'closed',
    extras: [],
    priorities: [],
    vastu: true,
    budget: 'unknown',
  };

  it('takes row_house and villa, and older briefs read unchanged', () => {
    for (const home of ['apartment', 'independent_house', 'row_house', 'villa'])
      expect(PlanBrief.safeParse({ ...brief, home }).success, home).toBe(true);
    expect(PlanBrief.parse(brief)).toEqual(brief);
  });

  it('refuses an unknown home kind with a plain message', () => {
    const r = PlanBrief.safeParse({ ...brief, home: 'castle' });
    expect(r.success).toBe(false);
    if (!r.success) expect(r.error.issues[0]!.message).toBe(HOME_KIND_MESSAGE);
  });

  it('takes an optional list of Vastu preference ids, and refuses other strings', () => {
    expect(PlanBrief.safeParse({ ...brief, vastu_preferences: [] }).success).toBe(true);
    expect(
      PlanBrief.safeParse({ ...brief, vastu_preferences: ['PL-VASTU-01', 'PL-VASTU-03'] }).success,
    ).toBe(true);
    expect(PlanBrief.safeParse({ ...brief, vastu_preferences: ['kitchen'] }).success).toBe(false);
    // BF-191 (0.75.0): the Vastu engine v2 ids too; other shapes are still refused.
    expect(
      PlanBrief.safeParse({ ...brief, vastu_preferences: ['VR-ROOM-05', 'PL-VASTU-02'] }).success,
    ).toBe(true);
    for (const bad of ['VR-ROOM-5', 'VR-ROOMS-05', 'vr-room-05', 'VR-KITCHEN-01', 'PL-VASTU-1'])
      expect(PlanBrief.safeParse({ ...brief, vastu_preferences: [bad] }).success, bad).toBe(false);
    expect(
      PlanBrief.safeParse({ ...brief, vastu_preferences: Array(21).fill('PL-VASTU-01') }).success,
    ).toBe(false);
  });
});

describe('BF-043 generator stamp and cannot fit (0.77.0)', () => {
  it('planOrigin takes an optional generator stamp, strict', () => {
    const plan = v2();
    expect(PlanScene.safeParse(plan).success).toBe(true);
    const stamped = {
      ...plan,
      origin: {
        kind: 'generated',
        variant: 'v2:A',
        seed: 1,
        edited: false,
        generator: { engine: 'v2-mf', version: '2.1.0' },
      },
    };
    expect(PlanScene.safeParse(stamped).success).toBe(true);
    const bad = (generator: unknown) =>
      PlanScene.safeParse({ ...stamped, origin: { ...stamped.origin, generator } }).success;
    expect(bad({ engine: 'gpt', version: '2.1.0' })).toBe(false);
    expect(bad({ engine: 'v2', version: 'latest' })).toBe(false);
    expect(bad({ engine: 'v2', version: '2.1.0', model: 'x' })).toBe(false);
    expect(PlanGeneratorStamp.safeParse({ engine: 'v1', version: '2.1.0' }).success).toBe(true);
  });

  const cf = {
    cause: 'too_small',
    numbers: { need_mm2: 60_685_000, available_mm2: 26_070_000 },
    limit: { kind: 'coverage', value: 65, basis: 'guideline', source: 'National guidance' },
    relax_suggestions: [
      {
        kind: 'fewer_bedrooms',
        label: 'Ask for 2 bedrooms instead of 3.',
        brief_patch: { bedrooms: 2, bathrooms: 2 },
      },
      {
        kind: 'larger_plot',
        label: 'Choose a plot of at least about 164 m².',
        brief_patch: {},
        min_plot_m2: 164,
      },
    ],
  };

  it('PlanCannotFit takes every cause, numbers and relax suggestions; unknown keys refused', () => {
    expect(PlanCannotFit.safeParse(cf).success).toBe(true);
    for (const cause of [
      'too_small',
      'too_narrow',
      'rule_cap',
      'shape_unsupported',
      'stair_no_space',
      'too_long',
      'engine_error',
    ])
      expect(PlanCannotFit.safeParse({ ...cf, cause }).success).toBe(true);
    expect(PlanCannotFit.safeParse({ ...cf, cause: 'no_reason' }).success).toBe(false);
    expect(PlanCannotFit.safeParse({ ...cf, extra: 1 }).success).toBe(false);
    expect(PlanCannotFit.safeParse({ ...cf, numbers: { need_mm2: 'big' } }).success).toBe(false);
    expect(
      PlanCannotFit.safeParse({
        ...cf,
        relax_suggestions: [{ kind: 'fewer_bedrooms', label: 'x', brief_patch: { home: 'flat' } }],
      }).success,
    ).toBe(false);
  });

  it('GeneratePlanResult takes an optional cannot_fit', () => {
    expect(
      GeneratePlanResult.safeParse({ variants: [], refused: 'Does not fit.', cannot_fit: cf })
        .success,
    ).toBe(true);
    expect(
      GeneratePlanResult.safeParse({ variants: [], refused: null, cannot_fit: { cause: 'x' } })
        .success,
    ).toBe(false);
  });
});

describe('BF-044 parking and attached baths (0.80.0)', () => {
  const brief = {
    home: 'independent_house',
    plot_width_mm: 9_000,
    plot_depth_mm: 15_000,
    facing: 'north',
    bedrooms: 3,
    bathrooms: 2,
    kitchen: 'closed',
    extras: [],
    priorities: [],
    vastu: false,
    budget: 'unknown',
  } as const;

  it('takes parking_cars 0 to 2 and attached_baths within bathrooms and bedrooms', () => {
    expect(PlanBrief.safeParse(brief).success).toBe(true);
    for (const n of [0, 1, 2])
      expect(PlanBrief.safeParse({ ...brief, parking_cars: n }).success).toBe(true);
    expect(PlanBrief.safeParse({ ...brief, parking_cars: 3 }).success).toBe(false);
    expect(PlanBrief.safeParse({ ...brief, parking_cars: 1.5 }).success).toBe(false);
    expect(PlanBrief.safeParse({ ...brief, attached_baths: 2 }).success).toBe(true);
    expect(PlanBrief.safeParse({ ...brief, attached_baths: 0 }).success).toBe(true);
  });

  it('refuses more attached bathrooms than bathrooms or bedrooms, in plain words', () => {
    const over = PlanBrief.safeParse({ ...brief, attached_baths: 3 });
    expect(over.success).toBe(false);
    expect(over.error!.issues[0]!.message).toBe(PLAN_ATTACHED_OVER_BATHS_MESSAGE);
    const beds = PlanBrief.safeParse({ ...brief, bedrooms: 1, bathrooms: 2, attached_baths: 2 });
    expect(beds.success).toBe(false);
    expect(beds.error!.issues[0]!.message).toBe(PLAN_ATTACHED_OVER_BEDROOMS_MESSAGE);
  });

  it('allows parking on the ground floor only', () => {
    const floors = [
      { bedrooms: 2, bathrooms: 2, kitchen: 'closed', extras: [], parking_cars: 1 },
      { bedrooms: 2, bathrooms: 2, kitchen: 'none', extras: [], attached_baths: 1 },
    ];
    expect(PlanBrief.safeParse({ ...brief, floors }).success).toBe(true);
    const up = PlanBrief.safeParse({
      ...brief,
      floors: [floors[0], { ...floors[1], parking_cars: 1 }],
    });
    expect(up.success).toBe(false);
    expect(up.error!.issues[0]!.message).toBe(PLAN_PARKING_GROUND_ONLY_MESSAGE);
    const over = PlanBrief.safeParse({
      ...brief,
      floors: [floors[0], { ...floors[1], attached_baths: 3 }],
    });
    expect(over.success).toBe(false);
  });

  it('relax suggestions may change the cars and name a frontage', () => {
    const s = {
      kind: 'fewer_cars',
      label: 'Park one car instead of two.',
      brief_patch: { parking_cars: 1 },
    };
    expect(PlanRelaxSuggestion.safeParse(s).success).toBe(true);
    expect(
      PlanRelaxSuggestion.safeParse({
        kind: 'wider_plot',
        label: 'A plot about 9 m wide at the road.',
        brief_patch: {},
        min_frontage_mm: 9_000,
      }).success,
    ).toBe(true);
    expect(PlanRelaxSuggestion.safeParse({ ...s, brief_patch: { parking_cars: 3 } }).success).toBe(
      false,
    );
  });
});

describe('BF-090 generic furniture (0.89.0)', () => {
  const generic = (): PlanFurniture => ({
    ...furniture('fg1', 'l1'),
    item: { kind: 'generic', ref: 'bed_king', variant_ref: null, label: 'King-size bed' },
    category: 'bed',
    size: {
      width_mm: 1_800,
      depth_mm: 2_000,
      height_mm: 450,
      source: 'generic_standard',
      note: null,
    },
  });

  it('accepts a generic piece with a generic standard size', () => {
    const p = v2();
    const res = PlanScene.safeParse({ ...p, furniture: [...p.furniture, generic()] });
    expect(res.success ? 'ok' : res.error.issues.map((i) => i.message).join(' | ')).toBe('ok');
  });

  it('still accepts the older kinds and sources unchanged', () => {
    expect(PlanScene.safeParse(v2()).success).toBe(true);
  });

  it('refuses an unknown item kind and sizes outside 10 mm to 20,000 mm', () => {
    const p = v2();
    const bad = { ...generic(), item: { ...generic().item, kind: 'retail' } };
    expect(PlanScene.safeParse({ ...p, furniture: [bad] }).success).toBe(false);
    const tiny = { ...generic(), size: { ...generic().size, width_mm: 9 } };
    expect(PlanScene.safeParse({ ...p, furniture: [tiny] }).success).toBe(false);
    const huge = { ...generic(), size: { ...generic().size, depth_mm: 20_001 } };
    expect(PlanScene.safeParse({ ...p, furniture: [huge] }).success).toBe(false);
  });
});

describe('Scenario 2 W2.07 ceiling features', () => {
  const withFeatures = (features: unknown) => {
    const s = v2();
    return { ...s, rooms: s.rooms.map((r) => ({ ...r, ceiling_features: features })) };
  };
  const cove = { id: 'cove1', kind: 'cove', offset_mm: 300, depth_mm: 150, finish: null };

  it('a room without ceiling_features parses; ceiling_height_mm limits are unchanged', () => {
    expect(PlanScene.safeParse(v2()).success).toBe(true);
    const s = v2();
    const tall = { ...s, rooms: s.rooms.map((r) => ({ ...r, ceiling_height_mm: 6_001 })) };
    expect(PlanScene.safeParse(tall).success).toBe(false);
  });

  it('parses a cove and refuses a fifth feature, a bad kind and a duplicate id', () => {
    expect(PlanScene.safeParse(withFeatures([cove])).success).toBe(true);
    const five = [1, 2, 3, 4, 5].map((i) => ({ ...cove, id: `c${i}` }));
    expect(PlanScene.safeParse(withFeatures(five)).success).toBe(false);
    expect(PlanScene.safeParse(withFeatures([{ ...cove, kind: 'coffer' }])).success).toBe(false);
    const s = v2();
    const dup = { ...withFeatures([{ ...cove, id: s.rooms[0]!.id }]) };
    expect(PlanScene.safeParse(dup).success).toBe(false);
  });
});

describe('PlanScene.cabinet_runs (Scenario 2 W3.03)', () => {
  const run = (over: Record<string, unknown> = {}) => ({
    id: 'cab1',
    level_id: v2().levels[0]!.id,
    wall_id: 'gone',
    side: 'left',
    tier: 'base',
    start_mm: 0,
    length_mm: 600,
    modules: [{ id: 'cab1-m1', kind: 'base', width_mm: 600 }],
    carcass: 'bwp_ply',
    board_mm: 18,
    shutter_finish: null,
    hardware: 'standard',
    ...over,
  });

  it('is optional, and a run whose wall is missing is kept (an orphan is a finding)', () => {
    expect(PlanScene.safeParse(v2()).success).toBe(true);
    const res = PlanScene.safeParse({ ...v2(), cabinet_runs: [run()] });
    expect(res.success, JSON.stringify(res.error?.issues?.slice(0, 2))).toBe(true);
  });

  it('refuses a run on a missing level and an id used twice', () => {
    fails(
      (p) => ({ ...p, cabinet_runs: [run({ level_id: 'nope' })] }),
      /Cabinet run cab1 is on a missing level/,
    );
    fails(
      (p) => ({
        ...p,
        cabinet_runs: [
          run(),
          run({ id: 'cab2', modules: [{ id: 'cab1', kind: 'base', width_mm: 600 }] }),
        ],
      }),
      /Duplicate id cab1/,
    );
  });

  it('caps the runs a save may send at PlanLimits.cabinet_runs', () => {
    const runs = Array.from({ length: PlanLimits.cabinet_runs + 1 }, (_, i) =>
      run({ id: `c${i}`, modules: [] }),
    );
    expect(SaveCabinets.safeParse({ base_version: 1, runs }).success).toBe(false);
  });
});
