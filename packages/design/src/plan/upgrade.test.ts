import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  type Facing,
  type PlanAnnotation,
  type PlanDimension,
  type PlanFurniture,
  PlanScene,
  PlanSceneV1,
} from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import {
  analysePlan,
  applyPlanCommand,
  compassZone,
  createBlankPlan,
  downgradePlan,
  levelUnderlay,
  nextPlanId,
  normalisePlanProvenance,
  planDxf,
  planNorth,
  planQuantities,
  planSvg,
  provenance,
  statusLadder,
  upgradePlan,
  usesPlan2Parts,
  validatePlan,
  wallBoxes,
} from './index';

// DS-006: plan-1 to plan-2 and back, per-level engine, clean-up and trust fields.

const GOLDEN = join(__dirname, '__golden__');
const golden = readdirSync(GOLDEN)
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => ({
    name: f,
    data: JSON.parse(readFileSync(join(GOLDEN, f), 'utf8')) as {
      scene: unknown;
      svg: string;
      dxf: string;
      findings: unknown;
      quantities: unknown;
    },
  }));

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object') {
    Object.freeze(o);
    for (const v of Object.values(o)) deepFreeze(v);
  }
  return o;
}

const rect = (level_id?: string) =>
  ({
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 4_000,
    h_mm: 3_000,
    name: 'Bedroom',
    room_type: 'bedroom',
    ...(level_id ? { level_id } : {}),
  }) as const;

function twoLevels(): PlanScene {
  const p = createBlankPlan('Two storeys');
  return {
    ...p,
    levels: [
      ...p.levels,
      {
        id: 'l2',
        name: 'First floor',
        order: 1,
        elevation: { value_mm: 3_150, provenance: provenance('user', 3_150) },
        wall_height: { value_mm: 2_850, provenance: provenance('user', 2_850) },
        slab_mm: 150,
        underlay: null,
      },
    ],
  };
}

const sofa = (id: string, level_id = 'l1'): PlanFurniture => ({
  id,
  level_id,
  item: { kind: 'demo_template', ref: 'sofa-3', variant_ref: null, label: 'Sofa' },
  category: 'sofa',
  x_mm: 2_000,
  y_mm: 1_500,
  rotation_deg: 0,
  size: { width_mm: 2_000, depth_mm: 900, height_mm: 800, source: 'demo_template', note: null },
  elevation_mm: 0,
  front_access: 'seat',
  floor_layer: false,
  layer_id: null,
  locked: false,
});

const note = (id: string, target_id: string | null): PlanAnnotation => ({
  id,
  level_id: 'l1',
  kind: 'leader',
  at: { x_mm: 500, y_mm: 500 },
  text: 'Keep this',
  target_id,
  rotation_deg: 0,
  size: 'small',
  layer_id: null,
});

