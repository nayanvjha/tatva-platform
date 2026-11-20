import {
  type DesignScene,
  type DesignSceneV2,
  DesignSceneV2 as DesignSceneV2Schema,
  type Opening,
  type PlanOpening,
  PlanRoomLinkBase,
  PlanScene as PlanSceneSchema,
  type PlanScene,
  type PlanSource,
  type Provenance,
  type RoomCorner,
} from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import {
  PLAN_PROVENANCE_TO_MEASUREMENT,
  PROJECTION_NOTE_CODES,
  PROJECTION_REFUSAL_CODES,
  createBlankPlan,
  createBlankScene,
  fixturesV0,
  groupDigitsIn,
  interiorPoint,
  measurement,
  normaliseSceneStates,
  parseProjectedScene,
  planProvenanceToMeasurement,
  applyRoomChangesToPlan,
  projectPlanRoom,
  provenance,
  reconcilePlanRoom,
  roundMm,
  stateOfSource,
  validateScene,
} from '../index';

// DS-007: plan room to room-designer scene, and reconcile. Plans here are built by hand: a room's
// centre-line outline is a list of corners, clockwise on the sheet (y down), one wall per edge.
// With that order the left normal of every wall (-dir.y, dir.x) points into the room, so a door
// with `side: 1` opens into the room.

type Pt = [number, number];
const RANK = { estimated: 0, calibrated: 1, site_verified: 2 } as const;

function deepFreeze<T>(v: T): T {
  if (v && typeof v === 'object' && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const x of Object.values(v as object)) deepFreeze(x);
  }
  return v;
}

const prov = (source: PlanSource, valueMm = 3_000): Provenance => provenance(source, valueMm);

interface RoomPlanInput {
  outline: Pt[];
  /** Thickness per wall (edge i runs from corner i to corner i + 1). */
  thickness: number | ((i: number) => number);
  source?: PlanSource | ((i: number) => PlanSource);
  openings?: (Omit<PlanOpening, 'id' | 'wall_id' | 'provenance'> & {
    id: string;
    wall: number;
    source?: PlanSource;
  })[];
  height?: { value_mm: number; source: PlanSource };
  name?: string;
}

function roomPlan(input: RoomPlanInput): PlanScene {
  const blank = createBlankPlan('DS-007 test');
  const th = (i: number) =>
    typeof input.thickness === 'number' ? input.thickness : input.thickness(i);
  const src = (i: number): PlanSource =>
    typeof input.source === 'function' ? input.source(i) : (input.source ?? 'site_verified');
  const n = input.outline.length;
  const nodes = input.outline.map(([x, y], i) => ({
    id: `n${i}`,
    level_id: 'l1',
    x_mm: x,
    y_mm: y,
  }));
  const walls = input.outline.map((_, i) => ({
    id: `w${i}`,
    a: `n${i}`,
    b: `n${(i + 1) % n}`,
    thickness_mm: th(i),
    kind: 'interior' as const,
    length: prov(src(i)),
  }));
  const anchor = interiorPoint(input.outline.map(([x, y]) => ({ x, y })));
  const height = input.height ?? { value_mm: 2_900, source: 'site_verified' };
  const plan: PlanScene = {
    ...blank,
    wall_height: { value_mm: height.value_mm, provenance: prov(height.source, height.value_mm) },
    nodes,
    walls,
    rooms: [
      {
        id: 'room-a',
        level_id: 'l1',
        name: input.name ?? 'Master bedroom',
        type: 'master_bedroom',
        anchor: { x_mm: anchor.x, y_mm: anchor.y },
        finishes: null,
      },
    ],
    openings: (input.openings ?? []).map(({ wall, source, ...o }) => ({
      ...o,
      wall_id: `w${wall}`,
      provenance: prov(source ?? 'site_verified', o.width_mm),
    })),
  };
  return PlanSceneSchema.parse(plan);
}

/** Clockwise centre-line outline of the bounding box less corner rectangles (centre-line sizes). */
function outlineWith(
  X0: number,
  Y0: number,
  X1: number,
  Y1: number,
  notches: Partial<Record<RoomCorner, [number, number]>> = {},
): Pt[] {
  const nw = notches.nw;
  const ne = notches.ne;
  const se = notches.se;
  const sw = notches.sw;
  return [
    ...(nw
      ? ([
          [X0, Y0 + nw[1]],
          [X0 + nw[0], Y0 + nw[1]],
          [X0 + nw[0], Y0],
        ] as Pt[])
      : ([[X0, Y0]] as Pt[])),
    ...(ne
      ? ([
          [X1 - ne[0], Y0],
          [X1 - ne[0], Y0 + ne[1]],
          [X1, Y0 + ne[1]],
        ] as Pt[])
      : ([[X1, Y0]] as Pt[])),
    ...(se
      ? ([
          [X1, Y1 - se[1]],
          [X1 - se[0], Y1 - se[1]],
          [X1 - se[0], Y1],
        ] as Pt[])
      : ([[X1, Y1]] as Pt[])),
    ...(sw
      ? ([
          [X0 + sw[0], Y1],
          [X0 + sw[0], Y1 - sw[1]],
          [X0, Y1 - sw[1]],
        ] as Pt[])
      : ([[X0, Y1]] as Pt[])),
  ];
}

function projected(plan: PlanScene, roomId = 'room-a', options = {}) {
  const r = projectPlanRoom(plan, roomId, options);
  if (!r.ok) throw new Error(`refused: ${r.refusal} ${r.message}`);
  return r;
}

const codes = (r: { notes: { code: string }[] }) => r.notes.map((n) => n.code);
const errorRules = (s: DesignScene | DesignSceneV2) =>
  new Set(
    validateScene(s)
      .findings.filter((f) => f.severity === 'error')
      .map((f) => f.rule_id),
  );

// ---------------------------------------------------------------------------------------------
// 1. TB-8 mirror

