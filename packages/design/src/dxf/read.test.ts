import { describe, expect, it } from 'vitest';
import {
  analysePlan,
  applyPlanCommand,
  applyPlanReading,
  createBlankPlan,
  DEFAULT_BRIEF,
  dimensionGeom,
  generatePlans,
  planBounds,
  planDxf,
  wallBands,
} from '../plan/index';
import { toDxfPoint } from '../plan/dxf';
import { angledHundredPlan } from '../plan/fixtures/angled-plans';
import { confidenceBand, roomTypeHint } from '../plan/reading';
import { DxfReadError, parseDxf, readDxfPlan } from './read';

/** G-21: the DXF reader. Golden round trips through Plan Studio's own writer, and hand-written files. */
const dxf = (header: string, entities: string, blocks = '') =>
  [
    ...(header ? ['0', 'SECTION', '2', 'HEADER', header, '0', 'ENDSEC'] : []),
    ...(blocks ? ['0', 'SECTION', '2', 'BLOCKS', blocks, '0', 'ENDSEC'] : []),
    '0',
    'SECTION',
    '2',
    'ENTITIES',
    entities,
    '0',
    'ENDSEC',
    '0',
    'EOF',
  ].join('\n');
const line = (layer: string, x1: number, y1: number, x2: number, y2: number) =>
  ['0', 'LINE', '8', layer, '10', x1, '20', y1, '30', 0, '11', x2, '21', y2, '31', 0].join('\n');
/** A wall as its two faces (thickness t, along x). */
const wallX = (layer: string, x1: number, x2: number, y: number, t: number) =>
  [line(layer, x1, y, x2, y), line(layer, x1, y + t, x2, y + t)].join('\n');
const wallY = (layer: string, y1: number, y2: number, x: number, t: number) =>
  [line(layer, x, y1, x, y2), line(layer, x + t, y1, x + t, y2)].join('\n');
const len = (w: { a: { x: number; y: number }; b: { x: number; y: number } }) =>
  Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);

describe('readDxfPlan: round trip through Plan Studio DXF', () => {
  it('reads back a rectangular room: four walls, their lengths and thickness, in millimetres', () => {
    const plan = applyPlanCommand(createBlankPlan('Box'), {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 4000,
      h_mm: 3000,
      name: 'Bedroom',
      room_type: 'bedroom',
    } as never);
    const r = readDxfPlan(planDxf(plan));
    expect(r.mm_per_unit).toBe(1);
    expect(r.walls.length).toBe(4);
    const lengths = r.walls.map(len).sort((a, b) => a - b);
    const want = plan.walls
      .map((w) => {
        const a = plan.nodes.find((n) => n.id === w.a)!;
        const b = plan.nodes.find((n) => n.id === w.b)!;
        return Math.hypot(b.x_mm - a.x_mm, b.y_mm - a.y_mm);
      })
      .sort((a, b) => a - b);
    // Faces meet at the corners, so the centre line read from a face pair is within a wall thickness.
    lengths.forEach((l, i) =>
      expect(Math.abs(l - want[i]!)).toBeLessThanOrEqual(plan.walls[0]!.thickness_mm + 1),
    );
    for (const w of r.walls)
      expect(Math.abs(w.thickness - plan.walls[0]!.thickness_mm)).toBeLessThan(1);
    expect(r.walls.every((w) => confidenceBand(w.confidence) === 'high')).toBe(true);
    expect(r.labels.some((l) => roomTypeHint(l.text) === 'bedroom')).toBe(true);
  });

  it('reads a generated home: walls joined across door cuts, and the doors found on them', () => {
    const res = generatePlans({ ...DEFAULT_BRIEF, bedrooms: 2, bathrooms: 1 });
    if (!res.ok) throw new Error('no plan');
    const plan = res.variants[0]!.scene;
    const r = readDxfPlan(planDxf(plan));
    expect(r.walls.length).toBeGreaterThanOrEqual(Math.round(plan.walls.length * 0.6));
    expect(r.openings.length).toBeGreaterThanOrEqual(Math.round(plan.openings.length * 0.5));
    for (const o of r.openings) expect(o.width).toBeGreaterThanOrEqual(300);
  });
});

