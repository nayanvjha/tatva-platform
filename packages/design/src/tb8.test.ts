import {
  DesignScene as DesignSceneSchema,
  DesignSceneAny as DesignSceneAnySchema,
  DesignSceneV2 as DesignSceneV2Schema,
  SaveDesignSceneAny,
  type DesignScene,
  type DesignSceneV2,
  type Opening,
  type RuleOverride,
  type SceneObject,
} from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import {
  CommandError,
  ENGINE,
  RULES_VERSION,
  adaptRoom,
  applyCommand,
  createBlankScene,
  downgradeScene,
  isometricFaces,
  measurement,
  objectFromLibrary,
  outlineArea,
  overrideProblems,
  pointOnUsableFloor,
  proposeBenchOptions,
  quantities,
  roomOutline,
  ruleBasis,
  run,
  snapPosition,
  startHistory,
  undo,
  upgradeScene,
  validateScene,
  wallSpan,
} from './index';

// TB-8 (D-TB-55 to D-TB-65): scene v2, the outline, the v2 rules, overrides with a reason, group
// and align. Fixtures repeat the ones in design.test.ts, sizing.test.ts and tb7.test.ts so every
// existing scene is also checked through upgradeScene.

const tape = (mm: number) => measurement(mm, 'tape', { onSite: true });

