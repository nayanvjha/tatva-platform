import {
  DesignSceneV2 as DesignSceneV2Schema,
  type DesignScene,
  type DesignSceneV2,
  type Opening,
} from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import {
  DXF_LAYERS,
  ENGINE,
  RULES_VERSION,
  createBlankScene,
  estimatedMeasurementCount,
  footprint,
  measurement,
  objectFromLibrary,
  outlineArea,
  roomOutline,
  sceneToDxf,
  sceneToGlb,
  triangulate,
  upgradeScene,
} from './index';

// TB-10 (D-TB-90, D-TB-91): the DXF and glTF exports, read back by small readers written here.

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

function bedroom(source: 'tape' | 'photo_estimate' = 'tape'): DesignScene {
  const m = (mm: number) => (source === 'tape' ? tape(mm) : measurement(mm, 'photo_estimate'));
  const scene = createBlankScene({
    name: 'Master bedroom',
    roomType: 'master_bedroom',
    width: m(source === 'tape' ? 3_600 : 3_080),
    depth: tape(4_200),
    ceilingHeight: tape(2_900),
  });
  return {
    ...scene,
    room: { ...scene.room, openings: [door, windowOpening] },
    objects: [
      objectFromLibrary('bed-queen-panel', 'bed-1', 1_800, 1_050),
      {
        ...objectFromLibrary('wardrobe-hinged-3', 'wardrobe-1', 300, 2_900),
        rotation_deg: 270,
      },
      { ...objectFromLibrary('side-table-round', 'side-1', 800, 225), material_id: 'teak-honey' },
    ],
  };
}

const column = (id: string, x: number, y: number) => ({
  id,
  kind: 'column' as const,
  x_mm: x,
  y_mm: y,
  width: tape(300),
  depth: tape(300),
});

/** 4.2 x 5.5 m living, 1.5 x 1.5 m notch at the north-east corner, a column and a beam. */
function lLiving(): DesignSceneV2 {
  const base = upgradeScene(
    createBlankScene({
      name: 'L living',
      roomType: 'living',
      width: tape(4_200),
      depth: tape(5_500),
      ceilingHeight: tape(2_900),
    }),
  );
  return {
    ...base,
    room: {
      ...base.room,
      shape: 'l_shape',
      notches: [{ corner: 'ne', width: tape(1_500), depth: tape(1_500) }],
      openings: [{ ...door, offset_mm: 1_200 }],
    },
    structure: [
      column('col-1', 150, 3_000),
      {
        id: 'beam-1',
        kind: 'beam',
        axis: 'x',
        offset_mm: 3_500,
        width_mm: 230,
        depth_below: measurement(450, 'photo_estimate'),
      },
    ],
    services: [
      {
        id: 'svc-1',
        kind: 'switch_board',
        wall: 'west',
        position: tape(1_200),
        height_mm: 1_200,
      },
    ],
    objects: [
      { ...objectFromLibrary('sofa-3-seat', 'sofa-1', 750, 2_300), rotation_deg: 270 },
      objectFromLibrary('coffee-table-round', 'table-1', 1_800, 2_300),
    ],
  };
}

// ---------------------------------------------------------------------------------------------
// A small DXF reader: group code and value pairs, sections, layers and entities.

interface Entity {
  type: string;
  codes: [number, string][];
}
const get = (e: Entity, code: number) => e.codes.find(([c]) => c === code)?.[1];
const num = (e: Entity, code: number) => Number(get(e, code));