// Mirrors `packages/design/src/tb8.test.ts` lines 45 to 84 (`door`, `windowOpening`, `bedroom()`):
// 3,600 x 4,200, ceiling 2,900, all tape measured on site; a door on the south wall at offset 2,300,
// width 900, height 2,100, swing in_right; a window on the north wall at offset 1,000, width 1,500,
// height 1,200, sill 900.
const tape = (mm: number) => measurement(mm, 'tape', { onSite: true });
function tb8Bedroom(swing: Opening['swing'] = 'in_right'): DesignScene {
  const scene = createBlankScene({
    name: 'Master bedroom',
    roomType: 'master_bedroom',
    width: tape(3_600),
    depth: tape(4_200),
    ceilingHeight: tape(2_900),
  });
  const door: Opening = {
    id: 'door-1',
    kind: 'door',
    wall: 'south',
    offset_mm: 2_300,
    width: tape(900),
    height_mm: 2_100,
    sill_mm: 0,
    swing,
  };
  const windowOpening: Opening = {
    id: 'window-1',
    kind: 'window',
    wall: 'north',
    offset_mm: 1_000,
    width: tape(1_500),
    height_mm: 1_200,
    sill_mm: 900,
    swing: null,
  };
  return { ...scene, room: { ...scene.room, openings: [door, windowOpening] } };
}

/**
 * The same room as a plan: 115 mm walls, so the centre-line box is 3,715 x 4,315 and every inner
 * face is 57.5 mm in. The window centre is 57.5 + 1,000 + 750 = 1,807.5 from the north wall's
 * node a (x 0); 1,807 gives 999.5, which rounds to 1,000. The south wall runs east to west from
 * x 3,715; the door centre 57.5 + 2,300 + 450 = 2,807.5 is 907.5 from a, and 908 gives 2,299.5,
 * which rounds to 2,300. `left` hinges at node a, the east end of the south wall.
 */
function tb8Plan(
  door: { swing: PlanOpening['swing']; side: 1 | -1 } = { swing: 'left', side: 1 },
  source: PlanSource = 'site_verified',
): PlanScene {
  return roomPlan({
    outline: [
      [0, 0],
      [3_715, 0],
      [3_715, 4_315],
      [0, 4_315],
    ],
    thickness: 115,
    source,
    height: { value_mm: 2_900, source },
    openings: [
      {
        id: 'door-1',
        wall: 2,
        kind: 'door',
        offset_mm: 908,
        width_mm: 900,
        height_mm: 2_100,
        sill_mm: 0,
        swing: door.swing,
        side: door.side,
        source,
      },
      {
        id: 'window-1',
        wall: 0,
        kind: 'window',
        offset_mm: 1_807,
        width_mm: 1_500,
        height_mm: 1_200,
        sill_mm: 900,
        swing: 'none',
        side: 1,
        source,
      },
    ],
  });
}

describe('DS-007 projection: TB-8 mirror', () => {
  it('projects to the TB-8 bedroom: sizes, openings, states, parse and validation', () => {
    const fixture = tb8Bedroom();
    const r = projected(tb8Plan());
    const room = r.scene.room;
    expect(room.shape).toBe('rectangle');
    expect(room.notches).toEqual([]);
    expect(room.wall_thickness_mm).toBe(115);
    for (const k of ['width', 'depth', 'ceiling_height'] as const) {
      expect(room[k].value_mm).toBe(fixture.room[k].value_mm);
      expect(room[k].state).toBe(fixture.room[k].state);
      expect(room[k].source).toBe(fixture.room[k].source);
      expect(room[k].uncertainty_mm).toBe(fixture.room[k].uncertainty_mm);
    }
    expect(room.openings).toHaveLength(2);
    for (const want of fixture.room.openings) {
      const got = room.openings.find((o) => o.id === want.id)!;
      expect(got).toBeDefined();
      expect({ ...got, width: got.width.value_mm }).toEqual({
        ...want,
        width: want.width.value_mm,
      });
      expect(got.width.state).toBe('site_verified');
    }
    expect(room.wall_material_id).toBe(fixture.room.wall_material_id);
    expect(room.floor_material_id).toBeNull();
    expect(DesignSceneV2Schema.parse(r.scene)).toEqual(r.scene);
    const before = errorRules(fixture);
    for (const rule of errorRules(r.scene)) expect(before.has(rule)).toBe(true);
    expect(r.scene.origin).toEqual({ kind: 'blank', idea_id: null, strategy: 'plan_room' });
    expect(r.scene.objects).toEqual([]);
    expect(r.scene.structure).toEqual([]);
    expect(codes(r)).toEqual(
      expect.arrayContaining(['AC_UNKNOWN', 'FURNITURE_NOT_CARRIED', 'MATERIAL_NOT_IN_LIBRARY']),
    );
    expect(r.notes.find((n) => n.code === 'MATERIAL_NOT_IN_LIBRARY')!.ref).toBe(
      'tile-vitrified-ivory',
    );
  });

  it('maps the door swing for each hinge end and leaf side', () => {
    const swing = (s: PlanOpening['swing'], side: 1 | -1) =>
      projected(tb8Plan({ swing: s, side })).scene.room.openings.find((o) => o.id === 'door-1')!
        .swing;
    // The south wall runs east to west: `left` hinges at its east end, the side's end.
    expect(swing('left', 1)).toBe('in_right');
    expect(swing('right', 1)).toBe('in_left');
    expect(swing('left', -1)).toBe('out');
    expect(swing('right', -1)).toBe('out');
    expect(swing('sliding', 1)).toBe('sliding');
    // in_left on the fixture validates the same way as the projection with the hinge at the start.
    const left = projected(tb8Plan({ swing: 'right', side: 1 })).scene;
    const before = errorRules(tb8Bedroom('in_left'));
    for (const rule of errorRules(left)) expect(before.has(rule)).toBe(true);
  });

  it('a door on a north wall that runs west to east keeps left as the start end', () => {
    const plan = roomPlan({
      outline: outlineWith(0, 0, 3_230, 4_230),
      thickness: 230,
      openings: [
        {
          id: 'd1',
          wall: 0,
          kind: 'door',
          offset_mm: 1_115,
          width_mm: 800,
          height_mm: 2_100,
          sill_mm: 0,
          swing: 'left',
          side: 1,
        },
      ],
    });
    const o = projected(plan).scene.room.openings[0]!;
    expect(o).toMatchObject({ wall: 'north', offset_mm: 600, swing: 'in_left' });
  });
});