const door: Opening = {
  id: 'door-1',
  kind: 'door',
  wall: 'south',
  offset_mm: 2_300,
  width: tape(900),
  height_mm: 2_100,
  sill_mm: 0,
  swing: 'in_right',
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

function bedroom(
  over: Partial<{
    w: number;
    d: number;
    h: number;
    source: 'tape' | 'photo_estimate' | 'pdf_scaled';
  }> = {},
): DesignScene {
  const source = over.source ?? 'tape';
  const onSite = source === 'tape';
  const scene = createBlankScene({
    name: 'Master bedroom',
    roomType: 'master_bedroom',
    width: measurement(over.w ?? 3_600, source, { onSite }),
    depth: measurement(over.d ?? 4_200, source, { onSite }),
    ceilingHeight: measurement(over.h ?? 2_900, source, { onSite }),
  });
  return { ...scene, room: { ...scene.room, openings: [door, windowOpening] } };
}

function living(w = 4_200, d = 5_500, source: 'tape' | 'photo_estimate' = 'tape'): DesignScene {
  const scene = createBlankScene({
    name: 'Living',
    roomType: 'living',
    width: measurement(w, source),
    depth: measurement(d, source),
    ceilingHeight: measurement(2_900, source),
  });
  scene.room.openings.push({
    id: 'door-1',
    kind: 'door',
    wall: 'south',
    offset_mm: 300,
    width: measurement(900, source),
    height_mm: 2_100,
    sill_mm: 0,
    swing: 'in_right',
  });
  return scene;
}

const withObjects = <S extends DesignScene | DesignSceneV2>(scene: S, ...objects: SceneObject[]) =>
  ({ ...scene, objects }) as S;
const lib = objectFromLibrary;
const rule = (r: ReturnType<typeof validateScene>, id: string) =>
  r.findings.filter((f) => f.rule_id === id);

/** Every scene the S0 and TB-7 tests validate, by name. */
function existingScenes(): [string, DesignScene][] {
  const bed = lib('bed-queen-panel', 'bed-1', 1_800, 1_050);
  const hinged = { ...lib('wardrobe-hinged-3', 'w-1', 750, 1_900), rotation_deg: 270, x_mm: 300 };
  const desk = { ...lib('desk-slim', 'desk-1', 1_575, 1_900), rotation_deg: 90 };
  const shelf = {
    ...lib('side-table-round', 'shelf-1', 3_000, 2_500),
    elevation_mm: 1_500,
    height_mm: 300,
  };
  const livingWithSofa = withObjects(
    living(),
    lib('sofa-3-seat', 'sofa-1', 2_100, 450),
    lib('coffee-table-round', 'table-1', 2_100, 1_400),
  );
  const tv = { ...lib('tv-unit-1800', 'tv-1', 4_000, 2_200), rotation_deg: 90 };
  const smallLiving = withObjects(
    createBlankScene({
      name: 'Small living',
      roomType: 'living',
      width: measurement(2_200, 'tape'),
      depth: measurement(3_500, 'tape'),
      ceilingHeight: measurement(2_900, 'tape'),
    }),
    lib('dresser-4-drawer', 'dresser-1', 500, 225),
  );
  const cove = {
    ...bedroom(),
    ceiling: {
      style: 'cove' as const,
      drop_mm: 300,
      band_mm: 600,
      corner_radius_mm: 0,
      material_id: null,
    },
  };
  const band = living(3_600, 4_000);
  band.ceiling = { ...band.ceiling, style: 'rectangular', drop_mm: 300, band_mm: 1_800 };
  const rounded = living();
  rounded.ceiling = {
    ...rounded.ceiling,
    style: 'rounded_corners',
    drop_mm: 300,
    band_mm: 300,
    corner_radius_mm: 450,
  };
  return [
    ['empty measured bedroom', bedroom()],
    [
      'collision, wall and sweep',
      withObjects(
        bedroom(),
        bed,
        lib('side-table-round', 'side-1', 1_800, 1_200),
        lib('dresser-4-drawer', 'dresser-1', 3_500, 2_000),
        lib('side-table-round', 'side-2', 2_900, 3_900),
      ),
    ],
    [
      'rug and shelf',
      withObjects(
        bedroom(),
        bed,
        lib('rug-wool', 'rug-1', 1_800, 1_500),
        { ...lib('desk-slim', 'desk-1', 3_000, 2_500), rotation_deg: 90 },
        shelf,
      ),
    ],
    [
      'wardrobe at the window',
      withObjects(bedroom(), lib('wardrobe-hinged-3', 'wardrobe-1', 1_750, 300)),
    ],
    [
      'bed 400 from the wall',
      withObjects(bedroom(), lib('bed-queen-panel', 'bed-1', 1_210, 1_050)),
    ],
    ['hinged wardrobe and desk', withObjects(bedroom(), hinged, desk)],
    [
      'desk boxed in',
      withObjects(
        bedroom(),
        lib('desk-slim', 'desk-1', 550, 275),
        lib('bed-king-upholstered', 'bed-1', 2_175, 1_075),
        lib('dresser-4-drawer', 'dresser-1', 500, 1_200),
      ),
    ],
    ['small bedroom', bedroom({ w: 2_300, d: 3_800 })],
    ['cove ceiling', cove],
    ['cove ceiling, air conditioned', { ...cove, room: { ...cove.room, air_conditioned: true } }],
    ['estimated bedroom', bedroom({ source: 'photo_estimate' })],
    ['scaled-plan bedroom', bedroom({ source: 'pdf_scaled' })],
    ['living with sofa and table', livingWithSofa],
    ['living with a TV', withObjects(living(), tv)],
    ['small living with a dresser', smallLiving],
    ['estimated living', living(4_200, 5_500, 'photo_estimate')],
    ['band too wide', band],
    ['rounded corners', rounded],
  ];
}

describe('upgrade keeps every v1 result (D-TB-58)', () => {
  it('is lossless, pure and leaves a v2 scene as it is', () => {
    const v1 = bedroom();
    const before = JSON.stringify(v1);
    const v2 = upgradeScene(v1);
    expect(JSON.stringify(v1)).toBe(before);
    expect(v2).toMatchObject({
      schema_version: 2,
      room: { shape: 'rectangle', notches: [], wall_thickness_mm: null },
      structure: [],
      services: [],
      rule_overrides: [],
    });
    expect(DesignSceneV2Schema.safeParse(v2).success).toBe(true);
    expect(upgradeScene(v2)).toBe(v2);
  });

  for (const [name, scene] of existingScenes()) {
    it(`gives the same report, quantities, 3D and adapt result on the upgraded scene: ${name}`, () => {
      const v2 = upgradeScene(scene);
      expect(DesignSceneV2Schema.safeParse(v2).success).toBe(true);
      expect(validateScene(v2)).toEqual(validateScene(scene));
      expect(quantities(v2)).toEqual(quantities(scene));
      expect(isometricFaces(v2)).toEqual(isometricFaces(scene));
      const strip = (cs: { scene: { objects: SceneObject[] }; validation: unknown }[]) =>
        cs.map((c) => ({ objects: c.scene.objects, validation: c.validation }));
      expect(strip(adaptRoom(v2))).toEqual(strip(adaptRoom(scene)));
    });
  }

  it('gives the same bench options on the upgraded scene', () => {
    // The two rooms sizing.test.ts sizes (the bench search runs the validator many times).
    const scenes = existingScenes().filter(([name]) =>
      ['living with sofa and table', 'small living with a dresser'].includes(name),
    );
    for (const [name, scene] of scenes) {
      const wall = name.startsWith('small') ? 'north' : 'west';
      expect(proposeBenchOptions(upgradeScene(scene), { wall, users: 2 })).toEqual(
        proposeBenchOptions(scene, { wall, users: 2 }),
      );
    }
  });

  it('reports validator 2 and rules v2', () => {
    const r = validateScene(bedroom());
    expect(r.engine).toBe('tatva-design-validator-2');
    expect(ENGINE).toBe(r.engine);
    expect(r.rules_version).toBe('rules-2026.11-v2');
    expect(RULES_VERSION).toBe(r.rules_version);
  });
});

describe('downgrade (D-TB-56)', () => {
  it('round-trips a v1 scene and gives null once a v2-only part is used', () => {
    const v1 = withObjects(bedroom(), lib('bed-queen-panel', 'bed-1', 1_800, 1_050));
    const back = downgradeScene(upgradeScene(v1));
    expect(back).toEqual(v1);
    expect(DesignSceneSchema.safeParse(back).success).toBe(true);
    expect(downgradeScene(v1)).toBe(v1);
    expect(downgradeScene(lShape())).toBeNull();
    const col = upgradeScene(v1);
    expect(downgradeScene({ ...col, structure: [column('col-1', 150, 3_000)] })).toBeNull();
    expect(downgradeScene({ ...col, room: { ...col.room, wall_thickness_mm: 230 } })).toBeNull();
    expect(downgradeScene({ ...col, rule_overrides: [bedOverride(400)] })).toBeNull();
  });
});

// ---------------------------------------------------------------------------------------------
// The L-shaped room: 4.2 x 5.5 m with a 1.5 x 1.5 m notch at the north-east corner and a 300 mm
// column on the west wall.

function column(id: string, x: number, y: number, size = 300) {
  return { id, kind: 'column' as const, x_mm: x, y_mm: y, width: tape(size), depth: tape(size) };
}

function lShape(): DesignSceneV2 {
  const v2 = upgradeScene(living());
  return {
    ...v2,
    room: {
      ...v2.room,
      shape: 'l_shape',
      notches: [{ corner: 'ne', width: tape(1_500), depth: tape(1_500) }],
    },
    structure: [column('col-1', 150, 3_000)],
  };
}

function furnishedL(): DesignSceneV2 {
  return withObjects(
    lShape(),
    lib('sofa-3-seat', 'sofa-1', 1_350, 450),
    lib('coffee-table-round', 'table-1', 1_350, 1_800),
    { ...lib('tv-unit-1800', 'tv-1', 2_600, 5_300), rotation_deg: 180 },
  );
}

describe('the room outline (D-TB-59)', () => {
  it('cuts the notch out of the outline, the floor, the walls and the area', () => {
    const scene = lShape();
    expect(DesignSceneAnySchema.safeParse(scene).success).toBe(true);
    expect(roomOutline(scene)).toEqual([
      { x: 0, y: 0 },
      { x: 2_700, y: 0 },
      { x: 2_700, y: 1_500 },
      { x: 4_200, y: 1_500 },
      { x: 4_200, y: 5_500 },
      { x: 0, y: 5_500 },
    ]);
    expect(roomOutline(living())).toHaveLength(4);
    expect(outlineArea(scene)).toBe(4_200 * 5_500 - 1_500 * 1_500);
    expect(wallSpan(scene, 'north')).toEqual({ from_mm: 0, to_mm: 2_700 });
    expect(wallSpan(scene, 'east')).toEqual({ from_mm: 1_500, to_mm: 5_500 });
    expect(wallSpan(scene, 'south')).toEqual({ from_mm: 0, to_mm: 4_200 });
    expect(pointOnUsableFloor({ x: 3_500, y: 700 }, scene)).toBe(false);
    expect(pointOnUsableFloor({ x: 150, y: 3_000 }, scene)).toBe(false);
    expect(pointOnUsableFloor({ x: 2_000, y: 3_000 }, scene)).toBe(true);
    expect(quantities(scene).find((l) => l.id === 'floor')?.quantity).toBe(20.85);
  });

  it('validates a sensibly furnished L-shaped room with a column with no errors', () => {
    const r = validateScene(furnishedL());
    expect(r.errors).toBe(0);
    expect(r.findings.filter((f) => f.severity === 'error')).toEqual([]);
  });

  it('adapt and bench sizing keep out of the notch and the column (D-TB-65)', () => {
    const empty = lShape();
    const candidates = adaptRoom(empty);
    expect(candidates.length).toBeGreaterThanOrEqual(1);
    for (const c of candidates) {
      expect(c.scene.schema_version).toBe(2);
      expect(rule(c.validation, 'GEO-03')).toEqual([]);
      expect(c.validation.errors).toBe(0);
    }
    const bench = proposeBenchOptions(furnishedL(), { wall: 'east', users: 2 });
    expect(bench.wall_length_mm).toBe(4_000);
    for (const o of bench.options) {
      if (!o.object) continue;
      expect(
        rule(
          validateScene({ ...furnishedL(), objects: [...furnishedL().objects, o.object] }),
          'GEO-03',
        ),
      ).toEqual([]);
    }
  });

  it('draws the column in 3D and counts every v2 measurement for readiness', () => {
    const faces = isometricFaces(furnishedL());
    expect(faces.filter((f) => f.object_id === 'col-1')).toHaveLength(5);
    const est = lShape();
    est.room.notches = [
      { corner: 'ne', width: tape(1_500), depth: measurement(1_500, 'photo_estimate') },
    ];
    const r = validateScene(est);
    expect(r.readiness).toBe('concept_only');
    expect(rule(r, 'MEAS-01')[0]?.message).toContain('cut-out depth (ne)');
  });
});

describe('validator v2 rules (D-TB-60)', () => {
  it('GEO-03: a piece in the notch or overlapping a column is an error, and not otherwise', () => {
    const inNotch = withObjects(lShape(), lib('side-table-round', 'side-1', 3_500, 700));
    const f = rule(validateScene(inNotch), 'GEO-03');
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ severity: 'error', basis: 'geometric', object_ids: ['side-1'] });
    expect(rule(validateScene(inNotch), 'GEO-01')).toEqual([]);
    const onColumn = withObjects(lShape(), lib('side-table-round', 'side-2', 400, 3_000));
    expect(rule(validateScene(onColumn), 'GEO-03')[0]?.object_ids).toEqual(['side-2', 'col-1']);
    const clear = withObjects(lShape(), lib('side-table-round', 'side-3', 525, 3_000));
    expect(rule(validateScene(clear), 'GEO-03')).toEqual([]);
  });

  it('OPN-03: an opening on wall length the notch removes is an error, and not otherwise', () => {
    const scene = lShape();
    const win = (offset: number): Opening => ({
      ...windowOpening,
      offset_mm: offset,
      width: tape(900),
    });
    const bad = {
      ...scene,
      room: { ...scene.room, openings: [...scene.room.openings, win(2_400)] },
    };
    const f = rule(validateScene(bad), 'OPN-03');
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ severity: 'error', measured_mm: 3_300, required_mm: 2_700 });
    const ok = {
      ...scene,
      room: { ...scene.room, openings: [...scene.room.openings, win(1_000)] },
    };
    expect(rule(validateScene(ok), 'OPN-03')).toEqual([]);
  });

  it('BEAM-01: a piece taller than the clear height under a beam warns, a lower one does not', () => {
    const v2 = upgradeScene(bedroom());
    const beam = {
      id: 'beam-1',
      kind: 'beam' as const,
      axis: 'x' as const,
      offset_mm: 2_000,
      width_mm: 300,
      depth_below: tape(600),
    };
    const tall = { ...lib('wardrobe-sliding-2', 'w-1', 300, 2_000), rotation_deg: 270 };
    const scene = withObjects({ ...v2, structure: [beam] }, tall);
    const f = rule(validateScene(scene), 'BEAM-01');
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({
      severity: 'warning',
      basis: 'assumption',
      measured_mm: 2_400,
      required_mm: 2_300,
      object_ids: ['w-1', 'beam-1'],
    });
    expect(f[0]?.source).toContain('Tatva assumption, REVIEW F-11');
    const low = { ...lib('wardrobe-hinged-3', 'w-2', 300, 2_000), rotation_deg: 270 };
    expect(rule(validateScene(withObjects({ ...v2, structure: [beam] }, low)), 'BEAM-01')).toEqual(
      [],
    );
    const away = { ...tall, y_mm: 3_200 };
    expect(rule(validateScene(withObjects({ ...v2, structure: [beam] }, away)), 'BEAM-01')).toEqual(
      [],
    );
  });

  it('CEIL-04 warns when a beam is deeper than the false ceiling drop; v1 output unchanged', () => {
    const v2 = upgradeScene(bedroom());
    const ceiling = {
      style: 'cove' as const,
      drop_mm: 300,
      band_mm: 600,
      corner_radius_mm: 0,
      material_id: null,
    };
    const beam = {
      id: 'beam-1',
      kind: 'beam' as const,
      axis: 'y' as const,
      offset_mm: 1_800,
      width_mm: 300,
      depth_below: tape(450),
    };
    const f = rule(validateScene({ ...v2, ceiling, structure: [beam] }), 'CEIL-04');
    expect(f.map((x) => x.severity)).toEqual(['warning', 'info']);
    expect(f[0]).toMatchObject({ measured_mm: 450, required_mm: 300, object_ids: ['beam-1'] });
    const plain = rule(validateScene({ ...v2, ceiling }), 'CEIL-04');
    expect(plain).toHaveLength(1);
    expect(plain[0]?.source).toContain('not in the v1 scene');
  });

  it('SRV-01: a piece against a wall covering a service point warns, and not otherwise', () => {
    const v2 = upgradeScene(living());
    const board = {
      id: 'sb-1',
      kind: 'switch_board' as const,
      wall: 'west' as const,
      position: tape(2_000),
      height_mm: 300,
    };
    const sofa = { ...lib('sofa-3-seat', 'sofa-1', 450, 2_000), rotation_deg: 270 };
    const f = rule(validateScene(withObjects({ ...v2, services: [board] }, sofa)), 'SRV-01');
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({
      severity: 'warning',
      basis: 'assumption',
      object_ids: ['sofa-1', 'sb-1'],
    });
    expect(f[0]?.message).toContain('switch board on the west wall');
    const high = { ...board, height_mm: 1_200 };
    expect(rule(validateScene(withObjects({ ...v2, services: [high] }, sofa)), 'SRV-01')).toEqual(
      [],
    );
    const along = { ...sofa, y_mm: 4_000 };
    expect(rule(validateScene(withObjects({ ...v2, services: [board] }, along)), 'SRV-01')).toEqual(
      [],
    );
    const off = { ...sofa, x_mm: 600 };
    expect(rule(validateScene(withObjects({ ...v2, services: [board] }, off)), 'SRV-01')).toEqual(
      [],
    );
  });
});