describe('upgradePlan and downgradePlan', () => {
  it('round-trips every golden plan-1 exactly, and the upgrade gives the same outputs', () => {
    expect(golden.length).toBeGreaterThanOrEqual(19);
    for (const g of golden) {
      const v1 = PlanSceneV1.parse(g.data.scene);
      const v2 = upgradePlan(v1);
      expect(PlanScene.safeParse(v2).success, g.name).toBe(true);
      expect(downgradePlan(v2), g.name).toEqual(v1);
      expect(usesPlan2Parts(v2)).toBe(false);
      expect(planSvg(v2, { title: true, status: 'Rule checked' }), g.name).toBe(g.data.svg);
      expect(planDxf(v2), g.name).toBe(g.data.dxf);
      expect(JSON.parse(JSON.stringify(validatePlan(v2))), g.name).toEqual(g.data.findings);
      expect(JSON.parse(JSON.stringify(planQuantities(v2))), g.name).toEqual(g.data.quantities);
    }
  });

  it('writes one ground-floor level, the system layers and no new parts', () => {
    const v1 = PlanSceneV1.parse(
      golden.find((g) => g.name === 'underlay-calibrated.json')!.data.scene,
    );
    const v2 = upgradePlan(v1);
    expect(v2.levels).toEqual([
      {
        id: 'l1',
        name: 'Ground floor',
        order: 0,
        elevation: { value_mm: 0, provenance: null },
        wall_height: null,
        slab_mm: null,
        underlay: v1.underlay,
      },
    ]);
    expect(v2.nodes.every((n) => n.level_id === 'l1')).toBe(true);
    expect(v2.layers.map((l) => l.id)).toEqual([
      'ly-walls',
      'ly-openings',
      'ly-rooms',
      'ly-stairs',
      'ly-furniture',
      'ly-annotations',
      'ly-dimensions',
      'ly-underlay',
    ]);
    expect(v2.layers.every((l) => l.visible && !l.locked && l.kind === 'system')).toBe(true);
    expect(v2.display_units).toBe('both');
    expect(v2.north).toBeNull();
    expect([v2.stairs, v2.voids, v2.furniture, v2.annotations, v2.dimensions, v2.columns]).toEqual([
      [],
      [],
      [],
      [],
      [],
      [],
    ]);
  });

  it('picks a free level id when a plan-1 already used l1', () => {
    const v1 = PlanSceneV1.parse(golden.find((g) => g.name === 'one-room.json')!.data.scene);
    const clash = { ...v1, nodes: v1.nodes.map((n, i) => (i === 0 ? { ...n, id: 'l1' } : n)) };
    clash.walls = clash.walls.map((w) => ({
      ...w,
      a: w.a === v1.nodes[0]!.id ? 'l1' : w.a,
      b: w.b === v1.nodes[0]!.id ? 'l1' : w.b,
    }));
    const v2 = upgradePlan(PlanSceneV1.parse(clash));
    expect(v2.levels[0]!.id).toBe('l1-2');
    expect(PlanScene.safeParse(v2).success).toBe(true);
    expect(downgradePlan(v2)).toEqual(clash);
  });

  it('is pure: idempotent on plan-2 and never changes its input', () => {
    const v1 = deepFreeze(PlanSceneV1.parse(golden[0]!.data.scene));
    const before = JSON.stringify(v1);
    const v2 = upgradePlan(v1);
    expect(JSON.stringify(v1)).toBe(before);
    expect(upgradePlan(v2)).toBe(v2);
    expect(upgradePlan(v1)).toEqual(v2);
    const frozen = deepFreeze(createBlankPlan('Frozen'));
    expect(() => downgradePlan(frozen)).not.toThrow();
    expect(() => upgradePlan(frozen)).not.toThrow();
  });

  it('refuses to downgrade any plan-2 part', () => {
    const base = applyPlanCommand(createBlankPlan('Parts'), rect());
    expect(downgradePlan(base)).not.toBeNull();
    const l = base.levels[0]!;
    const cases: [string, PlanScene][] = [
      ['two levels', twoLevels()],
      ['level name', { ...base, levels: [{ ...l, name: 'Stilt floor' }] }],
      [
        'elevation',
        {
          ...base,
          levels: [{ ...l, elevation: { value_mm: 450, provenance: provenance('user', 450) } }],
        },
      ],
      ['level height', { ...base, levels: [{ ...l, wall_height: base.wall_height }] }],
      ['slab', { ...base, levels: [{ ...l, slab_mm: 150 }] }],
      [
        'underlay page',
        {
          ...base,
          levels: [
            {
              ...l,
              underlay: {
                file_name: 'a.pdf',
                width_px: 10,
                height_px: 10,
                mm_per_px: 1,
                calibrated: false,
                opacity: 1,
                page: 2,
              },
            },
          ],
        },
      ],
      ['furniture', { ...base, furniture: [sofa('f1')] }],
      ['annotation', { ...base, annotations: [note('a1', null)] }],
      ['north', { ...base, north: { bearing_deg: 10, source: 'user', note: null } }],
      ['units', { ...base, display_units: 'metric' }],
      [
        'hidden layer',
        { ...base, layers: base.layers.map((x, i) => (i === 0 ? { ...x, visible: false } : x)) },
      ],
      [
        'user layer',
        {
          ...base,
          layers: [
            ...base.layers,
            {
              id: 'ly-mine',
              name: 'Mine',
              kind: 'user',
              system_key: null,
              visible: true,
              locked: false,
            },
          ],
        },
      ],
      [
        'glass wall',
        { ...base, walls: base.walls.map((w, i) => (i === 0 ? { ...w, kind: 'glass' } : w)) },
      ],
      [
        'finishes',
        {
          ...base,
          rooms: base.rooms.map((r) => ({
            ...r,
            finishes: { floor: 'marble-white', wall: null, ceiling: null },
          })),
        },
      ],
      [
        'column',
        {
          ...base,
          columns: [
            {
              id: 'c1',
              level_id: 'l1',
              x_mm: 0,
              y_mm: 0,
              width_mm: 230,
              depth_mm: 230,
              provenance: provenance('user', 230),
            },
          ],
        },
      ],
      [
        'plot outline',
        {
          ...base,
          plot: {
            width: base.wall_height,
            depth: base.wall_height,
            outline: null,
            road_sides: ['top'],
            rule_set_id: null,
          },
        },
      ],
    ];
    for (const [name, p] of cases) {
      expect(PlanScene.safeParse(p).success, name).toBe(true);
      expect(downgradePlan(p), name).toBeNull();
      expect(usesPlan2Parts(p), name).toBe(true);
    }
  });
});

