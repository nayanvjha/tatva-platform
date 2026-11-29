import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import type { PlanFurniture, PlanScene } from '@tatva/contracts';
import DxfParser from 'dxf-parser';
import { PLAN_PRECISION_SENTENCE } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { DXF_LAYERS, outlineSegments, sceneToDxf } from '../export-dxf';
import { footprint, type Point, rotatePoint } from '../geometry';
import { upgradeScene } from '../outline';
import { analysePlan, applyPlanCommand, createBlankPlan, wallBands } from '../plan';
import { PLAN_DXF_DISCLAIMER, PLAN_DXF_LAYERS, planDxf, planDxfByLevel } from '../plan/dxf';
import { planBounds } from '../plan/outputs';
import { loop, planFrom } from '../plan/fixtures/angled-plans';
import { groundBox, twoFloorsWithStair } from '../plan/fixtures/two-floor';
import { ROOM_GOLDEN_FIXTURES, bedroom, lLiving } from './__fixtures__/room-scenes';
import { furnitureBlockName } from './furniture';
import { DXF_LAYER_STANDARD, DXF_LINETYPES } from './layers';
import { ascii, blockName, num } from './writer';

/**
 * DS-062 step 16: every DXF Tatva writes, read back by a real parser (`dxf-parser` 1.1.2, MIT, a
 * dev dependency only; D-DS-216): layer tables, entity layers, line endpoints against the
 * engine's geometry (within 0.01 mm), text values and block references.
 */

interface Vertex {
  x: number;
  y: number;
}
interface Entity {
  type: string;
  layer: string;
  vertices?: Vertex[];
  text?: string;
  name?: string;
  position?: Vertex;
  rotation?: number;
}
interface Parsed {
  header: Record<string, unknown>;
  tables: { layer: { layers: Record<string, { name: string; colorIndex: number }> } };
  blocks: Record<string, { name: string; entities?: Entity[] }>;
  entities: Entity[];
}

function parse(text: string): Parsed {
  const out = new DxfParser().parseSync(text) as unknown as Parsed | null;
  if (!out) throw new Error('The parser returned nothing');
  return { ...out, blocks: out.blocks ?? {} };
}

const close = (a: number, b: number, tol = 0.01) => Math.abs(a - b) <= tol;
const closePt = (a: Vertex, b: Point) => close(a.x, b.x) && close(a.y, b.y);
/** The drawing's own layers (R2000 files also hold the required layer "0"). */
const layerNames = (d: Parsed) => Object.keys(d.tables.layer.layers).filter((n) => n !== '0');
/** The drawing's own blocks (R2000 files also hold *Model_Space and *Paper_Space). */
const blockNames = (d: Parsed) => Object.keys(d.blocks).filter((n) => !n.startsWith('*'));
const linesOn = (d: Parsed, layer: string) =>
  d.entities.filter((e) => e.type === 'LINE' && e.layer === layer);
const textsOn = (d: Parsed, layer: string) =>
  d.entities.filter((e) => e.type === 'TEXT' && e.layer === layer).map((e) => e.text!);

/** Every entity's layer (and every block entity's) is in the file's layer table. */
function expectLayersDeclared(d: Parsed) {
  const names = layerNames(d);
  for (const e of d.entities) expect(names, `${e.type} on ${e.layer}`).toContain(e.layer);
  for (const b of Object.values(d.blocks))
    for (const e of b.entities ?? []) expect(names).toContain(e.layer);
}

/** Every INSERT names a defined BLOCK. */
function expectInsertsDefined(d: Parsed) {
  for (const e of d.entities.filter((x) => x.type === 'INSERT'))
    expect(blockNames(d), e.name).toContain(e.name);
}

/** Each expected segment (DXF frame) is drawn as a LINE on the layer, either way round. */
function expectSegments(d: Parsed, layer: string, segments: [Point, Point][]) {
  const lines = linesOn(d, layer);
  for (const [a, b] of segments) {
    const hit = lines.some(
      (l) =>
        (closePt(l.vertices![0]!, a) && closePt(l.vertices![1]!, b)) ||
        (closePt(l.vertices![0]!, b) && closePt(l.vertices![1]!, a)),
    );
    expect(hit, `${layer} line ${a.x},${a.y} to ${b.x},${b.y}`).toBe(true);
  }
}