describe('readDxfPlan: other drawings', () => {
  it('uses $INSUNITS (centimetres here) and common layer names, and finds a door block on its wall', () => {
    const block = [
      '0',
      'BLOCK',
      '8',
      '0',
      '2',
      'DOOR-900',
      '10',
      0,
      '20',
      0,
      line('0', 0, 0, 90, 0),
      '0',
      'ENDBLK',
    ].join('\n');
    const text = dxf(
      ['9', '$INSUNITS', '70', 5].join('\n'),
      [
        wallX('A-WALL', 0, 500, 0, 23),
        ['0', 'INSERT', '8', 'A-DOOR', '2', 'DOOR-900', '10', 200, '20', 11].join('\n'),
        ['0', 'TEXT', '8', 'A-ANNO', '10', 100, '20', 100, '40', 10, '1', 'KITCHEN'].join('\n'),
      ].join('\n'),
      block,
    );
    const r = readDxfPlan(text);
    expect(r.mm_per_unit).toBe(10);
    expect(r.walls).toHaveLength(1);
    expect(len(r.walls[0]!)).toBeCloseTo(5000, 0);
    expect(r.walls[0]!.thickness).toBeCloseTo(230, 0);
    expect(r.openings).toEqual([expect.objectContaining({ kind: 'door', wall: 0 })]);
    expect(r.openings[0]!.offset).toBeCloseTo(2000, 0);
    expect(roomTypeHint(r.labels[0]!.text)).toBe('kitchen');
  });

  it('expands polylines and rotated, scaled blocks', () => {
    const block = [
      '0',
      'BLOCK',
      '8',
      '0',
      '2',
      'W',
      '10',
      0,
      '20',
      0,
      wallX('0', 0, 1000, 0, 115),
      '0',
      'ENDBLK',
    ].join('\n');
    const lw = [
      '0',
      'LWPOLYLINE',
      '8',
      'WALLS',
      '90',
      4,
      '70',
      1,
      '10',
      0,
      '20',
      1000,
      '10',
      3000,
      '20',
      1000,
      '10',
      3000,
      '20',
      1200,
      '10',
      0,
      '20',
      1200,
    ].join('\n');
    const ins = [
      '0',
      'INSERT',
      '8',
      'WALLS',
      '2',
      'W',
      '10',
      5000,
      '20',
      0,
      '41',
      2,
      '42',
      2,
      '50',
      90,
    ].join('\n');
    const r = readDxfPlan(dxf(['9', '$INSUNITS', '70', 4].join('\n'), [lw, ins].join('\n'), block));
    const ls = r.walls.map(len).sort((a, b) => a - b);
    expect(ls[0]).toBeCloseTo(2000, 0);
    expect(ls[1]).toBeCloseTo(3000, 0);
    expect(r.walls.map((w) => Math.round(w.thickness)).sort()).toEqual([200, 230]);
  });

  it('asks for scale without units, reads arcs as pieces, warns about paper space and ignores dimension numbers', () => {
    const arc = ['0', 'ARC', '8', 'WALLS', '10', 0, '20', 0, '40', 1000, '50', 0, '51', 90].join(
      '\n',
    );
    const dim = ['0', 'DIMENSION', '8', 'DIMS', '1', '9999'].join('\n');
    const r = readDxfPlan(dxf('', [wallY('WALLS', 0, 3000, 0, 150), arc, dim].join('\n')));
    expect(r.mm_per_unit).toBeNull();
    expect(r.warnings.join(' ')).toMatch(/does not say its units/);
    expect(r.warnings.join(' ')).toMatch(/Curved lines/);
    expect(r.warnings.join(' ')).toMatch(/Dimension numbers were not read/);
    expect(r.walls[0]!.confidence).toBeLessThanOrEqual(0.6);
    const paper = readDxfPlan(dxf('', [line('WALLS', 0, 0, 1, 1), '67', 1].join('\n')));
    expect(paper.warnings.join(' ')).toMatch(/only a paper layout/);
  });

  it('is bounded: size, entity count, binary files and files that are not DXF are refused', () => {
    expect(() => parseDxf('x'.repeat(11), { maxBytes: 10, maxEntities: 10 })).toThrow(DxfReadError);
    const many = dxf(
      '',
      Array.from({ length: 30 }, (_, i) => line('WALLS', 0, i, 10, i)).join('\n'),
    );
    expect(() => parseDxf(many, { maxBytes: 1e6, maxEntities: 20 })).toThrow('too_many_entities');
    expect(() => parseDxf('AutoCAD Binary DXF\r\n')).toThrow('binary');
    expect(() => parseDxf('<html>hello</html>')).toThrow('not_dxf');
    // A block that inserts itself stops at the depth cap instead of running for ever.
    const loop = [
      '0',
      'BLOCK',
      '8',
      '0',
      '2',
      'L',
      '10',
      0,
      '20',
      0,
      line('0', 0, 0, 1, 0),
      '0',
      'INSERT',
      '8',
      '0',
      '2',
      'L',
      '10',
      1,
      '20',
      0,
      '0',
      'ENDBLK',
    ].join('\n');
    const p = parseDxf(
      dxf('', ['0', 'INSERT', '8', 'WALLS', '2', 'L', '10', 0, '20', 0].join('\n'), loop),
    );
    expect(p.segments.length).toBe(4);
  });
});