function readDxf(text: string) {
  const lines = text.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  expect(lines.length % 2).toBe(0);
  const pairs: [number, string][] = [];
  for (let i = 0; i < lines.length; i += 2) {
    const code = Number(lines[i]!.trim());
    expect(Number.isInteger(code)).toBe(true);
    pairs.push([code, lines[i + 1]!]);
  }
  const sections = new Map<string, Entity[]>();
  let current: Entity[] | null = null;
  let entity: Entity | null = null;
  for (let i = 0; i < pairs.length; i++) {
    const [code, value] = pairs[i]!;
    if (code === 0 && value === 'SECTION') {
      const [, name] = pairs[++i]!;
      current = [];
      sections.set(name, current);
      entity = null;
      continue;
    }
    if (code === 0 && (value === 'ENDSEC' || value === 'EOF')) {
      current = null;
      entity = null;
      continue;
    }
    if (!current) continue;
    if (code === 0) {
      entity = { type: value, codes: [] };
      current.push(entity);
    } else if (entity) {
      entity.codes.push([code, value]);
    } else {
      current.push({ type: '(header)', codes: [[code, value]] });
    }
  }
  return { pairs, sections };
}

const close = (a: number, b: number, tol = 0.01) => Math.abs(a - b) <= tol;

function lines(entities: Entity[], layer: string) {
  return entities
    .filter((e) => e.type === 'LINE' && get(e, 8) === layer)
    .map((e) => ({ a: { x: num(e, 10), y: num(e, 20) }, b: { x: num(e, 11), y: num(e, 21) } }));
}
function texts(entities: Entity[], layer: string) {
  return entities.filter((e) => e.type === 'TEXT' && get(e, 8) === layer).map((e) => get(e, 1)!);
}

