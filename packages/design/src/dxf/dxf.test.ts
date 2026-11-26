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
const layerNames = (d: Parsed) => Object.keys(d.tables.layer.layers);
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
    expect(Object.keys(d.blocks), e.name).toContain(e.name);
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
  for (const f of ROOM_GOLDEN_FIXTURES) {
    it(`${f.name}: layers, wall lines and notes`, () => {
      const scene = upgradeScene(f.scene());
      const d = parse(sceneToDxf(f.scene()));
      expect(d.header.$ACADVER).toBe('AC1009');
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
    expect(d.header.$ACADVER).toBe('AC1009');
    expect(file!.dxf).not.toContain('$INSUNITS');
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
    expect(Object.keys(d.blocks)).toEqual(['FURN_SOFA_3_2000X900']);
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