describe('bands and hints', () => {
  it('maps confidence to three bands and reads room words, never sizes', () => {
    expect([0.95, 0.8, 0.79, 0.5, 0.49, null].map((c) => confidenceBand(c))).toEqual([
      'high',
      'high',
      'check',
      'check',
      'low',
      'high',
    ]);
    expect(confidenceBand(0.7, { high: 0.6, low: 0.3 })).toBe('high');
    expect(roomTypeHint('MASTER BED')).toBe('master_bedroom');
    expect(roomTypeHint('12\'0" x 10\'0"')).toBeNull();
    expect(roomTypeHint('3600')).toBeNull();
  });
});

describe('applyPlanReading: a DXF becomes an editable plan', () => {
  it('places walls as extracted with their confidence, doors on their walls, and names rooms from words', () => {
    const res = generatePlans({ ...DEFAULT_BRIEF, bedrooms: 2, bathrooms: 1 });
    if (!res.ok) throw new Error('no plan');
    const src = res.variants[0]!.scene;
    const reading = readDxfPlan(planDxf(src));
    const out = applyPlanReading(createBlankPlan('From DXF'), reading);
    expect(out.walls).toBeGreaterThanOrEqual(Math.round(src.walls.length * 0.6));
    expect(
      out.plan.walls.every((w) => w.length.source === 'extracted' && w.length.confidence !== null),
    ).toBe(true);
    expect(out.openings).toBeGreaterThan(0);
    expect(out.plan.openings.every((o) => out.plan.walls.some((w) => w.id === o.wall_id))).toBe(
      true,
    );
    expect(out.plan.rooms.length).toBeGreaterThan(0);
    expect(out.named).toBeGreaterThan(0);
    // The total footprint matches the source within a wall thickness.
    const span = (p: typeof src) => {
      const xs = p.nodes.map((n) => n.x_mm);
      return Math.max(...xs) - Math.min(...xs);
    };
    expect(Math.abs(span(out.plan) - span(src))).toBeLessThanOrEqual(250);
  });
});

// ---------------------------------------------------------------------------------------------
// W1.05: R2000 files with $INSUNITS 4 read back at true size.

/** The 2BHK the W1.02 benchmark home stands in for until that fixture exists. */
function benchmarkStandIn() {
  const res = generatePlans({
    ...DEFAULT_BRIEF,
    bedrooms: 2,
    bathrooms: 2,
    plot_width_mm: 9_000,
    plot_depth_mm: 12_000,
    extras: ['pooja'],
  });
  if (!res.ok) throw new Error('no plan');
  return res.variants[0]!.scene;
}