/** The DXF segments of a level's wall pieces, flipped as the plan writer flips. */
function wallSegments(scene: PlanScene, levelId?: string): [Point, Point][] {
  const maxY = planBounds(scene).maxY;
  const P = (p: Point) => ({ x: p.x, y: maxY - p.y });
  return wallBands(scene, analysePlan(scene, levelId), levelId).flatMap((b) =>
    b.pieces.flatMap((piece) =>
      piece.map((p, i) => [P(p), P(piece[(i + 1) % piece.length]!)] as [Point, Point]),
    ),
  );
}

function withFurniture(plan: PlanScene): PlanScene {
  const item = (id: string, x: number, y: number, rot: number): PlanFurniture => ({
    id,
    level_id: plan.levels[0]!.id,
    item: { kind: 'demo_template', ref: 'sofa-3', variant_ref: null, label: 'Sofa' },
    category: 'sofa',
    x_mm: x,
    y_mm: y,
    rotation_deg: rot,
    size: { width_mm: 2_000, depth_mm: 900, height_mm: 800, source: 'demo_template', note: null },
    elevation_mm: 0,
    front_access: 'seat',
    floor_layer: false,
    layer_id: null,
    locked: false,
  });
  return { ...plan, furniture: [item('f2', 5_000, 4_000, 90), item('f1', 2_000, 1_500, 0)] };
}

describe('layer standard (DS-062)', () => {
  it('is a superset of the room layers with their colours, each with a meaning', () => {
    for (const l of DXF_LAYERS) {
      const s = DXF_LAYER_STANDARD.find((x) => x.name === l.name);
      expect(s, l.name).toBeDefined();
      expect(s!.color).toBe(l.color);
    }
    expect(DXF_LAYER_STANDARD.map((l) => l.name)).toEqual([
      ...DXF_LAYERS.map((l) => l.name),
      'ROOMS',
      'STAIRS',
      'DIMENSIONS',
    ]);
    for (const l of DXF_LAYER_STANDARD) expect(l.meaning.length).toBeGreaterThan(10);
    expect(DXF_LINETYPES.map((l) => l.name)).toEqual(['CONTINUOUS', 'DASHED']);
    // Every plan layer comes from the standard; TEXT is retired.
    for (const name of PLAN_DXF_LAYERS)
      expect(DXF_LAYER_STANDARD.map((l) => l.name)).toContain(name);
    expect(PLAN_DXF_LAYERS).not.toContain('TEXT');
  });
});

describe('room DXF read back by the parser', () => {
  for (const [f, version] of ROOM_GOLDEN_FIXTURES.flatMap((x) =>
    (['R2000', 'R12'] as const).map((v) => [x, v] as const),
  )) {
    it(`${f.name} (${version}): layers, wall lines and notes`, () => {
      const scene = upgradeScene(f.scene());
      const d = parse(sceneToDxf(f.scene(), version === 'R12' ? { version } : {}));
      // W1.05: R2000 by default, with $INSUNITS 4 (millimetres); R12 when asked, with no units.
      expect(d.header.$ACADVER).toBe(version === 'R12' ? 'AC1009' : 'AC1015');
      expect(d.header.$INSUNITS).toBe(version === 'R12' ? undefined : 4);
      expect(layerNames(d)).toEqual(DXF_LAYERS.map((l) => l.name));
      expectLayersDeclared(d);
      const D = scene.room.depth.value_mm;
      expectSegments(
        d,
        'WALLS',
        outlineSegments(scene).map((s) => [
          { x: s.a.x, y: D - s.a.y },
          { x: s.b.x, y: D - s.b.y },
        ]),
      );
      expect(linesOn(d, 'WALLS')).toHaveLength(outlineSegments(scene).length);
      expect(textsOn(d, 'NOTES')[1]).toBe(`${scene.room.name}: ceiling height 2900`);
      for (const o of scene.objects) expect(textsOn(d, 'FURNITURE')).toContain(o.label);
    });
  }

  it('furniture blocks: one block per kind and size, inserts that land on the footprints', () => {
    for (const scene of [upgradeScene(bedroom()), lLiving()]) {
      const text = sceneToDxf(scene, { furniture: 'blocks' });
      const d = parse(text);
      expectLayersDeclared(d);
      expectInsertsDefined(d);
      expect(linesOn(d, 'FURNITURE')).toHaveLength(0);
      const inserts = d.entities.filter((e) => e.type === 'INSERT');
      expect(inserts).toHaveLength(scene.objects.length);
      const D = scene.room.depth.value_mm;
      for (const o of scene.objects) {
        const ins = inserts.find((e) => closePt(e.position!, { x: o.x_mm, y: D - o.y_mm }))!;
        expect(ins, o.id).toBeDefined();
        const block = d.blocks[ins.name!]!;
        // The block's corners, turned and moved by the insert, are the footprint's corners.
        const corners = (block.entities ?? []).map((l) => l.vertices![0]!);
        const placed = corners.map((c) => {
          const p = rotatePoint(c, ins.rotation ?? 0);
          return { x: p.x + ins.position!.x, y: p.y + ins.position!.y };
        });
        for (const c of footprint(o)) {
          expect(
            placed.some((p) => closePt(p, { x: c.x, y: D - c.y })),
            `${o.id} corner ${c.x},${c.y}`,
          ).toBe(true);
        }
      }
      // The default stays lines, byte for byte the TB-10 output.
      expect(sceneToDxf(scene, { furniture: 'lines' })).toBe(sceneToDxf(scene));
    }
  });
});