describe('north (D-DS-015)', () => {
  const facings: Facing[] = ['north', 'east', 'south', 'west'];

  it('derives the bearing compassZone uses for each facing', () => {
    for (const facing of facings) {
      const n = planNorth({ north: null, facing })!;
      expect(n.source).toBe('from_facing');
      // North on the sheet (x right, y down) from the bearing, clockwise from the top.
      const rad = (n.bearing_deg * Math.PI) / 180;
      const nx = Math.round(Math.sin(rad));
      const ny = Math.round(-Math.cos(rad));
      for (const [u, v] of [
        [0.1, 0.1],
        [0.9, 0.1],
        [0.1, 0.9],
        [0.9, 0.9],
      ] as const) {
        const px = u - 0.5;
        const py = v - 0.5;
        const isNorth = px * nx + py * ny > 0;
        const isEast = px * -ny + py * nx > 0;
        const zone = isNorth ? (isEast ? 'ne' : 'nw') : isEast ? 'se' : 'sw';
        expect(compassZone(facing, u, v), `${facing} ${u},${v}`).toBe(zone);
      }
    }
    expect(planNorth({ north: null, facing: null })).toBeNull();
    expect(
      planNorth({ north: { bearing_deg: 12, source: 'drawing', note: null }, facing: 'east' }),
    ).toEqual({
      bearing_deg: 12,
      source: 'drawing',
    });
  });

  it('adds PL-NORTH-01 (info) only when a stored north and the facing disagree', () => {
    const p = { ...applyPlanCommand(createBlankPlan('N'), rect()), facing: 'east' as const };
    const north = (bearing_deg: number) => ({ bearing_deg, source: 'user' as const, note: null });
    const has = (x: PlanScene) => validatePlan(x).filter((f) => f.rule_id === 'PL-NORTH-01');
    expect(has(p)).toEqual([]);
    expect(has({ ...p, north: north(270) })).toEqual([]);
    expect(has({ ...p, north: north(270.8) })).toEqual([]);
    expect(has({ ...p, north: north(0.5), facing: 'north' })).toEqual([]);
    expect(has({ ...p, north: north(359.5), facing: 'north' })).toEqual([]);
    expect(has({ ...p, north: north(0), facing: null })).toEqual([]);
    const found = has({ ...p, north: north(0) });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatchObject({ severity: 'info', basis: 'geometric' });
  });
});