describe('readDxfPlan: R2000 round trip in millimetres (W1.05)', () => {
  const plans = [
    ['the benchmark stand-in (2BHK)', benchmarkStandIn()],
    ['the angled plan', angledHundredPlan()],
  ] as const;
  for (const [name, plan] of plans) {
    it(`${name}: AC1015 with $INSUNITS 4, read as 1 mm per unit with no units warning (AC-01, AC-02)`, () => {
      const text = planDxf(plan);
      expect(text).toContain('\n9\n$ACADVER\n1\nAC1015\n');
      expect(text).toContain('\n9\n$INSUNITS\n70\n4\n');
      expect(text).toContain('\n9\n$MEASUREMENT\n70\n1\n');
      expect(parseDxf(text).insunits).toBe(4);
      const r = readDxfPlan(text);
      expect(r.mm_per_unit).toBe(1);
      expect(r.warnings.some((w) => /units/i.test(w))).toBe(false);
      expect(r.walls.length).toBeGreaterThan(0);
    });

    it(`${name}: every wall face line and wall length in the file is the plan's, in mm (AC-02)`, () => {
      const text = planDxf(plan);
      const segs = parseDxf(text).segments.filter((s) => s.layer === 'WALLS');
      const P = toDxfPoint(planBounds(plan));
      const an = analysePlan(plan);
      const pieces = wallBands(plan, an).flatMap((b) => b.pieces);
      let edges = 0;
      for (const piece of pieces)
        piece.forEach((a, i) => {
          const [p, q] = [P(a), P(piece[(i + 1) % piece.length]!)];
          edges++;
          const hit = segs.find(
            (s) =>
              (Math.hypot(s.x1 - p.x, s.y1 - p.y) < 0.001 &&
                Math.hypot(s.x2 - q.x, s.y2 - q.y) < 0.001) ||
              (Math.hypot(s.x1 - q.x, s.y1 - q.y) < 0.001 &&
                Math.hypot(s.x2 - p.x, s.y2 - p.y) < 0.001),
          );
          expect(hit, `edge ${i} of a wall piece`).toBeDefined();
          // Not scaled: the line is exactly as long as the plan's face edge.
          const got = Math.hypot(hit!.x2 - hit!.x1, hit!.y2 - hit!.y1);
          expect(Math.abs(got - Math.hypot(q.x - p.x, q.y - p.y))).toBeLessThan(1);
        });
      expect(edges).toBeGreaterThan(0);
      // The exterior wall dimensions read each wall's own length to the millimetre.
      const dims = parseDxf(text).texts.map((t) => t.text);
      const outline = new Set(an.outlines.flatMap((o) => o.ring_walls));
      for (const g of an.walls.values())
        if (g.wall.kind === 'exterior' || outline.has(g.wall.id))
          expect(dims).toContainEqual(
            expect.stringMatching(new RegExp(`^${Math.round(g.length_mm)}( est\\.)?$`)),
          );
    });
  }

  it('reads a stored 2450 mm dimension back as 2450 (AC-05)', () => {
    const plan = applyPlanCommand(benchmarkStandIn(), {
      type: 'add_dimension',
      a: { type: 'point', x_mm: 1_000, y_mm: 1_000 },
      b: { type: 'point', x_mm: 3_450, y_mm: 1_000 },
      offset_mm: 400,
    });
    const text = planDxf(plan);
    const dims = parseDxf(text).texts.map((t) => t.text);
    expect(dims).toContain('2450 est.');
    // The number in the file is the one dimensionGeom works out (W1.04).
    const d = plan.dimensions[plan.dimensions.length - 1]!;
    expect(Math.round(dimensionGeom(plan, d)!.value_mm)).toBe(2_450);
  });

  it('gives byte-identical files for the same plan (AC-04)', () => {
    expect(planDxf(benchmarkStandIn())).toBe(planDxf(benchmarkStandIn()));
  });
});