describe('plan DXF read back by the parser', () => {
  it('one level: the plan layers, wall faces, rooms, dimensions and notes', () => {
    const plan = groundBox('Villa');
    const [file, ...rest] = planDxfByLevel(plan, { status: 'Rule checked' });
    expect(rest).toHaveLength(0);
    expect(file!.level_name).toBe('Ground floor');
    expect(file!.filename_suffix).toBe('ground-floor');
    expect(file!.dxf).toBe(planDxf(plan, null, { status: 'Rule checked' }));
    const d = parse(file!.dxf);
    // W1.05: R2000 by default, millimetres in the header.
    expect(d.header.$ACADVER).toBe('AC1015');
    expect(d.header.$INSUNITS).toBe(4);
    expect(d.header.$MEASUREMENT).toBe(1);
    const r12 = planDxf(plan, null, { status: 'Rule checked', version: 'R12' });
    expect(parse(r12).header.$ACADVER).toBe('AC1009');
    expect(r12).not.toContain('$INSUNITS');
    expect(layerNames(d)).toEqual([...PLAN_DXF_LAYERS]);
    expectLayersDeclared(d);
    expectSegments(d, 'WALLS', wallSegments(plan));
    expect(textsOn(d, 'ROOMS')).toContain('Living');
    const dims = textsOn(d, 'DIMS');
    expect(dims).toContain('8000 est.');
    expect(dims).toContain('6000 est.');
    expect(textsOn(d, 'NOTES')).toEqual([
      expect.stringMatching(/^Units: millimetres\. Tatva Plan Studio, rules plan-rules-/),
      'Villa: Ground floor',
      'Status: Rule checked',
      PLAN_DXF_DISCLAIMER,
      PLAN_PRECISION_SENTENCE,
    ]);
  });

  it('two levels: two files, each with only its own walls and its stair symbol', () => {
    let plan = twoFloorsWithStair();
    plan = applyPlanCommand(plan, {
      type: 'add_wall',
      a: { x: 4_000, y: 0 },
      b: { x: 4_000, y: 6_000 },
      level_id: plan.levels[1]!.id,
    });
    const files = planDxfByLevel(plan);
    expect(files.map((f) => [f.level_name, f.filename_suffix])).toEqual([
      ['Ground floor', 'ground-floor'],
      ['First floor', 'first-floor'],
    ]);
    for (const f of files) {
      const d = parse(f.dxf);
      expectLayersDeclared(d);
      const own = wallSegments(plan, f.level_id);
      expectSegments(d, 'WALLS', own);
      expect(linesOn(d, 'WALLS')).toHaveLength(own.length);
      expect(textsOn(d, 'NOTES')[1]).toBe(`Two floors: ${f.level_name}`);
    }
    const [ground, first] = files.map((f) => parse(f.dxf));
    expect(linesOn(first!, 'WALLS').length).toBeGreaterThan(linesOn(ground!, 'WALLS').length);
    expect(textsOn(ground!, 'STAIRS')).toEqual(['UP']);
    expect(textsOn(first!, 'STAIRS')).toEqual(['DN']);
    // Both files share one frame, so they stack when overlaid.
    expect(ground!.header.$EXTMIN).toEqual(first!.header.$EXTMIN);
  });

  it('angled walls: wall faces exact and dimensions along each wall', () => {
    const pts: [number, number][] = [
      [0, 0],
      [6_000, 0],
      [8_000, 3_000],
      [6_000, 6_000],
      [0, 6_000],
    ];
    const plan = planFrom(loop(pts), [{ name: 'Hall', at: [3_000, 3_000] }], 'Angled');
    const d = parse(planDxf(plan));
    expectLayersDeclared(d);
    expectSegments(d, 'WALLS', wallSegments(plan));
    const len = Math.round(Math.hypot(2_000, 3_000));
    expect(textsOn(d, 'DIMS')).toContain(`${len} est.`);
    // A DIMS line parallel to the angled wall (direction 2000, 3000 up to 2000, -3000 in DXF).
    const parallel = linesOn(d, 'DIMS').some((l) => {
      const [a, b] = l.vertices!;
      const dx = b!.x - a!.x;
      const dy = b!.y - a!.y;
      return (
        close(Math.hypot(dx, dy), Math.hypot(2_000, 3_000), 0.5) &&
        close(dx * 3_000 + dy * 2_000, 0, 1)
      );
    });
    expect(parallel).toBe(true);
    const angledText = d.entities.find((e) => e.type === 'TEXT' && e.text === `${len} est.`)!;
    expect(angledText.rotation).toBeDefined();
  });

  it('furniture: blocks defined once per kind and size, inserts at the flipped centres', () => {
    const plan = withFurniture(groundBox());
    const d = parse(planDxf(plan));
    expectLayersDeclared(d);
    expectInsertsDefined(d);
    expect(blockNames(d)).toEqual(['FURN_SOFA_3_2000X900']);
    const maxY = planBounds(plan).maxY;
    const inserts = d.entities.filter((e) => e.type === 'INSERT');
    expect(inserts.map((e) => [e.position!.x, e.position!.y, e.rotation ?? 0])).toEqual([
      [2_000, maxY - 1_500, 0],
      [5_000, maxY - 4_000, 270],
    ]);
    expect(textsOn(d, 'FURNITURE')).toEqual(['Sofa', 'Sofa']);
  });

  it('an empty plan and a plan with no levels give one notes-only file', () => {
    const blank = createBlankPlan('Blank');
    const files = planDxfByLevel(blank);
    expect(files).toHaveLength(1);
    expect(files[0]!.empty).toBe(true);
    const d = parse(files[0]!.dxf);
    expect(new Set(d.entities.map((e) => e.layer))).toEqual(new Set(['NOTES']));
    const none = planDxfByLevel({ ...blank, levels: [] });
    expect(none).toHaveLength(1);
    expect(new Set(parse(none[0]!.dxf).entities.map((e) => e.layer))).toEqual(new Set(['NOTES']));
  });

  it('counts a wall whose node is missing as skipped instead of throwing', () => {
    const plan = groundBox();
    const broken: PlanScene = {
      ...plan,
      walls: [...plan.walls, { ...plan.walls[0]!, id: 'wx', a: 'nmissing' }],
    };
    const [file] = planDxfByLevel(broken);
    expect(file!.skipped).toBe(1);
    expectLayersDeclared(parse(file!.dxf));
  });

  it('is deterministic: the same plan gives the same bytes, whatever the array order', () => {
    const plan = withFurniture(twoFloorsWithStair());
    const once = planDxfByLevel(plan);
    expect(planDxfByLevel(plan)).toEqual(once);
    const shuffled: PlanScene = {
      ...plan,
      walls: [...plan.walls].reverse(),
      rooms: [...plan.rooms].reverse(),
      openings: [...plan.openings].reverse(),
      furniture: [...plan.furniture].reverse(),
    };
    expect(planDxfByLevel(shuffled).map((f) => f.dxf)).toEqual(once.map((f) => f.dxf));
  });
});