// ---------------------------------------------------------------------------------------------
// 2. L-shapes

describe('DS-007 projection: L-shapes', () => {
  for (const corner of ['nw', 'ne', 'sw', 'se'] as const) {
    it(`one ${corner} notch gives an l_shape with inner-face notch sizes`, () => {
      const plan = roomPlan({
        outline: outlineWith(0, 0, 4_000, 5_000, { [corner]: [1_200, 1_500] }),
        thickness: 230,
      });
      const r = projected(plan);
      expect(r.scene.room.shape).toBe('l_shape');
      expect(r.scene.room.width.value_mm).toBe(3_770);
      expect(r.scene.room.depth.value_mm).toBe(4_770);
      expect(r.scene.room.notches).toHaveLength(1);
      const n = r.scene.room.notches[0]!;
      expect(n.corner).toBe(corner);
      expect(n.width.value_mm).toBe(1_200);
      expect(n.depth.value_mm).toBe(1_500);
      expect(r.base.notches).toEqual([{ corner, width_mm: 1_200, depth_mm: 1_500 }]);
      expect(r.base.states[`notch:${corner}:width`]).toBe('site_verified');
    });
  }

  it('a T whose arms are two corner notches is accepted as an l_shape with two notches', () => {
    // The corner rule (D-DS-024) admits it, and so does DesignSceneV2: sw and se leave 1,600 mm
    // of south wall between them.
    const plan = roomPlan({
      outline: outlineWith(0, 0, 4_000, 5_000, { sw: [1_200, 3_500], se: [1_200, 3_500] }),
      thickness: 230,
    });
    const r = projected(plan);
    expect(r.scene.room.shape).toBe('l_shape');
    expect(r.scene.room.notches.map((n) => n.corner)).toEqual(['sw', 'se']);
  });

  it('two notches on one side with wall between them are accepted', () => {
    const plan = roomPlan({
      outline: outlineWith(0, 0, 4_000, 5_000, { nw: [1_200, 1_000], ne: [1_200, 1_400] }),
      thickness: 230,
    });
    const r = projected(plan);
    expect(r.scene.room.notches.map((n) => [n.corner, n.width.value_mm, n.depth.value_mm])).toEqual(
      [
        ['nw', 1_200, 1_000],
        ['ne', 1_200, 1_400],
      ],
    );
  });

  it('notch inner faces follow their own wall thickness', () => {
    // nw notch edges are 115 mm walls (edges 0 and 1); the outer walls are 230 mm.
    const plan = roomPlan({
      outline: outlineWith(0, 0, 4_000, 5_000, { nw: [1_200, 1_500] }),
      thickness: (i) => (i === 0 || i === 1 ? 115 : 230),
    });
    const n = projected(plan).scene.room.notches[0]!;
    // Width: (1,200 + 57.5) - 115 = 1,142.5, rounded half away from zero to 1,143.
    expect(n.width.value_mm).toBe(1_143);
    expect(n.depth.value_mm).toBe(1_443);
  });

  it('a cut in the middle of a side (a U), a stepped corner and an angle are SHAPE_NOT_SUPPORTED', () => {
    const shapes: Pt[][] = [
      [
        [0, 0],
        [1_500, 0],
        [1_500, 800],
        [2_500, 800],
        [2_500, 0],
        [4_000, 0],
        [4_000, 5_000],
        [0, 5_000],
      ],
      [
        [0, 0],
        [4_000, 0],
        [4_000, 5_000],
        [1_500, 5_000],
        [1_500, 4_000],
        [800, 4_000],
        [800, 3_000],
        [0, 3_000],
      ],
      [
        [0, 0],
        [4_000, 0],
        [3_400, 5_000],
        [0, 5_000],
      ],
    ];
    for (const outline of shapes) {
      const r = projectPlanRoom(roomPlan({ outline, thickness: 115 }), 'room-a');
      expect(r.ok).toBe(false);
      if (!r.ok) {
        expect(r.refusal).toBe('SHAPE_NOT_SUPPORTED');
        expect(r.message).toContain('rectangular and L-shaped');
      }
    }
  });
});

// ---------------------------------------------------------------------------------------------
// 3. TB-10 fixtures

/** A plan room equal to a room-designer scene, with walls of `t` mm (even, so the centre lines and
 * opening centres are whole millimetres). */
function planFromScene(scene: DesignSceneV2, t = 230): PlanScene {
  const h = t / 2;
  const [X0, Y0] = [1_000, 2_000];
  const X1 = X0 + scene.room.width.value_mm + t;
  const Y1 = Y0 + scene.room.depth.value_mm + t;
  const notches = Object.fromEntries(
    scene.room.notches.map((n) => [n.corner, [n.width.value_mm, n.depth.value_mm]]),
  );
  const outline = outlineWith(X0, Y0, X1, Y1, notches);
  const edges = outline.map((a, i) => [a, outline[(i + 1) % outline.length]!] as const);
  const sideEdge = (wall: Opening['wall']) =>
    edges.findIndex(([a, b]) =>
      wall === 'north'
        ? a[1] === Y0 && b[1] === Y0
        : wall === 'south'
          ? a[1] === Y1 && b[1] === Y1
          : wall === 'west'
            ? a[0] === X0 && b[0] === X0
            : a[0] === X1 && b[0] === X1,
    );
  return roomPlan({
    outline,
    thickness: t,
    height: { value_mm: scene.room.ceiling_height.value_mm, source: 'site_verified' },
    openings: scene.room.openings.map((o) => {
      const i = sideEdge(o.wall);
      const [a] = edges[i]!;
      const along = o.offset_mm + o.width.value_mm / 2;
      const centre: Pt =
        o.wall === 'north'
          ? [X0 + h + along, Y0]
          : o.wall === 'south'
            ? [X0 + h + along, Y1]
            : o.wall === 'west'
              ? [X0, Y0 + h + along]
              : [X1, Y0 + h + along];
      // North and east walls run from the side's start; south and west from its end.
      const forward = o.wall === 'north' || o.wall === 'east';
      const swing: PlanOpening['swing'] =
        o.swing === null
          ? 'none'
          : o.swing === 'sliding'
            ? 'sliding'
            : (o.swing === 'in_left') === forward
              ? 'left'
              : 'right';
      return {
        id: o.id,
        wall: i,
        kind: o.kind,
        offset_mm: Math.abs(centre[0] - a[0]) + Math.abs(centre[1] - a[1]),
        width_mm: o.width.value_mm,
        height_mm: o.height_mm,
        sill_mm: o.sill_mm,
        swing,
        side: o.swing === 'out' ? -1 : 1,
      };
    }),
  });
}