describe('DXF export (D-TB-90)', () => {
  it('writes R12 with the seven layers and the units note', () => {
    // W1.05: R2000 is the default; R12 is one option away and keeps this structure.
    const dxf = sceneToDxf(bedroom(), { version: 'R12' });
    const { pairs, sections } = readDxf(dxf);
    expect(pairs[pairs.length - 1]).toEqual([0, 'EOF']);
    expect([...sections.keys()]).toEqual(['HEADER', 'TABLES', 'ENTITIES']);
    const header = sections.get('HEADER')!.flatMap((e) => e.codes);
    const ver = header.findIndex(([c, v]) => c === 9 && v === '$ACADVER');
    expect(header[ver + 1]).toEqual([1, 'AC1009']);
    const layers = sections
      .get('TABLES')!
      .filter((e) => e.type === 'LAYER')
      .map((e) => get(e, 2));
    expect(layers).toEqual(DXF_LAYERS.map((l) => l.name));
    expect(layers).toEqual([
      'WALLS',
      'OPENINGS',
      'STRUCTURE',
      'SERVICES',
      'FURNITURE',
      'DIMS',
      'NOTES',
    ]);
    const entities = sections.get('ENTITIES')!;
    expect(new Set(entities.map((e) => e.type))).toEqual(new Set(['LINE', 'TEXT']));
    // Every entity is on a layer of the table.
    for (const e of entities) expect(layers).toContain(get(e, 8));
    expect(texts(entities, 'NOTES')[0]).toBe(
      `Units: millimetres. Tatva ${ENGINE} ${RULES_VERSION}. Sizes marked est. are estimates.`,
    );
    expect(/[^\x20-\x7E\n]/.test(dxf)).toBe(false);
  });

  it('WALLS lines span exactly the room width and depth', () => {
    const { sections } = readDxf(sceneToDxf(bedroom()));
    const walls = lines(sections.get('ENTITIES')!, 'WALLS');
    expect(walls).toHaveLength(4);
    const xs = walls.flatMap((l) => [l.a.x, l.b.x]);
    const ys = walls.flatMap((l) => [l.a.y, l.b.y]);
    expect([Math.min(...xs), Math.max(...xs)]).toEqual([0, 3_600]);
    expect([Math.min(...ys), Math.max(...ys)]).toEqual([0, 4_200]);
  });

  it('draws the notch of an L room, with y flipped (y_dxf = D - y)', () => {
    const scene = lLiving();
    const { sections } = readDxf(sceneToDxf(scene));
    const entities = sections.get('ENTITIES')!;
    const walls = lines(entities, 'WALLS');
    const outline = roomOutline(scene);
    expect(walls).toHaveLength(outline.length);
    expect(outline).toHaveLength(6);
    walls.forEach((l, i) => {
      expect(l.a).toEqual({ x: outline[i]!.x, y: 5_500 - outline[i]!.y });
    });
    // The notch corner (plan 2,700, 1,500) is a wall corner at DXF (2,700, 4,000).
    expect(walls.some((l) => l.a.x === 2_700 && l.a.y === 4_000)).toBe(true);
    expect(walls.some((l) => l.a.x === 4_200 && l.a.y === 4_000)).toBe(true);
    const xs = walls.flatMap((l) => [l.a.x, l.b.x]);
    const ys = walls.flatMap((l) => [l.a.y, l.b.y]);
    expect([Math.min(...xs), Math.max(...xs)]).toEqual([0, 4_200]);
    expect([Math.min(...ys), Math.max(...ys)]).toEqual([0, 5_500]);
    // Each outline edge is dimensioned: 4,200 less the notch is 2,700, the notch is 1,500.
    const dims = texts(entities, 'DIMS');
    for (const v of ['4200', '5500', '2700', '1500', '4000']) expect(dims).toContain(v);
    // Structure and services are on their layers with their sizes.
    expect(lines(entities, 'STRUCTURE').length).toBe(8);
    const structure = texts(entities, 'STRUCTURE');
    expect(structure).toContain('Column 300 x 300');
    expect(structure).toContain('Beam 230 wide, 450 est. below ceiling');
    expect(
      entities.filter((e) => get(e, 8) === 'STRUCTURE' && get(e, 6) === 'DASHED'),
    ).toHaveLength(4);
    expect(lines(entities, 'SERVICES')).toHaveLength(2);
    expect(texts(entities, 'SERVICES')).toEqual(['switch board at 1200, 1200 high']);
    expect(lines(entities, 'OPENINGS')).toHaveLength(3);
    expect(texts(entities, 'OPENINGS')).toEqual(['Door 900']);
  });

  it('puts every object footprint on FURNITURE with its name', () => {
    for (const scene of [bedroom(), lLiving()]) {
      const { sections } = readDxf(sceneToDxf(scene));
      const entities = sections.get('ENTITIES')!;
      const furniture = lines(entities, 'FURNITURE');
      expect(furniture).toHaveLength(4 * scene.objects.length);
      const names = texts(entities, 'FURNITURE');
      const D = scene.room.depth.value_mm;
      for (const o of scene.objects) {
        expect(names).toContain(o.label);
        for (const c of footprint(o)) {
          expect(
            furniture.some((l) => close(l.a.x, c.x) && close(l.a.y, D - c.y)),
            `${o.id} corner ${c.x},${c.y}`,
          ).toBe(true);
        }
      }
    }
  });

  it('marks estimated sizes with " est." and tape sizes without', () => {
    const estimated = readDxf(sceneToDxf(bedroom('photo_estimate'))).sections.get('ENTITIES')!;
    const dims = texts(estimated, 'DIMS');
    expect(dims).toContain('3080 est.');
    expect(dims).toContain('4200');
    const measured = readDxf(sceneToDxf(bedroom())).sections.get('ENTITIES')!;
    expect(measured.filter((e) => e.type === 'TEXT' && get(e, 8) !== 'NOTES')).not.toHaveLength(0);
    for (const e of measured) {
      if (e.type === 'TEXT' && get(e, 8) !== 'NOTES') expect(get(e, 1)).not.toContain('est.');
    }
    expect(estimatedMeasurementCount(bedroom('photo_estimate'))).toBe(1);
    expect(estimatedMeasurementCount(bedroom())).toBe(0);
  });

  it('writes furniture as blocks and inserts with { furniture: "blocks" } (DS-062)', () => {
    const scene = lLiving();
    const { sections } = readDxf(sceneToDxf(scene, { furniture: 'blocks', version: 'R12' }));
    expect([...sections.keys()]).toEqual(['HEADER', 'TABLES', 'BLOCKS', 'ENTITIES']);
    const blocks = sections
      .get('BLOCKS')!
      .filter((e) => e.type === 'BLOCK')
      .map((e) => get(e, 2));
    expect(blocks).toEqual([
      'FURN_COFFEE_TABLE_ROUND_900X900',
      expect.stringMatching(/^FURN_SOFA_3_SEAT_/),
    ]);
    const entities = sections.get('ENTITIES')!;
    const inserts = entities.filter((e) => e.type === 'INSERT');
    expect(inserts).toHaveLength(scene.objects.length);
    for (const e of inserts) expect(blocks).toContain(get(e, 2));
    expect(lines(entities, 'FURNITURE')).toHaveLength(0);
    expect(texts(entities, 'FURNITURE')).toEqual(
      [...scene.objects].sort((a, b) => (a.id < b.id ? -1 : 1)).map((o) => o.label),
    );
  });

  it('writes R2000 by default, with the millimetre header and the same sections plus CLASSES and OBJECTS (W1.05)', () => {
    const { sections } = readDxf(sceneToDxf(bedroom()));
    expect([...sections.keys()]).toEqual([
      'HEADER',
      'CLASSES',
      'TABLES',
      'BLOCKS',
      'ENTITIES',
      'OBJECTS',
    ]);
    const header = sections.get('HEADER')!.flatMap((e) => e.codes);
    const at = (name: string) => header[header.findIndex(([c, v]) => c === 9 && v === name) + 1];
    expect(at('$ACADVER')).toEqual([1, 'AC1015']);
    expect(at('$INSUNITS')).toEqual([70, '4']);
  });

  it('is deterministic and the same for a v1 scene and its upgrade', () => {
    const scene = bedroom();
    expect(sceneToDxf(scene)).toBe(sceneToDxf(scene));
    expect(sceneToDxf(scene)).toBe(sceneToDxf(upgradeScene(scene)));
    expect(sceneToDxf(lLiving())).toBe(sceneToDxf(lLiving()));
  });
});