describe('text and names cannot break the file', () => {
  it('a name holding group codes stays one TEXT value', () => {
    const evil = 'Evil\n0\nEOF';
    const plan = groundBox(evil.replace(/\n/g, ' '));
    const named: PlanScene = {
      ...plan,
      name: evil,
      rooms: plan.rooms.map((r) => ({ ...r, name: evil })),
    };
    const text = planDxf(named);
    expect(text.split('\n').filter((l) => l === 'EOF')).toHaveLength(1);
    expect(text.trimEnd().endsWith('0\nEOF')).toBe(true);
    const d = parse(text);
    expect(textsOn(d, 'ROOMS')).toContain('Evil 0 EOF');
    expect(textsOn(d, 'NOTES')).toContain('Evil 0 EOF: Ground floor');
    const room = bedroom();
    const roomText = sceneToDxf({ ...room, room: { ...room.room, name: evil } });
    expect(roomText.split('\n').filter((l) => l === 'EOF')).toHaveLength(1);
    expect(/[^\x20-\x7E\n]/.test(planDxf({ ...named, name: 'Grün हॉल' }))).toBe(false);
    expect(ascii('a\r\nbé')).toBe('a b?');
  });

  it('cleans block names to [A-Z0-9_], at most 31 characters, keeping the size', () => {
    expect(furnitureBlockName({ kind: 'sofa-3 seat!!/..', width_mm: 2_100, depth_mm: 900 })).toBe(
      'FURN_SOFA_3_SEAT_2100X900',
    );
    const long = furnitureBlockName({
      kind: 'an-extremely-long-catalogue-reference-name',
      width_mm: 12_345.5,
      depth_mm: 900,
    });
    expect(long.length).toBeLessThanOrEqual(31);
    expect(long).toMatch(/^[A-Z0-9_]+$/);
    expect(long.endsWith('_12345P5X900')).toBe(true);
    expect(blockName('')).toBe('BLOCK');
    expect(blockName('\n0\nEOF')).toBe('0_EOF');
    expect(num(-0.0001)).toBe('0');
    expect(num(1 / 3)).toBe('0.333');
  });
});