describe('DS-007 projection: TB-10 fixture-v0 rooms', () => {
  const fixtures = fixturesV0().filter(
    (f) => f.scene.room.shape === 'rectangle' || f.scene.room.shape === 'l_shape',
  );

  it('covers every fixture (all are rectangles or L-shapes)', () => {
    expect(fixtures.length).toBe(fixturesV0().length);
    expect(fixtures.length).toBeGreaterThanOrEqual(10);
  });

  for (const f of fixtures) {
    const carriesStructure = f.scene.structure.length > 0;
    it(`${f.id} projects to equal dimensions and openings${
      carriesStructure ? '; its columns and beams are not carried (structure: [])' : ''
    }`, () => {
      const r = projected(planFromScene(f.scene));
      const room = r.scene.room;
      expect(room.shape).toBe(f.scene.room.shape);
      // The fixture's scene, not its ground truth: fx-08 and fx-09 state a size that differs from
      // the true one on purpose, and the plan holds what was stated.
      expect(room.width.value_mm).toBe(f.scene.room.width.value_mm);
      expect(room.depth.value_mm).toBe(f.scene.room.depth.value_mm);
      expect(room.ceiling_height.value_mm).toBe(f.scene.room.ceiling_height.value_mm);
      expect(room.notches.map((n) => [n.corner, n.width.value_mm, n.depth.value_mm])).toEqual(
        f.scene.room.notches.map((n) => [n.corner, n.width.value_mm, n.depth.value_mm]),
      );
      expect(
        room.openings.map((o) => ({
          id: o.id,
          kind: o.kind,
          wall: o.wall,
          offset_mm: o.offset_mm,
          width_mm: o.width.value_mm,
          height_mm: o.height_mm,
          sill_mm: o.sill_mm,
          swing: o.swing,
        })),
      ).toEqual(
        f.scene.room.openings.map((o) => ({
          id: o.id,
          kind: o.kind,
          wall: o.wall,
          offset_mm: o.offset_mm,
          width_mm: o.width.value_mm,
          height_mm: o.height_mm,
          sill_mm: o.sill_mm,
          swing: o.swing,
        })),
      );
      expect(r.scene.structure).toEqual([]);
      expect(DesignSceneV2Schema.safeParse(r.scene).success).toBe(true);
      expect(PlanRoomLinkBase.parse(r.base)).toEqual(r.base);
    });
  }

  it('a plan column inside the room is noted, not carried', () => {
    const plan = planFromScene(fixtures.find((f) => f.id.startsWith('fx-04'))!.scene);
    const withColumn = PlanSceneSchema.parse({
      ...plan,
      columns: [
        {
          id: 'col-1',
          level_id: 'l1',
          x_mm: 4_000,
          y_mm: 5_500,
          width_mm: 300,
          depth_mm: 300,
          provenance: prov('user', 300),
        },
      ],
    });
    const r = projected(withColumn);
    expect(r.scene.structure).toEqual([]);
    expect(codes(r)).toContain('COLUMNS_NOT_CARRIED');
  });
});

// ---------------------------------------------------------------------------------------------
// 4. Thickness

describe('DS-007 projection: wall thickness', () => {
  it('230 mm outer and 115 mm inner walls inset the faces by 115 and 57.5 mm', () => {
    // Edges: 0 north 230, 1 east 230, 2 south 230, 3 west 115.
    const plan = roomPlan({
      outline: outlineWith(0, 0, 4_000, 5_000),
      thickness: (i) => (i === 3 ? 115 : 230),
      openings: [
        {
          id: 'win-1',
          wall: 0,
          kind: 'window',
          offset_mm: 2_000,
          width_mm: 1_000,
          height_mm: 1_200,
          sill_mm: 900,
          swing: 'none',
          side: 1,
        },
      ],
    });
    const r = projected(plan);
    // 4,000 - 57.5 - 115 = 3,827.5 rounds half away from zero to 3,828; 5,000 - 230 = 4,770.
    expect(r.scene.room.width.value_mm).toBe(3_828);
    expect(r.scene.room.depth.value_mm).toBe(4_770);
    // Window: 2,000 - 57.5 - 500 = 1,442.5, rounded to 1,443.
    expect(r.scene.room.openings[0]!.offset_mm).toBe(1_443);
    expect(r.scene.room.wall_thickness_mm).toBe(230);
    expect(codes(r)).not.toContain('INNER_FACE_NOT_STRAIGHT');
  });

  it('rounds half away from zero', () => {
    expect(roundMm(3_827.5)).toBe(3_828);
    expect(roundMm(-2.5)).toBe(-3);
    expect(roundMm(1_057.4999999999)).toBe(1_058);
    expect(Object.is(roundMm(-0.2), 0)).toBe(true);
  });

  it('mixed thickness on one side gives INNER_FACE_NOT_STRAIGHT and uses the thickest piece', () => {
    // The north side is two walls: 230 mm then 115 mm.
    const plan = roomPlan({
      outline: [
        [0, 0],
        [2_000, 0],
        [4_000, 0],
        [4_000, 5_000],
        [0, 5_000],
      ],
      thickness: (i) => (i === 1 ? 115 : 230),
    });
    const r = projected(plan);
    expect(r.scene.room.depth.value_mm).toBe(4_770);
    const n = r.notes.find((x) => x.code === 'INNER_FACE_NOT_STRAIGHT')!;
    expect(n.ref).toBe('north');
    expect(n.message).toContain('115 mm');
    expect(r.scene.room.wall_thickness_mm).toBe(230);
  });
});