// ---------------------------------------------------------------------------------------------

function bedOverride(value: number): RuleOverride {
  return {
    rule_id: 'BED-01',
    values: { value_mm: value },
    reason: 'The wall side is only for making the bed',
    by_user_id: null,
    at: null,
  };
}

describe('overrides with a reason (D-TB-61, 27/17 TC-16)', () => {
  const bedAt400 = () =>
    withObjects(upgradeScene(bedroom()), lib('bed-queen-panel', 'bed-1', 1_210, 1_050));

  it('applies a BED-01 override and quotes the reason in the finding source', () => {
    expect(rule(validateScene(bedAt400()), 'BED-01')).toHaveLength(1);
    const relaxed = { ...bedAt400(), rule_overrides: [bedOverride(400)] };
    expect(overrideProblems(relaxed)).toEqual([]);
    expect(rule(validateScene(relaxed), 'BED-01')).toEqual([]);
    const partly = { ...bedAt400(), rule_overrides: [bedOverride(500)] };
    const f = rule(validateScene(partly), 'BED-01');
    expect(f[0]).toMatchObject({ measured_mm: 400, required_mm: 500 });
    expect(f[0]?.source).toContain('BED-01');
    expect(f[0]?.source).toContain('overridden to 500 for this project.');
    expect(f[0]?.source).toContain('Reason: "The wall side is only for making the bed".');
    expect(f[0]!.source.length).toBeLessThanOrEqual(200);
  });

  it('keeps the source within 200 characters for a long reason', () => {
    const long = { ...bedOverride(500), reason: 'x'.repeat(300) };
    const f = rule(validateScene({ ...bedAt400(), rule_overrides: [long] }), 'BED-01');
    expect(f[0]!.source.length).toBeLessThanOrEqual(200);
    expect(f[0]!.source).toContain('Reason: "xxx');
  });

  it('sets, replaces and removes an override by command, undoably, assumption rules only', () => {
    expect(() =>
      applyCommand(bedroom(), { type: 'set_rule_override', override: bedOverride(400) }),
    ).toThrow('version 2');
    let h = startHistory(bedAt400());
    h = run(h, {
      type: 'set_rule_override',
      override: { ...bedOverride(500), reason: '  The wall side is only for making the bed  ' },
    });
    expect(h.present.rule_overrides).toEqual([bedOverride(500)]);
    h = run(h, { type: 'set_rule_override', override: bedOverride(400) });
    expect(h.present.rule_overrides).toEqual([bedOverride(400)]);
    expect(rule(validateScene(h.present), 'BED-01')).toEqual([]);
    h = run(h, { type: 'remove_rule_override', rule_id: 'BED-01' });
    expect(h.present.rule_overrides).toEqual([]);
    h = undo(undo(undo(h)));
    expect(h.present).toEqual(bedAt400());
    const set = (o: RuleOverride) =>
      applyCommand(bedAt400(), { type: 'set_rule_override', override: o });
    expect(() => set({ ...bedOverride(1), rule_id: 'RM-01' })).toThrow('cannot be changed');
    expect(() => set({ ...bedOverride(1), rule_id: 'GEO-01' })).toThrow('cannot be changed');
    expect(() => set({ ...bedOverride(400), reason: 'too short' })).toThrow('10 to 300');
    expect(() => set({ ...bedOverride(400), values: { value_mm: 1.5 } })).toThrow(CommandError);
    expect(() =>
      applyCommand(bedAt400(), { type: 'remove_rule_override', rule_id: 'BED-01' }),
    ).toThrow(CommandError);
  });

  it('refuses geometry, regulation and unknown overrides and ignores them', () => {
    const small = upgradeScene(bedroom({ w: 2_300, d: 3_800 }));
    const refused: RuleOverride[] = [
      { ...bedOverride(0), rule_id: 'RM-01', values: { value_mm: 1 } },
      { ...bedOverride(0), rule_id: 'GEO-01', values: { value_mm: 1 } },
      { ...bedOverride(0), rule_id: 'XYZ-9', values: { value_mm: 1 } },
      { ...bedOverride(0), rule_id: 'BED-02', values: { foot_mm: 1 } },
    ];
    const scene = { ...small, rule_overrides: refused };
    expect(overrideProblems(scene)).toEqual([
      { rule_id: 'RM-01', reason: 'not_allowed' },
      { rule_id: 'GEO-01', reason: 'not_allowed' },
      { rule_id: 'XYZ-9', reason: 'unknown_rule' },
      { rule_id: 'BED-02', reason: 'unknown_value' },
    ]);
    expect(validateScene(scene).findings).toEqual(validateScene(small).findings);
    expect(ruleBasis('RM-01')).toBe('regulation');
    expect(ruleBasis('CEIL-01')).toBe('regulation');
    expect(ruleBasis('BED-01')).toBe('assumption');
    expect(ruleBasis('GEO-03')).toBe('geometric');
    expect(overrideProblems(bedroom())).toEqual([]);
  });
});