describe('levels in the engine', () => {
  it('analyses one level at a time: overlapping walls on two levels are not PL-GEO-02', () => {
    let p = applyPlanCommand(twoLevels(), rect());
    p = applyPlanCommand(p, rect('l2'));
    expect(PlanScene.safeParse(p).success).toBe(true);
    // The upper box did not snap to the ground floor's nodes.
    expect(p.nodes.filter((n) => n.level_id === 'l1')).toHaveLength(4);
    expect(p.nodes.filter((n) => n.level_id === 'l2')).toHaveLength(4);
    expect(p.walls).toHaveLength(8);
    const findings = validatePlan(p);
    expect(findings.some((f) => f.rule_id === 'PL-GEO-02')).toBe(false);
    expect(findings.some((f) => f.rule_id === 'PL-GEO-01')).toBe(false);
    expect(analysePlan(p).rooms).toHaveLength(1);
    expect(analysePlan(p, 'l2').rooms).toHaveLength(1);
    expect(analysePlan(p, 'l2').rooms[0]!.room.level_id).toBe('l2');
    // DS-015: reachability is worked out across levels from the lowest level's entrance, so "No
    // door to the outside yet" is said once, on the ground floor (it was once per level).
    const perRoom = findings.filter((f) => f.rule_id === 'PL-GEO-04');
    expect(perRoom.length).toBe(1);
    expect(perRoom[0]!.level_id).toBe('l1');
    // The upper level uses its own height in 3D and quantities.
    const h2 = wallBoxes(p, undefined, 'l2').filter((b) => b.kind === 'wall');
    expect(Math.max(...h2.map((b) => b.height))).toBe(2_850);
    const h1 = wallBoxes(p).filter((b) => b.kind === 'wall');
    expect(Math.max(...h1.map((b) => b.height))).toBe(3_000);
    expect(planQuantities(p, undefined, 'l2').find((q) => q.id === 'masonry')!.formula).toContain(
      '2850',
    );
    expect(statusLadder(p, findings, null).length).toBe(7);
  });

  it('sets and calibrates the underlay of one level only', () => {
    let p = applyPlanCommand(twoLevels(), rect());
    p = applyPlanCommand(p, rect('l2'));
    p = applyPlanCommand(p, {
      type: 'set_underlay',
      level_id: 'l2',
      underlay: {
        file_name: 'first.png',
        width_px: 100,
        height_px: 100,
        mm_per_px: 10,
        calibrated: false,
        opacity: 0.5,
      },
    });
    expect(levelUnderlay(p)).toBeNull();
    expect(levelUnderlay(p, 'l2')!.file_name).toBe('first.png');
    const scaled = applyPlanCommand(p, { type: 'calibrate_underlay', factor: 2, level_id: 'l2' });
    expect(scaled.nodes.filter((n) => n.level_id === 'l1')).toEqual(
      p.nodes.filter((n) => n.level_id === 'l1'),
    );
    expect(Math.max(...scaled.nodes.filter((n) => n.level_id === 'l2').map((n) => n.x_mm))).toBe(
      8_000,
    );
    expect(() =>
      applyPlanCommand(p, { type: 'calibrate_underlay', factor: 2, level_id: 'l1' }),
    ).toThrow();
    expect(() => applyPlanCommand(p, rect('l9'))).toThrow(/No level l9/);
  });

  it('nextPlanId looks at every array', () => {
    const p = { ...createBlankPlan('Ids'), furniture: [sofa('f1')] };
    expect(nextPlanId(p, 'f')).toBe('f2');
    expect(nextPlanId(p, 'l')).toBe('l2');
  });
});