// ---------------------------------------------------------------------------------------------
// 5 and 6. Provenance

describe('DS-007 projection: provenance', () => {
  const expected: Record<PlanSource, [string, string, boolean]> = {
    user: ['typed_by_user', 'estimated', false],
    ai_estimate: ['assumed', 'estimated', false],
    extracted: ['photo_estimate', 'estimated', false],
    calibrated: ['pdf_scaled', 'calibrated', false],
    sensor: ['laser', 'estimated', false],
    site_verified: ['tape', 'site_verified', true],
  };

  for (const source of Object.keys(expected) as PlanSource[]) {
    it(`${source} maps as the table says and never raises the state`, () => {
      const [mSource, state, onSite] = expected[source];
      const p = prov(source, 3_600);
      const m = planProvenanceToMeasurement(p, 3_600);
      expect(m.source).toBe(mSource);
      expect(m.state).toBe(state);
      expect(m.on_site_confirmed === true).toBe(onSite);
      expect(m.note).toBe(PLAN_PROVENANCE_TO_MEASUREMENT[source].note);
      expect(m.uncertainty_mm).toBeGreaterThanOrEqual(p.uncertainty_mm);
      expect(RANK[m.state]).toBeLessThanOrEqual(RANK[stateOfSource(source)]);

      const r = projected(tb8Plan({ swing: 'left', side: 1 }, source));
      const lengths = [
        r.scene.room.width,
        r.scene.room.depth,
        r.scene.room.ceiling_height,
        ...r.scene.room.openings.map((o) => o.width),
      ];
      for (const l of lengths) {
        expect(l.state).toBe(state);
        expect(RANK[l.state]).toBeLessThanOrEqual(RANK[stateOfSource(source)]);
      }
      expect(normaliseSceneStates(r.scene)).toEqual(r.scene);
      expect(codes(r).includes('STATE_LOWERED')).toBe(source === 'sensor');
    });
  }

  it('the weakest wall wins: west calibrated and east ai_estimate give an estimated width', () => {
    // Edges: 0 north, 1 east, 2 south, 3 west.
    const plan = roomPlan({
      outline: outlineWith(0, 0, 4_000, 5_000),
      thickness: 230,
      source: (i) => (i === 1 ? 'ai_estimate' : i === 3 ? 'calibrated' : 'site_verified'),
    });
    const r = projected(plan);
    expect(r.scene.room.width.state).toBe('estimated');
    expect(r.scene.room.width.source).toBe('assumed');
    expect(r.scene.room.depth.source).toBe('tape');
    expect(r.scene.room.depth.state).toBe('site_verified');
    expect(r.base.states.width).toBe('estimated');
  });

  it('a tie on state goes to the larger uncertainty', () => {
    const plan = roomPlan({
      outline: outlineWith(0, 0, 4_000, 5_000),
      thickness: 230,
      source: (i) => (i === 1 ? 'user' : i === 3 ? 'extracted' : 'site_verified'),
    });
    // Both map to estimated with the room designer's 10 percent default (377 mm on 3,770); the
    // plan's own 500 mm on the extracted west wall is larger, so it wins over the first wall id.
    const wider = PlanSceneSchema.parse({
      ...plan,
      walls: plan.walls.map((w) =>
        w.id === 'w3' ? { ...w, length: { ...w.length, uncertainty_mm: 500 } } : w,
      ),
    });
    expect(projected(wider).scene.room.width.source).toBe('photo_estimate');
    expect(projected(wider).scene.room.width.uncertainty_mm).toBe(500);
    // On a full tie the first wall id (w1, user) wins.
    expect(projected(plan).scene.room.width.source).toBe('typed_by_user');
  });
});

// ---------------------------------------------------------------------------------------------
// 7. Skips

describe('DS-007 projection: skipped openings', () => {
  const base = {
    height_mm: 2_100,
    sill_mm: 0,
    side: 1 as const,
  };

  it('an open passage, a door with no leaf and an opening outside the span are skipped', () => {
    const plan = roomPlan({
      outline: outlineWith(0, 0, 4_230, 5_230),
      thickness: 230,
      openings: [
        {
          ...base,
          id: 'pass-1',
          wall: 0,
          kind: 'opening',
          offset_mm: 2_000,
          width_mm: 1_000,
          swing: 'none',
        },
        {
          ...base,
          id: 'door-x',
          wall: 1,
          kind: 'door',
          offset_mm: 2_000,
          width_mm: 900,
          swing: 'none',
        },
        // Centre 450 from the corner: its far end reaches the centre line, 115 mm past the inner face.
        {
          ...base,
          id: 'door-c',
          wall: 2,
          kind: 'door',
          offset_mm: 450,
          width_mm: 900,
          swing: 'left',
        },
        {
          ...base,
          id: 'door-ok',
          wall: 3,
          kind: 'door',
          offset_mm: 2_000,
          width_mm: 900,
          swing: 'left',
          sill_mm: 50,
        },
      ],
    });
    const r = projected(plan);
    expect(r.scene.room.openings.map((o) => o.id)).toEqual(['door-ok']);
    const byRef = Object.fromEntries(r.notes.filter((n) => n.ref).map((n) => [n.ref, n.code]));
    expect(byRef['pass-1']).toBe('OPENING_KIND_SKIPPED');
    expect(byRef['door-x']).toBe('DOOR_WITHOUT_LEAF_SKIPPED');
    expect(byRef['door-c']).toBe('OPENING_OUTSIDE_SPAN');
    expect(byRef['door-ok']).toBe('DOOR_SILL_DROPPED');
    expect(r.scene.room.openings[0]!.sill_mm).toBe(0);
    expect(r.base.openings.map((o) => o.id)).toEqual(['door-ok']);
  });

  it('an opening on a notch edge is skipped, and one past the notch end is not moved', () => {
    // nw notch 1,200 x 1,500; edge 0 is the notch's horizontal edge, edge 1 its vertical edge,
    // edge 2 the north side starting at the notch.
    const plan = roomPlan({
      outline: outlineWith(0, 0, 4_230, 5_230, { nw: [1_200, 1_500] }),
      thickness: 230,
      openings: [
        {
          ...base,
          id: 'on-notch',
          wall: 1,
          kind: 'door',
          offset_mm: 600,
          width_mm: 800,
          swing: 'left',
        },
        {
          ...base,
          id: 'at-notch',
          wall: 2,
          kind: 'window',
          offset_mm: 300,
          width_mm: 600,
          swing: 'none',
          sill_mm: 900,
        },
        {
          ...base,
          id: 'fits',
          wall: 2,
          kind: 'window',
          offset_mm: 1_500,
          width_mm: 600,
          swing: 'none',
          sill_mm: 900,
        },
      ],
    });
    const r = projected(plan);
    expect(r.scene.room.openings.map((o) => o.id)).toEqual(['fits']);
    expect(r.notes.find((n) => n.ref === 'on-notch')!.code).toBe('OPENING_ON_NOTCH_SKIPPED');
    expect(r.notes.find((n) => n.ref === 'at-notch')!.code).toBe('OPENING_OUTSIDE_SPAN');
    // 1,200 + 1,500 - 300 - 115 = 2,285 from the inner west face.
    expect(r.scene.room.openings[0]!.offset_mm).toBe(2_285);
  });
});