// ---------------------------------------------------------------------------------------------

describe('group, align and grouped move (D-TB-64)', () => {
  const three = () =>
    withObjects(
      bedroom(),
      lib('side-table-round', 'a', 500, 1_000),
      lib('side-table-round', 'b', 1_200, 1_400),
      lib('side-table-round', 'c', 2_000, 1_800),
    );

  it('groups, moves the group together and undoes each step', () => {
    let h = startHistory(three());
    h = run(h, { type: 'group', ids: ['a', 'b'] });
    expect(h.present.objects.map((o) => o.group_id)).toEqual(['group-1', 'group-1', null]);
    h = run(h, { type: 'move', id: 'a', x_mm: 600, y_mm: 900 });
    expect(h.present.objects.map((o) => [o.x_mm, o.y_mm])).toEqual([
      [600, 900],
      [1_300, 1_300],
      [2_000, 1_800],
    ]);
    h = run(h, { type: 'move', id: 'c', x_mm: 2_100, y_mm: 1_800 });
    expect(h.present.objects[1]).toMatchObject({ x_mm: 1_300 });
    h = undo(undo(h));
    expect(h.present.objects.map((o) => o.x_mm)).toEqual([500, 1_200, 2_000]);
    h = run(h, { type: 'ungroup', group_id: 'group-1' });
    expect(h.present.objects.every((o) => o.group_id === null)).toBe(true);
    h = undo(h);
    expect(h.present.objects[0]?.group_id).toBe('group-1');
    h = undo(h);
    expect(h.present.objects.every((o) => o.group_id === null)).toBe(true);
    expect(() => applyCommand(three(), { type: 'group', ids: ['a', 'a'] })).toThrow(CommandError);
    expect(() => applyCommand(three(), { type: 'ungroup', group_id: 'group-9' })).toThrow(
      'No group',
    );
  });

  it('aligns by footprint edges and centres, and undoes', () => {
    const ids = ['a', 'b', 'c'];
    const left = applyCommand(three(), { type: 'align', ids, edge: 'left' });
    expect(left.objects.map((o) => o.x_mm)).toEqual([500, 500, 500]);
    const bottom = applyCommand(three(), { type: 'align', ids, edge: 'bottom' });
    expect(bottom.objects.map((o) => o.y_mm)).toEqual([1_800, 1_800, 1_800]);
    const across = applyCommand(three(), { type: 'align', ids: ['a', 'c'], edge: 'centre_x' });
    expect(across.objects.map((o) => o.x_mm)).toEqual([1_250, 1_200, 1_250]);
    const down = applyCommand(three(), { type: 'align', ids: ['a', 'c'], edge: 'centre_y' });
    expect(down.objects.map((o) => o.y_mm)).toEqual([1_400, 1_400, 1_400]);
    let h = startHistory(three());
    h = run(h, { type: 'align', ids, edge: 'top' });
    expect(h.present.objects.map((o) => o.y_mm)).toEqual([1_000, 1_000, 1_000]);
    h = undo(h);
    expect(h.present.objects.map((o) => o.y_mm)).toEqual([1_000, 1_400, 1_800]);
    const locked = applyCommand(three(), { type: 'set_locked', id: 'b', locked: true });
    expect(() => applyCommand(locked, { type: 'align', ids, edge: 'left' })).toThrow('locked');
  });

  it('runs structure, service, shape and wall commands on v2 only, undoably', () => {
    expect(() =>
      applyCommand(bedroom(), { type: 'add_structure', element: column('col-1', 150, 2_000) }),
    ).toThrow('version 2');
    let h = startHistory(upgradeScene(bedroom()));
    h = run(h, { type: 'add_structure', element: column('col-1', 150, 2_000) });
    h = run(h, { type: 'update_structure', id: 'col-1', patch: { y_mm: 2_500 } });
    expect(h.present.structure[0]).toMatchObject({ kind: 'column', y_mm: 2_500 });
    h = run(h, {
      type: 'add_service',
      service: {
        id: 'sb-1',
        kind: 'switch_board',
        wall: 'west',
        position: tape(1_000),
        height_mm: 300,
      },
    });
    h = run(h, { type: 'update_service', id: 'sb-1', patch: { height_mm: 1_200 } });
    h = run(h, {
      type: 'set_room_shape',
      shape: 'l_shape',
      notches: [{ corner: 'se', width: tape(1_000), depth: tape(1_000) }],
    });
    h = run(h, { type: 'set_wall_thickness', mm: 230 });
    expect(DesignSceneV2Schema.safeParse(h.present).success).toBe(true);
    expect(downgradeScene(h.present)).toBeNull();
    h = run(h, { type: 'remove_service', id: 'sb-1' });
    h = run(h, { type: 'remove_structure', id: 'col-1' });
    expect(h.present.structure).toEqual([]);
    for (let i = 0; i < 8; i++) h = undo(h);
    expect(h.present).toEqual(upgradeScene(bedroom()));
    expect(() =>
      applyCommand(upgradeScene(bedroom()), {
        type: 'set_room_shape',
        shape: 'l_shape',
        notches: [],
      }),
    ).toThrow(CommandError);
    expect(() =>
      applyCommand(upgradeScene(bedroom()), {
        type: 'add_structure',
        element: column('door-1', 150, 2_000),
      }),
    ).toThrow('taken');
  });

  it('snaps a piece out of a notch, flush to its wall', () => {
    const scene = lShape();
    const table = lib('side-table-round', 't', 0, 0);
    expect(snapPosition(scene, table, 3_000, 1_000)).toEqual({ x_mm: 2_475, y_mm: 1_000 });
  });
});