// ---------------------------------------------------------------------------------------------
// A small GLB reader.

interface Gltf {
  asset: { version: string; generator: string };
  nodes: { name: string; mesh?: number; children?: number[]; extras?: Record<string, unknown> }[];
  meshes: {
    primitives: { attributes: Record<string, number>; indices: number; material: number }[];
  }[];
  materials: { name: string; pbrMetallicRoughness: { baseColorFactor: number[] } }[];
  accessors: {
    bufferView: number;
    componentType: number;
    count: number;
    type: string;
    min?: number[];
    max?: number[];
  }[];
  bufferViews: { buffer: number; byteOffset: number; byteLength: number }[];
  buffers: { byteLength: number }[];
}

function readGlb(bytes: Uint8Array) {
  const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  expect(dv.getUint32(0, true)).toBe(0x46546c67);
  expect(String.fromCharCode(...bytes.slice(0, 4))).toBe('glTF');
  expect(dv.getUint32(4, true)).toBe(2);
  expect(dv.getUint32(8, true)).toBe(bytes.length);
  const jsonLength = dv.getUint32(12, true);
  expect(dv.getUint32(16, true)).toBe(0x4e4f534a);
  expect(jsonLength % 4).toBe(0);
  const jsonText = Buffer.from(bytes.slice(20, 20 + jsonLength)).toString('utf8');
  expect(jsonText.trimEnd().endsWith('}')).toBe(true);
  // Padding is spaces.
  expect(/^[^ ]*\}( *)$/.test(jsonText.slice(jsonText.lastIndexOf('}')))).toBe(true);
  const gltf = JSON.parse(jsonText) as Gltf;
  const binAt = 20 + jsonLength;
  expect(binAt % 4).toBe(0);
  const binLength = dv.getUint32(binAt, true);
  expect(dv.getUint32(binAt + 4, true)).toBe(0x004e4942);
  expect(binLength % 4).toBe(0);
  expect(binAt + 8 + binLength).toBe(bytes.length);
  expect(gltf.buffers[0]!.byteLength).toBe(binLength);
  const bin = bytes.slice(binAt + 8, binAt + 8 + binLength);
  const floats = (accessor: number) => {
    const a = gltf.accessors[accessor]!;
    const v = gltf.bufferViews[a.bufferView]!;
    expect(v.byteOffset % 4).toBe(0);
    return new Float32Array(
      bin.buffer.slice(bin.byteOffset + v.byteOffset, bin.byteOffset + v.byteOffset + v.byteLength),
    );
  };
  return { gltf, floats };
}