// ---------------------------------------------------------------------------------------------
// 8. Refusals

describe('DS-007 projection: refusals', () => {
  const refusal = (plan: PlanScene, id = 'room-a') => {
    const r = projectPlanRoom(plan, id);
    if (r.ok) throw new Error('expected a refusal');
    expect(r.message.length).toBeGreaterThan(20);
    return r.refusal;
  };

  it('gives each refusal code', () => {
    const plan = tb8Plan();
    expect(refusal(plan, 'nope')).toBe('ROOM_NOT_FOUND');
    expect(
      refusal(
        PlanSceneSchema.parse({
          ...plan,
          walls: plan.walls.slice(0, 3),
          openings: plan.openings.filter((o) => o.wall_id !== 'w3'),
        }),
      ),
    ).toBe('ROOM_NOT_CLOSED');
    expect(
      refusal(
        roomPlan({
          outline: [
            [0, 0],
            [4_000, 0],
            [3_000, 5_000],
            [0, 5_000],
          ],
          thickness: 115,
        }),
      ),
    ).toBe('SHAPE_NOT_SUPPORTED');
    expect(refusal(roomPlan({ outline: outlineWith(0, 0, 120_000, 5_000), thickness: 230 }))).toBe(
      'TOO_LARGE',
    );
    expect(
      refusal(
        roomPlan({
          outline: outlineWith(0, 0, 30_000, 5_000),
          thickness: 230,
          openings: Array.from({ length: 21 }, (_, i) => ({
            id: `win-${i}`,
            wall: 0,
            kind: 'window' as const,
            offset_mm: 1_000 + i * 1_200,
            width_mm: 600,
            height_mm: 1_200,
            sill_mm: 900,
            swing: 'none' as const,
            side: 1 as const,
          })),
        }),
      ),
    ).toBe('TOO_MANY_OPENINGS');
    expect([...PROJECTION_REFUSAL_CODES]).toEqual([
      'ROOM_NOT_FOUND',
      'ROOM_NOT_CLOSED',
      'SHAPE_NOT_SUPPORTED',
      'TOO_LARGE',
      'TOO_MANY_OPENINGS',
    ]);
  });

  it('a room narrower than its walls is refused, not given a negative size', () => {
    expect(refusal(roomPlan({ outline: outlineWith(0, 0, 200, 4_000), thickness: 230 }))).toBe(
      'SHAPE_NOT_SUPPORTED',
    );
  });

  it('a scene that fails the room designer contract throws with the room id', () => {
    const r = projected(tb8Plan());
    expect(() =>
      parseProjectedScene({ ...r.scene, room: { ...r.scene.room, width: null } }, 'room-a'),
    ).toThrow(/room-a/);
    const raised = {
      ...r.scene,
      room: {
        ...r.scene.room,
        width: { ...r.scene.room.width, on_site_confirmed: undefined, state: 'site_verified' },
      },
    };
    delete (raised.room.width as { on_site_confirmed?: boolean }).on_site_confirmed;
    expect(() => parseProjectedScene(raised, 'room-a')).toThrow(/room-a/);
  });
});

// ---------------------------------------------------------------------------------------------
// 9 and 10. North and determinism

describe('DS-007 projection: north and determinism', () => {
  it('facing east with no stored north: sides follow the sheet, noted with 270 degrees', () => {
    const plain = projected(tb8Plan());
    const east = projected(PlanSceneSchema.parse({ ...tb8Plan(), facing: 'east' }));
    expect(east.scene).toEqual(plain.scene);
    const n = east.notes.find((x) => x.code === 'SIDES_FOLLOW_SHEET')!;
    expect(n.message).toContain('270 degrees clockwise from the top');
    expect(codes(plain)).not.toContain('SIDES_FOLLOW_SHEET');
    expect(
      codes(projected(PlanSceneSchema.parse({ ...tb8Plan(), facing: 'north' }))),
    ).not.toContain('SIDES_FOLLOW_SHEET');
  });

  it('the same frozen input gives a deep-equal output three times', () => {
    const plan = deepFreeze(
      roomPlan({ outline: outlineWith(0, 0, 4_000, 5_000, { se: [900, 1_100] }), thickness: 230 }),
    );
    const runs = [1, 2, 3].map(() => projectPlanRoom(plan, 'room-a', { planVersion: 4 }));
    expect(runs[1]).toEqual(runs[0]);
    expect(runs[2]).toEqual(runs[0]);
    expect(runs[0]!.ok && runs[0]!.base.plan_version).toBe(4);
  });

  it('every note and refusal code is listed once', () => {
    expect(new Set(PROJECTION_NOTE_CODES).size).toBe(PROJECTION_NOTE_CODES.length);
    expect(PROJECTION_NOTE_CODES).toContain('OPENING_ON_NOTCH_SKIPPED');
  });
});