describe('contracts (D-TB-55)', () => {
  it('parse v1 and v2 through DesignSceneAny and keep v1 strict', () => {
    const v1 = bedroom();
    const v2 = lShape();
    expect(DesignSceneAnySchema.parse(v1).schema_version).toBe(1);
    expect(DesignSceneAnySchema.parse(v2).schema_version).toBe(2);
    expect(DesignSceneSchema.safeParse(v2).success).toBe(false);
    expect(SaveDesignSceneAny.safeParse({ base_version: 3, scene: v2 }).success).toBe(true);
  });

  it('reject an L shape without a notch, a rectangle with one, and duplicate ids', () => {
    const v2 = lShape();
    expect(
      DesignSceneV2Schema.safeParse({ ...v2, room: { ...v2.room, notches: [] } }).success,
    ).toBe(false);
    expect(
      DesignSceneV2Schema.safeParse({ ...v2, room: { ...v2.room, shape: 'rectangle' } }).success,
    ).toBe(false);
    expect(
      DesignSceneV2Schema.safeParse({ ...v2, structure: [column('door-1', 150, 3_000)] }).success,
    ).toBe(false);
    const short = { ...bedOverride(400), reason: 'too short' };
    expect(DesignSceneV2Schema.safeParse({ ...v2, rule_overrides: [short] }).success).toBe(false);
    expect(
      DesignSceneV2Schema.safeParse({ ...v2, rule_overrides: [bedOverride(400)] }).success,
    ).toBe(true);
  });
});