describe('edits keep the new parts and clean up references (sub-task 14)', () => {
  const dim = (id: string, nodeA: string, nodeB: string): PlanDimension => ({
    id,
    level_id: 'l1',
    kind: 'aligned',
    a: { type: 'node', node_id: nodeA },
    b: { type: 'node', node_id: nodeB },
    offset_mm: -500,
    layer_id: null,
  });

  it('an edit keeps furniture and annotations untouched', () => {
    const base = applyPlanCommand(createBlankPlan('Keep'), rect());
    const p = { ...base, furniture: [sofa('f1')], annotations: [note('a1', base.rooms[0]!.id)] };
    const moved = applyPlanCommand(p, {
      type: 'move_node',
      id: p.nodes[0]!.id,
      x_mm: -200,
      y_mm: 0,
    });
    expect(moved.furniture).toBe(p.furniture);
    // DS-029 (D-DS-083): a note attached to the room moves with its centre; a free note stays.
    expect(moved.annotations[0]!.at).not.toEqual(p.annotations[0]!.at);
    expect(moved.layers).toBe(p.layers);
    expect(PlanScene.safeParse(moved).success).toBe(true);
    const free = { ...p, annotations: [{ ...note('a1', base.rooms[0]!.id), target_id: null }] };
    const moved2 = applyPlanCommand(free, {
      type: 'move_node',
      id: p.nodes[0]!.id,
      x_mm: -200,
      y_mm: 0,
    });
    expect(moved2.annotations).toBe(free.annotations);
  });

  it('removing a wall turns anchors on its dropped nodes into points and clears its notes', () => {
    let p = applyPlanCommand(createBlankPlan('Clean'), {
      type: 'add_wall',
      a: { x: 0, y: 0 },
      b: { x: 3_000, y: 0 },
    });
    p = applyPlanCommand(p, { type: 'add_wall', a: { x: 3_000, y: 0 }, b: { x: 3_000, y: 2_000 } });
    const [w1, w2] = p.walls;
    const n1 = p.nodes.find((n) => n.id === w1!.a)!;
    const shared = w1!.b;
    p = {
      ...p,
      dimensions: [dim('d1', n1.id, shared)],
      annotations: [note('a1', w1!.id), note('a2', w2!.id)],
    };
    expect(PlanScene.safeParse(p).success).toBe(true);
    const after = applyPlanCommand(p, { type: 'remove_wall', id: w1!.id });
    expect(PlanScene.safeParse(after).success).toBe(true);
    // n1 was used only by w1 and is gone; the shared node stays on w2.
    expect(after.dimensions[0]!.a).toEqual({ type: 'point', x_mm: n1.x_mm, y_mm: n1.y_mm });
    expect(after.dimensions[0]!.b).toEqual({ type: 'node', node_id: shared });
    expect(after.annotations.find((a) => a.id === 'a1')!.target_id).toBeNull();
    expect(after.annotations.find((a) => a.id === 'a2')!.target_id).toBe(w2!.id);
  });

  it('removing a room or an opening clears notes that pointed at it', () => {
    let p = applyPlanCommand(createBlankPlan('Clean'), rect());
    p = applyPlanCommand(p, {
      type: 'add_opening',
      opening: {
        wall_id: p.walls[0]!.id,
        kind: 'door',
        offset_mm: 2_000,
        width_mm: 900,
        height_mm: 2_100,
        sill_mm: 0,
        swing: 'left',
        side: 1,
      },
    });
    const room = p.rooms[0]!.id;
    const door = p.openings[0]!.id;
    p = { ...p, annotations: [note('a1', room), note('a2', door)] };
    const noRoom = applyPlanCommand(p, { type: 'remove_room', id: room });
    expect(noRoom.annotations.map((a) => a.target_id)).toEqual([null, door]);
    const noDoor = applyPlanCommand(p, { type: 'remove_opening', id: door });
    expect(noDoor.annotations.map((a) => a.target_id)).toEqual([room, null]);
    expect(PlanScene.safeParse(noRoom).success && PlanScene.safeParse(noDoor).success).toBe(true);
  });
});

