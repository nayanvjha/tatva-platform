import { DesignScene as DesignSceneSchema, type DesignScene, type Opening } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import {
  CommandError,
  adaptRoom,
  applyCommand,
  buildDesignDna,
  createBlankScene,
  footprint,
  isometricFaces,
  measurement,
  normaliseSceneStates,
  objectFromLibrary,
  overlaps,
  parseEdit,
  parseLength,
  quantities,
  redo,
  resolveRules,
  run,
  snapPosition,
  startHistory,
  stateForSource,
  undo,
  validateScene,
  formatMm,
} from './index';

const door: Opening = {
  id: 'door-1',
  kind: 'door',
  wall: 'south',
  offset_mm: 2_300,
  width: measurement(900, 'tape', { onSite: true }),
  height_mm: 2_100,
  sill_mm: 0,
  swing: 'in_right',
};
const windowOpening: Opening = {
  id: 'window-1',
  kind: 'window',
  wall: 'north',
  offset_mm: 1_000,
  width: measurement(1_500, 'tape', { onSite: true }),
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
  // A tape room here is one the person measured on site, as the room form's tape choice says (D-TB-03).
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

const withObjects = (scene: DesignScene, ...objects: DesignScene['objects']) => ({
  ...scene,
  objects,
});
const ids = (r: ReturnType<typeof validateScene>, rule: string) =>
  r.findings.filter((f) => f.rule_id === rule);

describe('units', () => {
  it('reads feet, inches, centimetres and bare millimetres', () => {
    expect(parseLength('3 ft')).toBe(914);
    expect(parseLength(`3'6"`)).toBe(1_067);
    expect(parseLength('4 feet')).toBe(1_219);
    expect(parseLength('106.7 cm')).toBe(1_067);
    expect(parseLength('2.4 m')).toBe(2_400);
    expect(parseLength('1067')).toBe(1_067);
    expect(parseLength('about three')).toBeNull();
    expect(formatMm(914, true)).toBe('914 mm (about 3 ft 0 in)');
  });
});

describe('geometry', () => {
  it('treats touching as clear and rotated overlap as a collision', () => {
    const a = objectFromLibrary('side-table-round', 'a', 1_000, 1_000);
    const touching = { ...a, id: 'b', x_mm: 1_450 };
    expect(overlaps(footprint(a), footprint(touching))).toBe(false);
    const rotated = { ...a, id: 'c', x_mm: 1_400, rotation_deg: 45 };
    expect(overlaps(footprint(a), footprint(rotated))).toBe(true);
  });
});

describe('scene schema', () => {
  it('accepts a blank scene and rejects duplicate ids', () => {
    const scene = bedroom();
    expect(DesignSceneSchema.safeParse(scene).success).toBe(true);
    const bed = objectFromLibrary('bed-queen-panel', 'door-1', 1_800, 1_050);
    expect(DesignSceneSchema.safeParse(withObjects(scene, bed)).success).toBe(false);
  });
});

describe('validateScene', () => {
  it('is deterministic and clean for an empty, measured room', () => {
    const scene = bedroom();
    const a = validateScene(scene);
    expect(a).toEqual(validateScene(scene));
    expect(a.errors).toBe(0);
    expect(a.warnings).toBe(0);
    expect(a.readiness).toBe('ready_for_review');
  });

  it('catches a collision, an object through a wall and a door sweep', () => {
    const bed = objectFromLibrary('bed-queen-panel', 'bed-1', 1_800, 1_050);
    const clash = objectFromLibrary('side-table-round', 'side-1', 1_800, 1_200);
    const outside = objectFromLibrary('dresser-4-drawer', 'dresser-1', 3_500, 2_000);
    const inSweep = objectFromLibrary('side-table-round', 'side-2', 2_900, 3_900);
    const r = validateScene(withObjects(bedroom(), bed, clash, outside, inSweep));
    expect(ids(r, 'COL-01')[0]?.object_ids).toEqual(['bed-1', 'side-1']);
    expect(ids(r, 'GEO-01')[0]?.object_ids).toEqual(['dresser-1']);
    expect(ids(r, 'OPN-01')[0]?.object_ids).toEqual(['side-2', 'door-1']);
    expect(r.readiness).toBe('needs_site_verification');
  });

  it('lets a rug sit under the bed and a shelf hang above a desk', () => {
    const bed = objectFromLibrary('bed-queen-panel', 'bed-1', 1_800, 1_050);
    const rug = objectFromLibrary('rug-wool', 'rug-1', 1_800, 1_500);
    const desk = objectFromLibrary('desk-slim', 'desk-1', 3_000, 2_500);
    const shelf = {
      ...objectFromLibrary('side-table-round', 'shelf-1', 3_000, 2_500),
      elevation_mm: 1_500,
      height_mm: 300,
    };
    const r = validateScene(withObjects(bedroom(), bed, rug, { ...desk, rotation_deg: 90 }, shelf));
    expect(ids(r, 'COL-01')).toHaveLength(0);
  });

  it('warns when a tall wardrobe blocks the window', () => {
    const ward = objectFromLibrary('wardrobe-hinged-3', 'wardrobe-1', 1_750, 300);
    const r = validateScene(withObjects(bedroom(), ward));
    expect(ids(r, 'OPN-02')).toHaveLength(1);
  });

  it('measures bed side access from the rule table and respects overrides', () => {
    // Bed pushed 400 mm from the west wall: one side has 400 mm.
    const bed = objectFromLibrary('bed-queen-panel', 'bed-1', 400 + 810, 1_050);
    const r = validateScene(withObjects(bedroom(), bed));
    const side = ids(r, 'BED-01');
    expect(side).toHaveLength(1);
    expect(side[0]).toMatchObject({
      severity: 'warning',
      basis: 'assumption',
      measured_mm: 400,
      required_mm: 600,
    });
    expect(side[0]?.source).toContain('BED-01');
    const relaxed = validateScene(withObjects(bedroom(), bed), {
      rules: resolveRules({ bed_side: 400 }),
    });
    expect(ids(relaxed, 'BED-01')).toHaveLength(0);
  });

  it('asks 900 mm in front of a hinged wardrobe and 600 mm for a sliding one', () => {
    const hinged = {
      ...objectFromLibrary('wardrobe-hinged-3', 'w-1', 750, 1_900),
      rotation_deg: 270,
      x_mm: 300,
    };
    const desk = {
      ...objectFromLibrary('desk-slim', 'desk-1', 300 + 300 + 700 + 275, 1_900),
      rotation_deg: 90,
    };
    const r = validateScene(withObjects(bedroom(), hinged, desk));
    expect(ids(r, 'WRD-01')[0]).toMatchObject({ measured_mm: 700, required_mm: 900 });
    const sliding = applyCommand(withObjects(bedroom(), hinged, desk), {
      type: 'replace_item',
      id: 'w-1',
      catalog_id: 'wardrobe-sliding-2',
    });
    const r2 = validateScene(sliding);
    expect(ids(r2, 'WRD-01')).toHaveLength(0);
    expect(ids(r2, 'WRD-03')).toHaveLength(0);
  });

  it('flags an object that cannot be reached from the door', () => {
    // A desk boxed into the north-west corner by the bed and a dresser.
    const desk = objectFromLibrary('desk-slim', 'desk-1', 550, 275);
    const bed = { ...objectFromLibrary('bed-king-upholstered', 'bed-1', 2_175, 1_075) };
    const dresser = {
      ...objectFromLibrary('dresser-4-drawer', 'dresser-1', 500, 1_200),
      rotation_deg: 0,
    };
    const r = validateScene(withObjects(bedroom(), desk, bed, dresser));
    expect(ids(r, 'H5-PATH').some((f) => f.object_ids.includes('desk-1'))).toBe(true);
  });

  it('checks room minimums as regulation flags and the false ceiling finished height', () => {
    const small = validateScene(bedroom({ w: 2_300, d: 3_800 }));
    const rm = ids(small, 'RM-01');
    expect(rm.length).toBe(2);
    expect(
      rm.every((f) => f.basis === 'regulation' && f.message.includes('professional review')),
    ).toBe(true);

    const dropped = applyCommand(bedroom({ h: 2_900 }), {
      type: 'set_ceiling',
      ceiling: { style: 'cove', drop_mm: 300, band_mm: 600 },
    });
    expect(ids(validateScene(dropped), 'CEIL-01')[0]).toMatchObject({
      measured_mm: 2_600,
      required_mm: 2_750,
    });
    const ac = applyCommand(dropped, { type: 'set_air_conditioned', value: true });
    expect(ids(validateScene(ac), 'CEIL-01')).toHaveLength(0);
    expect(ids(validateScene(ac), 'CEIL-04')).toHaveLength(1);
  });

  it('keeps estimated dimensions out of execution', () => {
    const r = validateScene(bedroom({ source: 'photo_estimate' }));
    expect(r.readiness).toBe('concept_only');
    expect(ids(r, 'MEAS-01')[0]?.message).toContain('room width');
    expect(validateScene(bedroom({ source: 'pdf_scaled' })).readiness).toBe(
      'needs_site_verification',
    );
  });
});

describe('commands and history', () => {
  it('replaces an item keeping its id, position and rotation, and undoes it', () => {
    const scene = withObjects(bedroom(), {
      ...objectFromLibrary('bench-4ft-rounded', 'bench-1', 1_800, 2_500),
      rotation_deg: 90,
    });
    let h = startHistory(scene);
    h = run(h, { type: 'replace_item', id: 'bench-1', catalog_id: 'bench-3ft-rounded' });
    expect(h.present.objects[0]).toMatchObject({
      id: 'bench-1',
      x_mm: 1_800,
      y_mm: 2_500,
      rotation_deg: 90,
      width_mm: 914,
    });
    h = undo(h);
    expect(h.present.objects[0]?.width_mm).toBe(1_219);
    h = redo(h);
    expect(h.present.objects[0]?.width_mm).toBe(914);
  });

  it('refuses edits to locked objects and silly sizes', () => {
    const scene = withObjects(bedroom(), {
      ...objectFromLibrary('bed-queen-panel', 'bed-1', 1_800, 1_050),
      locked: true,
    });
    expect(() => applyCommand(scene, { type: 'move', id: 'bed-1', x_mm: 0, y_mm: 0 })).toThrow(
      CommandError,
    );
    const open = applyCommand(scene, { type: 'set_locked', id: 'bed-1', locked: false });
    expect(() => applyCommand(open, { type: 'resize', id: 'bed-1', width_mm: 5 })).toThrow(
      'between 10 and 20,000',
    );
  });

  it('snaps to the grid and flush to a nearby wall', () => {
    const scene = bedroom();
    const ward = objectFromLibrary('wardrobe-sliding-2', 'w', 0, 0);
    expect(snapPosition(scene, ward, 1_234, 380)).toEqual({ x_mm: 1_250, y_mm: 325 });
  });
});

describe('adaptRoom', () => {
  const dna = buildDesignDna({
    idea_id: '0b9f1e4a-7c2d-4e8b-9a61-2f3c4d5e6f70',
    styles: ['japandi'],
    room_type: 'bedroom',
    confirmed_material_tags: ['oak'],
    dominant_hex: ['#C9A777'],
    professional_name: 'Studio Example',
    professional_slug: 'studio-example',
  });

  it('proposes distinct, error-free layouts with a bed and storage in a normal bedroom', () => {
    const out = adaptRoom(bedroom(), { dna });
    expect(out.length).toBeGreaterThanOrEqual(2);
    const layouts = new Set(
      out.map((c) => JSON.stringify(c.scene.objects.map((o) => [o.x_mm, o.y_mm, o.rotation_deg]))),
    );
    expect(layouts.size).toBe(out.length);
    for (const c of out) {
      expect(c.validation.errors).toBe(0);
      expect(c.scene.objects.map((o) => o.category)).toEqual(
        expect.arrayContaining(['bed', 'wardrobe']),
      );
      expect(c.scene.origin).toMatchObject({ kind: 'adapted_from_idea', idea_id: dna.idea_id });
      expect(DesignSceneSchema.safeParse(c.scene).success).toBe(true);
      for (const p of c.picks) expect(p.signals.map((s) => s.signal)).toContain('geometric_fit');
    }
    const first = out[0]!;
    expect(first.scene.objects.find((o) => o.category === 'bed')?.material_id).toBe('oak-natural');
    expect(first.picks[0]?.signals[0]).toMatchObject({ signal: 'style_match', score: 1 });
  });

  it('steps down to a smaller bed when a big one cannot fit', () => {
    const out = adaptRoom(bedroom({ w: 2_400, d: 3_000 }), { dna });
    const bed = out[0]?.scene.objects.find((o) => o.category === 'bed');
    expect(bed).toBeDefined();
    expect(bed!.width_mm).toBeLessThan(1_920);
  });

  it('supports bedrooms and, since TB-7, living rooms; other rooms get no candidate', () => {
    const kitchen = { ...bedroom(), room: { ...bedroom().room, room_type: 'kitchen' as const } };
    expect(adaptRoom(kitchen)).toEqual([]);
  });
});

describe('parseEdit', () => {
  const bench = objectFromLibrary('bench-4ft-rounded', 'bench-1', 1_800, 2_500);
  it('reads sizes, finishes, turns and replacements', () => {
    expect(parseEdit('Make this bench 3 feet wide', bench)).toMatchObject({
      ok: true,
      commands: [{ type: 'resize', id: 'bench-1', width_mm: 914 }],
    });
    expect(
      parseEdit('Use a darker wood finish but keep the rest of the room unchanged', bench),
    ).toMatchObject({
      ok: true,
      commands: [{ type: 'set_material', material_id: 'walnut-dark' }],
    });
    expect(parseEdit('rotate', bench)).toMatchObject({
      ok: true,
      commands: [{ type: 'rotate', rotation_deg: 90 }],
    });
    expect(parseEdit('replace with a sliding wardrobe', bench)).toMatchObject({
      ok: true,
      commands: [{ type: 'replace_item', catalog_id: 'wardrobe-sliding-2' }],
    });
    expect(parseEdit('make it nicer', bench).ok).toBe(false);
  });
});

describe('quantities and 3D view', () => {
  it('derives quantities with formulas and no rates', () => {
    const q = quantities(bedroom());
    expect(q.find((l) => l.id === 'floor')).toMatchObject({
      quantity: 15.12,
      unit: 'm²',
      depends_on_state: 'site_verified',
    });
    expect(q.every((l) => !('rate' in l))).toBe(true);
  });
  it('draws one top and four sides per object from the same scene', () => {
    const scene = withObjects(
      bedroom(),
      objectFromLibrary('bed-queen-panel', 'bed-1', 1_800, 1_050),
    );
    const faces = isometricFaces(scene);
    expect(faces.filter((f) => f.object_id === 'bed-1')).toHaveLength(5);
    expect(isometricFaces(scene, 1).filter((f) => f.object_id === null)).toHaveLength(3);
  });
});

describe('measurement states (D-TB-03)', () => {
  it('makes tape, laser and scan measurements site verified only when the person confirms on site', () => {
    for (const source of ['tape', 'laser', 'lidar_scan'] as const) {
      expect(stateForSource(source)).toBe('estimated');
      expect(stateForSource(source, false)).toBe('estimated');
      expect(stateForSource(source, true)).toBe('site_verified');
    }
    expect(stateForSource('pdf_scaled')).toBe('calibrated');
    expect(stateForSource('cad_import', true)).toBe('calibrated');
    expect(stateForSource('photo_estimate', true)).toBe('estimated');
  });

  it('records the confirmation on the measurement', () => {
    const scan = measurement(3_000, 'lidar_scan');
    expect(scan.state).toBe('estimated');
    expect(scan.on_site_confirmed).toBeUndefined();
    const confirmed = measurement(3_000, 'lidar_scan', { onSite: true, note: 'scanned' });
    expect(confirmed).toMatchObject({
      state: 'site_verified',
      on_site_confirmed: true,
      note: 'scanned',
    });
  });

  it('recomputes every state in a scene from its source and confirmation, without changing the input', () => {
    const blank = (onSite: boolean) =>
      createBlankScene({
        name: 'Study',
        roomType: 'study',
        width: measurement(3_000, 'tape', { onSite }),
        depth: measurement(3_000, 'tape', { onSite }),
        ceilingHeight: measurement(2_900, 'tape', { onSite }),
      });
    const claimed = structuredClone(blank(false));
    // A client claims "site verified" for a scan it never confirmed, and for an unconfirmed tape.
    claimed.room.width = { ...claimed.room.width, source: 'lidar_scan', state: 'site_verified' };
    claimed.room.depth = {
      ...claimed.room.depth,
      state: 'site_verified',
      on_site_confirmed: false,
    };
    const before = JSON.stringify(claimed);
    const fixed = normaliseSceneStates(claimed);
    expect(JSON.stringify(claimed)).toBe(before);
    expect(fixed.room.width.state).toBe('estimated');
    expect(fixed.room.depth.state).toBe('estimated');
    const ok = normaliseSceneStates(blank(true));
    expect(ok.room.width.state).toBe('site_verified');
    expect(DesignSceneSchema.safeParse(fixed).success).toBe(true);
  });
});