function positionBounds(gltf: Gltf) {
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (const m of gltf.meshes) {
    for (const p of m.primitives) {
      const a = gltf.accessors[p.attributes.POSITION!]!;
      for (let i = 0; i < 3; i++) {
        min[i] = Math.min(min[i]!, a.min![i]!);
        max[i] = Math.max(max[i]!, a.max![i]!);
      }
    }
  }
  return { min, max };
}

describe('glTF export (D-TB-91)', () => {
  it('writes a valid GLB header, aligned chunks and parseable JSON', () => {
    const { gltf } = readGlb(sceneToGlb(bedroom()));
    expect(gltf.asset).toEqual({ version: '2.0', generator: `Tatva design ${ENGINE}` });
    for (const a of gltf.accessors) {
      expect(a.min, 'accessor min').toBeDefined();
      expect(a.max, 'accessor max').toBeDefined();
      expect(a.min).toHaveLength(a.type === 'VEC3' ? 3 : 1);
    }
    for (const m of gltf.meshes) {
      const p = m.primitives[0]!;
      expect(gltf.accessors[p.attributes.POSITION!]!.type).toBe('VEC3');
      expect(gltf.accessors[p.attributes.NORMAL!]!.count).toBe(
        gltf.accessors[p.attributes.POSITION!]!.count,
      );
      const idx = gltf.accessors[p.indices]!;
      expect([5123, 5125]).toContain(idx.componentType);
      expect(idx.max![0]).toBeLessThan(gltf.accessors[p.attributes.POSITION!]!.count);
      expect(gltf.materials[p.material]).toBeDefined();
    }
  });

  it('POSITION bounds are the room in metres: width, ceiling height, depth', () => {
    for (const [scene, w, h, d] of [
      [bedroom(), 3.6, 2.9, 4.2],
      [lLiving(), 4.2, 2.9, 5.5],
    ] as const) {
      const { gltf } = readGlb(sceneToGlb(scene));
      const { min, max } = positionBounds(gltf);
      for (const v of min) expect(Math.abs(v)).toBeLessThanOrEqual(0.001);
      expect(Math.abs(max[0]! - w)).toBeLessThanOrEqual(0.001);
      expect(Math.abs(max[1]! - h)).toBeLessThanOrEqual(0.001);
      expect(Math.abs(max[2]! - d)).toBeLessThanOrEqual(0.001);
    }
  });

  it('accessor min and max match the data, and the floor covers the outline area', () => {
    const scene = lLiving();
    const { gltf, floats } = readGlb(sceneToGlb(scene));
    for (const m of gltf.meshes) {
      const acc = m.primitives[0]!.attributes.POSITION!;
      const data = floats(acc);
      const a = gltf.accessors[acc]!;
      for (let axis = 0; axis < 3; axis++) {
        let lo = Infinity;
        let hi = -Infinity;
        for (let i = axis; i < data.length; i += 3) {
          lo = Math.min(lo, data[i]!);
          hi = Math.max(hi, data[i]!);
        }
        expect(a.min![axis]).toBe(lo);
        expect(a.max![axis]).toBe(hi);
      }
    }
    const floorNode = gltf.nodes.find((n) => n.extras?.kind === 'floor')!;
    const pos = floats(gltf.meshes[floorNode.mesh!]!.primitives[0]!.attributes.POSITION!);
    let area = 0;
    for (let i = 0; i < pos.length; i += 9) {
      const [ax, az, bx, bz, cx, cz] = [
        pos[i]!,
        pos[i + 2]!,
        pos[i + 3]!,
        pos[i + 5]!,
        pos[i + 6]!,
        pos[i + 8]!,
      ];
      area += Math.abs((bx - ax) * (cz - az) - (bz - az) * (cx - ax)) / 2;
    }
    expect(area).toBeCloseTo(outlineArea(scene) / 1e6, 4);
    expect(triangulate(roomOutline(scene))).toHaveLength(4);
  });

  it('names one node per object with its id, and marks estimated sizes in extras', () => {
    const scene = bedroom();
    const { gltf } = readGlb(sceneToGlb(scene));
    for (const o of scene.objects) {
      const node = gltf.nodes.find((n) => n.name.startsWith(`${o.id} `));
      expect(node?.name).toBe(`${o.id} ${o.label}`);
      expect(node?.extras).toMatchObject({ object_id: o.id, kind: o.category, estimated: false });
      expect(node?.mesh).toBeDefined();
    }
    expect(gltf.nodes.filter((n) => n.extras?.kind === 'wall')).toHaveLength(4);
    const root = gltf.nodes[gltf.nodes.length - 1]!;
    expect(root.children).toHaveLength(gltf.nodes.length - 1);
    expect(root.extras).toMatchObject({ units: 'metres', engine: ENGINE, estimated_count: 0 });
    // One material per colour: teak side table, oak bed, laminate wardrobe, floor, ivory walls.
    const fills = gltf.materials.map((m) => m.pbrMetallicRoughness.baseColorFactor.join(','));
    expect(new Set(fills).size).toBe(fills.length);

    const est = readGlb(sceneToGlb(bedroom('photo_estimate'))).gltf;
    for (const o of scene.objects) {
      expect(est.nodes.find((n) => n.extras?.object_id === o.id)?.extras?.estimated).toBe(true);
    }
    expect(est.nodes.find((n) => n.extras?.kind === 'floor')?.extras?.estimated).toBe(true);
    expect(est.nodes[est.nodes.length - 1]!.extras?.estimated_count).toBe(1);

    const l = readGlb(sceneToGlb(lLiving())).gltf;
    expect(l.nodes.find((n) => n.name === 'beam-1 Beam')?.extras).toMatchObject({
      kind: 'beam',
      estimated: true,
    });
    expect(l.nodes.find((n) => n.name === 'col-1 Column')?.extras).toMatchObject({
      kind: 'column',
      estimated: false,
    });
    expect(l.nodes.filter((n) => n.extras?.kind === 'wall')).toHaveLength(6);
  });

  it('cuts openings out of their wall', () => {
    const { gltf, floats } = readGlb(sceneToGlb(bedroom()));
    const south = gltf.nodes.find((n) => n.name.includes('(south)'))!;
    expect(south.extras?.openings).toEqual(['door-1']);
    const pos = floats(gltf.meshes[south.mesh!]!.primitives[0]!.attributes.POSITION!);
    // No triangle of the south wall lies inside the door (x 2.3 to 3.2 m, below 2.1 m).
    for (let i = 0; i < pos.length; i += 9) {
      const cx = (pos[i]! + pos[i + 3]! + pos[i + 6]!) / 3;
      const cy = (pos[i + 1]! + pos[i + 4]! + pos[i + 7]!) / 3;
      expect(cx > 2.3 && cx < 3.2 && cy < 2.1).toBe(false);
    }
  });

  it('is deterministic, and a v1 scene exports the same bytes as its upgrade', () => {
    const scene = bedroom();
    expect(DesignSceneV2Schema.safeParse(lLiving()).success).toBe(true);
    expect(sceneToGlb(scene)).toEqual(sceneToGlb(scene));
    expect(
      Buffer.from(sceneToGlb(scene)).equals(Buffer.from(sceneToGlb(upgradeScene(scene)))),
    ).toBe(true);
    expect(Buffer.from(sceneToGlb(lLiving())).equals(Buffer.from(sceneToGlb(lLiving())))).toBe(
      true,
    );
  });
});