describe('server-owned trust fields (ADR 0008)', () => {
  it('downgrades site_verified on levels, columns, voids, furniture and north without a review', () => {
    const sv = { ...provenance('site_verified', 3_150) };
    const p: PlanScene = {
      ...twoLevels(),
      levels: twoLevels().levels.map((l) =>
        l.id === 'l2'
          ? {
              ...l,
              elevation: { value_mm: 3_150, provenance: sv },
              wall_height: { value_mm: 2_850, provenance: sv },
            }
          : l,
      ),
      columns: [
        {
          id: 'c1',
          level_id: 'l1',
          x_mm: 0,
          y_mm: 0,
          width_mm: 230,
          depth_mm: 230,
          provenance: sv,
        },
      ],
      voids: [
        {
          id: 'v1',
          level_id: 'l2',
          kind: 'double_height',
          outline: [
            { x_mm: 0, y_mm: 0 },
            { x_mm: 2_000, y_mm: 0 },
            { x_mm: 2_000, y_mm: 2_000 },
          ],
          stair_id: null,
          provenance: sv,
        },
      ],
      furniture: [{ ...sofa('f1'), size: { ...sofa('f1').size, source: 'site_verified' } }],
      north: { bearing_deg: 270, source: 'site_verified', note: null },
    };
    const fixed = normalisePlanProvenance(p, 1);
    const l2 = fixed.levels.find((l) => l.id === 'l2')!;
    expect(l2.elevation.provenance!.source).toBe('sensor');
    expect(l2.wall_height!.provenance.source).toBe('sensor');
    expect(fixed.columns[0]!.provenance.source).toBe('sensor');
    expect(fixed.voids[0]!.provenance.source).toBe('sensor');
    expect(fixed.furniture[0]!.size.source).toBe('user');
    expect(fixed.north!.source).toBe('user');
    // With a matching review on that version, the claims stand.
    const reviewed = normalisePlanProvenance(
      {
        ...p,
        reviews: [
          {
            step: 'site_verified',
            by_user_id: null,
            by_name: 'S. Surveyor',
            at: '2026-11-07T11:00:00.000Z',
            version: 1,
            note: null,
          },
        ],
      },
      1,
    );
    expect(reviewed.furniture[0]!.size.source).toBe('site_verified');
    expect(reviewed.north!.source).toBe('site_verified');
    expect(reviewed.levels[1]!.elevation.provenance!.source).toBe('site_verified');
  });
});

// AHS-P02.2: the optional part spec on plan-2 furniture.
describe('part spec on plan-2 furniture', () => {
  const legPart = (id: string, x: number, y: number) => ({
    id,
    role: 'leg' as const,
    frame: { at: [x, y, 0] as [number, number, number], rot_z_deg: 0 as const },
    ops: [{ op: 'box' as const, size: [40, 40, 700] as [number, number, number] }],
    finish_id: null,
    board_mm: null,
    grain: 'length' as const,
  });
  /** `n` parts on a 6 x 5 grid of 40 mm legs: a 30-part spec by default. */
  const spec = (n = 30) => ({
    schema: 'part-spec-1' as const,
    family: 'storage' as const,
    family_version: 'storage@1',
    params: { overall_width: 240, overall_depth: 200, overall_height: 700 },
    parts: Array.from({ length: n }, (_, i) =>
      legPart(`p${i}`, (i % 6) * 40, Math.floor(i / 6) * 40),
    ),
    envelope: [240, Math.ceil(n / 6) * 40, 700] as [number, number, number],
  });
  const withSpec = (id: string) => ({ ...sofa(id), part_spec: spec() });

  it('a plan-2 with a part spec round-trips byte-identical through upgradePlan', () => {
    const plan = PlanScene.parse({ ...createBlankPlan('Parts'), furniture: [withSpec('f1')] });
    const before = JSON.stringify(plan);
    const up = upgradePlan(deepFreeze(plan));
    expect(JSON.stringify(up)).toBe(before);
    expect(up.furniture[0]!.part_spec!.parts).toHaveLength(30);
  });

  it('a plan without a part spec comes back as the same object', () => {
    const plan = deepFreeze(
      PlanScene.parse({ ...createBlankPlan('None'), furniture: [sofa('f1')] }),
    );
    expect(upgradePlan(plan)).toBe(plan);
    expect('part_spec' in upgradePlan(plan).furniture[0]!).toBe(false);
  });

  it('golden plans upgrade unchanged with the field absent', () => {
    for (const g of golden) {
      const up = upgradePlan(PlanSceneV1.or(PlanScene).parse(g.data.scene));
      expect(up.furniture.every((f) => f.part_spec === undefined)).toBe(true);
    }
  });

  it('parses a plan with 40 pieces of 30 parts each within the budget (estimate 50 ms)', () => {
    const furniture = Array.from({ length: 40 }, (_, i) => withSpec(`f${i}`));
    const raw = { ...createBlankPlan('Budget'), furniture };
    PlanScene.parse(raw); // warm-up
    // Median of nine runs: about 4.5 ms locally (11 Dec 2026), so a slow CI runner keeps margin.
    const times = Array.from({ length: 9 }, () => {
      const t0 = performance.now();
      PlanScene.parse(raw);
      return performance.now() - t0;
    }).sort((a, b) => a - b);
    expect(times[4]!).toBeLessThan(50);
  });
});