// ---------------------------------------------------------------------------------------------
// 11. Reconcile

/** Moves the east wall (nodes n1 and n2 of the TB-8 plan) by `dx`. */
const moveEast = (plan: PlanScene, dx: number): PlanScene =>
  PlanSceneSchema.parse({
    ...plan,
    nodes: plan.nodes.map((n) =>
      n.id === 'n1' || n.id === 'n2' ? { ...n, x_mm: n.x_mm + dx } : n,
    ),
  });

const withWidth = (scene: DesignSceneV2, mm: number): DesignSceneV2 => ({
  ...scene,
  room: { ...scene.room, width: { ...scene.room.width, value_mm: mm } },
});

describe('DS-007 reconcile', () => {
  const plan = tb8Plan();
  const first = projected(plan);

  it('no change is in_step', () => {
    expect(reconcilePlanRoom({ base: first.base, plan, scene: first.scene })).toEqual({
      status: 'in_step',
      differences: [],
    });
  });

  it('a plan wall moved 300 mm is a size difference changed in the plan', () => {
    const r = reconcilePlanRoom({
      base: first.base,
      plan: moveEast(plan, 300),
      scene: first.scene,
    });
    expect(r.status).toBe('changed');
    const w = r.differences.find((d) => d.key === 'width')!;
    expect(w).toMatchObject({
      base: 3_600,
      plan: 3_900,
      room: 3_600,
      changed_in: 'plan',
      kind: 'size',
    });
    expect(w.label).toBe('Width: plan 3,900 mm, room 3,600 mm (changed in the plan)');
  });

  it('a width edited in the room designer is changed in the room', () => {
    const r = reconcilePlanRoom({ base: first.base, plan, scene: withWidth(first.scene, 3_650) });
    expect(r.differences).toEqual([
      {
        key: 'width',
        label: 'Width: plan 3,600 mm, room 3,650 mm (changed in the room designer)',
        base: 3_600,
        plan: 3_600,
        room: 3_650,
        changed_in: 'room',
        kind: 'size',
      },
    ]);
  });

  it('within 1 mm is equal', () => {
    const r = reconcilePlanRoom({ base: first.base, plan, scene: withWidth(first.scene, 3_601) });
    expect(r.status).toBe('in_step');
  });

  it('both sides changed: to different values is a conflict, to the same value is not', () => {
    const conflict = reconcilePlanRoom({
      base: first.base,
      plan: moveEast(plan, 300),
      scene: withWidth(first.scene, 3_650),
    }).differences.find((d) => d.key === 'width')!;
    expect(conflict).toMatchObject({ base: 3_600, plan: 3_900, room: 3_650, changed_in: 'both' });
    expect(conflict.label).toContain('changed in both, differently');
    const agreed = reconcilePlanRoom({
      base: first.base,
      plan: moveEast(plan, 300),
      scene: withWidth(first.scene, 3_900),
    }).differences.find((d) => d.key === 'width')!;
    expect(agreed).toMatchObject({ plan: 3_900, room: 3_900, changed_in: 'both' });
    expect(agreed.label).toContain('to the same value');
  });

  it('an opening added in the room designer is opening_added in the room', () => {
    const scene: DesignSceneV2 = {
      ...first.scene,
      room: {
        ...first.scene.room,
        openings: [
          ...first.scene.room.openings,
          {
            id: 'window-2',
            kind: 'window',
            wall: 'east',
            offset_mm: 1_000,
            width: tape(1_200),
            height_mm: 1_200,
            sill_mm: 900,
            swing: null,
          },
        ],
      },
    };
    const r = reconcilePlanRoom({ base: first.base, plan, scene });
    expect(r.differences).toHaveLength(1);
    expect(r.differences[0]).toMatchObject({
      key: 'opening:window-2',
      kind: 'opening_added',
      changed_in: 'room',
      base: null,
      plan: null,
    });
    expect(r.differences[0]!.room).toContain('east wall');
  });

  it('an opening removed or moved in the plan is reported, not applied', () => {
    const removed = PlanSceneSchema.parse({
      ...plan,
      openings: plan.openings.filter((o) => o.id !== 'window-1'),
    });
    const r1 = reconcilePlanRoom({ base: first.base, plan: removed, scene: first.scene });
    expect(r1.differences.map((d) => [d.kind, d.key, d.changed_in])).toEqual([
      ['opening_removed', 'opening:window-1', 'plan'],
    ]);
    const moved = PlanSceneSchema.parse({
      ...plan,
      openings: plan.openings.map((o) => (o.id === 'window-1' ? { ...o, offset_mm: 2_007 } : o)),
    });
    const r2 = reconcilePlanRoom({ base: first.base, plan: moved, scene: first.scene });
    expect(r2.differences[0]).toMatchObject({
      key: 'opening:window-1:offset',
      kind: 'opening_moved',
      base: 1_000,
      plan: 1_200,
      room: 1_000,
    });
  });

  it('a site-verified length in the room is a measurement_state difference', () => {
    const userPlan = tb8Plan({ swing: 'left', side: 1 }, 'user');
    const p = projected(userPlan);
    expect(p.base.states.width).toBe('estimated');
    const scene: DesignSceneV2 = {
      ...p.scene,
      room: { ...p.scene.room, width: tape(p.scene.room.width.value_mm) },
    };
    const r = reconcilePlanRoom({ base: p.base, plan: userPlan, scene });
    expect(r.differences).toEqual([
      expect.objectContaining({
        key: 'state:width',
        kind: 'measurement_state',
        base: 'estimated',
        plan: 'estimated',
        room: 'site_verified',
        changed_in: 'room',
      }),
    ]);
    expect(r.differences[0]!.label).toContain('room site verified');
  });

  it('the plan room removed gives plan_room_unavailable with the refusal', () => {
    const gone = PlanSceneSchema.parse({ ...plan, rooms: [] });
    const r = reconcilePlanRoom({ base: first.base, plan: gone, scene: first.scene });
    expect(r.status).toBe('plan_room_unavailable');
    expect(r.differences[0]!.label).toContain('This plan has no room room-a');
  });

  it('a room scene saved as v1 is upgraded before comparing', () => {
    const v1 = tb8Bedroom();
    const r = reconcilePlanRoom({
      base: first.base,
      plan,
      scene: { ...v1, room: { ...v1.room, id: 'room-a' } },
    });
    // The v1 room has no wall thickness; nothing else differs except the measurement notes.
    expect(r.differences.map((d) => d.key)).toEqual(['wall_thickness']);
  });

  it('applies nothing: frozen inputs, unchanged after the call, stable order', () => {
    const moved = moveEast(plan, 300);
    const scene = withWidth(first.scene, 3_650);
    const copies = structuredClone({ base: first.base, plan: moved, scene });
    const input = deepFreeze({ base: first.base, plan: moved, scene });
    const a = reconcilePlanRoom(input);
    const b = reconcilePlanRoom(input);
    expect(b).toEqual(a);
    expect(input).toEqual(copies);
    const keys = a.differences.map((d) => `${d.kind}|${d.key}`);
    expect(keys).toEqual([...keys].sort());
    expect(a.differences.length).toBeGreaterThan(1);
  });

  it('formats numbers with en-IN grouping', () => {
    expect(groupDigitsIn(999)).toBe('999');
    expect(groupDigitsIn(3_600)).toBe('3,600');
    expect(groupDigitsIn(1_234_567)).toBe('12,34,567');
    expect(groupDigitsIn(-100_000)).toBe('-1,00,000');
  });
});