describe('the parser is a dev dependency only', () => {
  it('no runtime file in src imports dxf-parser', () => {
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const f of readdirSync(dir)) {
        const p = join(dir, f);
        if (statSync(p).isDirectory()) walk(p);
        else if (p.endsWith('.ts') && !p.endsWith('.test.ts') && !p.includes('__fixtures__'))
          files.push(p);
      }
    };
    walk(join(__dirname, '..'));
    expect(files.length).toBeGreaterThan(50);
    for (const f of files)
      expect(readFileSync(f, 'utf8'), f).not.toMatch(/from ['"]dxf-parser['"]/);
    const pkg = JSON.parse(readFileSync(join(__dirname, '..', '..', 'package.json'), 'utf8')) as {
      dependencies: Record<string, string>;
      devDependencies: Record<string, string>;
    };
    expect(pkg.dependencies['dxf-parser']).toBeUndefined();
    expect(pkg.devDependencies['dxf-parser']).toBe('1.1.2');
  });
});

/** The group-code pairs of a DXF text. */
function pairsOf(text: string): [number, string][] {
  const lines = text.split('\n');
  const out: [number, string][] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) out.push([Number(lines[i]), lines[i + 1]!]);
  return out;
}

describe('R2000 files (W1.05)', () => {
  it('writes AC1015, millimetres, metric and a handle seed past every handle', () => {
    const text = planDxf(withFurniture(groundBox()));
    const pairs = pairsOf(text);
    const header = (name: string) => pairs[pairs.findIndex(([c, v]) => c === 9 && v === name) + 1];
    expect(header('$ACADVER')).toEqual([1, 'AC1015']);
    expect(header('$INSUNITS')).toEqual([70, '4']);
    expect(header('$MEASUREMENT')).toEqual([70, '1']);
    const handles = pairs
      .filter(([c, v], i) => (c === 5 || c === 105) && pairs[i - 1]?.[0] !== 9 && v !== '')
      .map(([, v]) => v);
    const seed = header('$HANDSEED')!;
    expect(seed[0]).toBe(5);
    const values = handles.filter((h) => h !== seed[1]).map((h) => Number.parseInt(h, 16));
    expect(new Set(values).size).toBe(values.length);
    expect(Math.max(...values)).toBeLessThan(Number.parseInt(seed[1], 16));
    for (const h of handles) expect(h).toMatch(/^[0-9A-F]+$/);
  });

  it('gives every entity a handle, an owner that exists and its subclass markers', () => {
    const text = planDxf(withFurniture(groundBox()));
    const pairs = pairsOf(text);
    const known = new Set(
      pairs.filter(([c], i) => (c === 5 || c === 105) && pairs[i - 1]?.[0] !== 9).map(([, v]) => v),
    );
    const start = pairs.findIndex(([c, v]) => c === 2 && v === 'ENTITIES');
    const end = pairs.findIndex(([c, v], i) => i > start && c === 0 && v === 'ENDSEC');
    let entities = 0;
    for (let i = start + 1; i < end; i++) {
      if (pairs[i]![0] !== 0) continue;
      entities++;
      const type = pairs[i]![1];
      expect(pairs[i + 1]![0], `${type} handle`).toBe(5);
      expect(pairs[i + 2]![0], `${type} owner`).toBe(330);
      expect(known.has(pairs[i + 2]![1]), `${type} owner exists`).toBe(true);
      expect(pairs[i + 3]).toEqual([100, 'AcDbEntity']);
      const sub = { LINE: 'AcDbLine', TEXT: 'AcDbText', INSERT: 'AcDbBlockReference' }[type];
      expect(sub, type).toBeDefined();
      const next = pairs.slice(i + 1).findIndex(([c]) => c === 0);
      const body = pairs.slice(i + 1, i + 1 + next);
      expect(body).toContainEqual([100, sub!]);
    }
    expect(entities).toBeGreaterThan(20);
    for (const name of ['CLASSES', 'TABLES', 'BLOCKS', 'ENTITIES', 'OBJECTS'])
      expect(pairs).toContainEqual([2, name]);
    for (const name of [
      'VPORT',
      'LTYPE',
      'LAYER',
      'STYLE',
      'VIEW',
      'UCS',
      'APPID',
      'DIMSTYLE',
      'BLOCK_RECORD',
    ])
      expect(pairs).toContainEqual([2, name]);
    expect(pairs).toContainEqual([2, '*Model_Space']);
    expect(pairs).toContainEqual([2, '*Paper_Space']);
  });

  it('writes the same coordinates and texts as R12: millimetres, not scaled', () => {
    const plan = withFurniture(groundBox());
    const a = parse(planDxf(plan));
    const b = parse(planDxf(plan, null, { version: 'R12' }));
    const shape = (d: Parsed) =>
      d.entities.map((e) => [
        e.type,
        e.layer,
        e.vertices ?? null,
        e.text ?? null,
        e.position ?? null,
      ]);
    expect(shape(a)).toEqual(shape(b));
    expect(layerNames(a)).toEqual(layerNames(b));
  });

  it('is deterministic, and the room writer takes the same option', () => {
    const plan = groundBox();
    expect(planDxf(plan)).toBe(planDxf(plan));
    const room = bedroom();
    expect(sceneToDxf(room)).toBe(sceneToDxf(room));
    expect(sceneToDxf(room)).toContain('\nAC1015\n');
    expect(sceneToDxf(room, { version: 'R12' })).toContain('\nAC1009\n');
    expect(planDxfByLevel(plan, { version: 'R12' })[0]!.dxf).toBe(
      planDxf(plan, null, { version: 'R12' }),
    );
  });

  it('still writes non-ASCII text as "?" in R2000', () => {
    const plan = groundBox('घर Villa');
    const text = planDxf(plan);
    expect([...text].every((c) => c.charCodeAt(0) <= 0x7e)).toBe(true);
    expect(textsOn(parse(text), 'NOTES')).toContain('?? Villa: Ground floor');
  });
});