// ---------------------------------------------------------------------------------------------
// 12. EC-012 stage 2: room designer changes written to the plan

const withOpening = (
  scene: DesignSceneV2,
  id: string,
  patch: Partial<DesignSceneV2['room']['openings'][number]>,
): DesignSceneV2 => ({
  ...scene,
  room: {
    ...scene.room,
    openings: scene.room.openings.map((o) => (o.id === id ? { ...o, ...patch } : o)),
  },
});

describe('EC-012 stage 2: apply room changes to the plan', () => {
  const plan = tb8Plan();
  const first = projected(plan);

  it('nothing changed: nothing applied, plan unchanged', () => {
    const r = applyRoomChangesToPlan({ base: first.base, plan, scene: first.scene });
    expect(r.applied).toEqual([]);
    expect(r.skipped).toEqual([]);
    expect(r.plan).toBe(plan);
  });

  it('a room width edit moves a plan side so the plan room reads the new width', () => {
    const scene = withWidth(first.scene, 3_900);
    const r = applyRoomChangesToPlan({ base: first.base, plan, scene });
    expect(r.applied.map((d) => d.key)).toEqual(['width']);
    expect(r.skipped).toEqual([]);
    const after = projected(r.plan);
    expect(after.base.width_mm).toBe(3_900);
    expect(after.base.depth_mm).toBe(first.base.depth_mm);
    expect(r.base.width_mm).toBe(3_900);
    // Afterwards only measurement states may differ: a moved wall is drawn, not site measured.
    const left = reconcilePlanRoom({ base: r.base, plan: r.plan, scene }).differences;
    expect(left.filter((d) => d.kind !== 'measurement_state')).toEqual([]);
  });

  it('a window width and sill edit are written to the plan opening', () => {
    const win = first.scene.room.openings.find((o) => o.id === 'window-1')!;
    const scene = withOpening(first.scene, 'window-1', {
      width: { ...win.width, value_mm: 1_200 },
      sill_mm: 750,
    });
    const r = applyRoomChangesToPlan({ base: first.base, plan, scene });
    expect(r.applied.map((d) => d.key).sort()).toEqual([
      'opening:window-1:sill',
      'opening:window-1:width',
    ]);
    const o = r.plan.openings.find((x) => x.id === 'window-1')!;
    expect(o.width_mm).toBe(1_200);
    expect(o.sill_mm).toBe(750);
    expect(reconcilePlanRoom({ base: r.base, plan: r.plan, scene }).status).toBe('in_step');
  });

  it('a door moved along its wall is written as a plan offset in the right direction', () => {
    const scene = withOpening(first.scene, 'door-1', { offset_mm: 2_000 });
    const r = applyRoomChangesToPlan({ base: first.base, plan, scene });
    expect(r.applied.map((d) => d.key)).toEqual(['opening:door-1:offset']);
    const after = projected(r.plan);
    expect(after.base.openings.find((o) => o.id === 'door-1')!.offset_mm).toBe(2_000);
  });

  it('a change made in the plan is not sent back, and a conflict is skipped with its reason', () => {
    const changedPlan = moveEast(plan, 300);
    const planOnly = applyRoomChangesToPlan({
      base: first.base,
      plan: changedPlan,
      scene: first.scene,
    });
    expect(planOnly.applied).toEqual([]);
    expect(planOnly.skipped.length).toBeGreaterThan(0);
    expect(planOnly.skipped.every((x) => x.reason === 'changed_in_plan')).toBe(true);
    expect(planOnly.plan).toBe(changedPlan);
    const conflict = applyRoomChangesToPlan({
      base: first.base,
      plan: changedPlan,
      scene: withWidth(first.scene, 3_650),
    });
    const c = conflict.skipped.find((x) => x.difference.key === 'width')!;
    expect(c.reason).toBe('conflict');
    expect(c.message).toContain('Pick the value');
  });

  it('a change it cannot write (a door moved to another wall) is skipped, not guessed', () => {
    const scene = withOpening(first.scene, 'door-1', { wall: 'west' });
    const r = applyRoomChangesToPlan({ base: first.base, plan, scene });
    expect(r.applied).toEqual([]);
    expect(
      r.skipped.every((s) => s.reason === 'not_supported' || s.reason === 'plan_refused'),
    ).toBe(true);
    expect(r.plan).toBe(plan);
  });

  it('does not change its inputs', () => {
    const before = JSON.stringify({ plan, base: first.base });
    applyRoomChangesToPlan({ base: first.base, plan, scene: withWidth(first.scene, 3_900) });
    expect(JSON.stringify({ plan, base: first.base })).toBe(before);
  });
});
