import { PLAN_PRECISION_SENTENCE } from '@tatva/contracts';
import {
  applyPlanCommand,
  boqXlsx,
  createBlankPlan,
  DEFAULT_BRIEF,
  generatePlans,
  pointInPolygon,
  type Point,
  planBoq,
  planDxf,
  planIfc,
  planSvg,
} from '@tatva/design';
import { readXlsx } from '@tatva/storage';
import * as WebIFC from 'web-ifc';
import { describe, expect, it } from 'vitest';

/**
 * G-23: the professional exports read back by other software. IFC4 through `web-ifc` 0.0.79 (the
 * engine behind the free That Open viewers; MPL-2.0, test-only here), and the BOQ workbook through
 * Tatva's own XLSX reader (`@tatva/storage` sheet.ts). Every export kind carries the precision sentence.
 */
/** Two floors and a straight stair between them. */
const twoFloors = () => {
  let p = applyPlanCommand(createBlankPlan('Two floors'), {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 8_000,
    h_mm: 6_000,
    name: 'Living',
    room_type: 'living',
  });
  p = applyPlanCommand(p, {
    type: 'add_level',
    name: 'First floor',
    height_mm: 3_000,
    copy_from: 'l1',
    copy: 'all',
  });
  return applyPlanCommand(p, {
    type: 'add_stair',
    from_level_id: 'l1',
    x_mm: 1_000,
    y_mm: 5_500,
    rotation_deg: 0,
    width_mm: 1_000,
    going_mm: 250,
  });
};

const home = () => {
  const res = generatePlans({ ...DEFAULT_BRIEF, bedrooms: 2, bathrooms: 1 });
  if (!res.ok) throw new Error('no plan');
  return res.variants[0]!.scene;
};

describe('IFC4 export (web-ifc read back)', () => {
  it('opens with one storey, every wall, its doors and windows in their openings, and a space per room', async () => {
    const plan = home();
    const text = planIfc(plan, { generated_at: '2026-11-26T10:00:00.000Z', confirmed: false });
    expect(text.startsWith('ISO-10303-21;')).toBe(true);
    expect(text).toContain(PLAN_PRECISION_SENTENCE);
    expect(text).toContain('Not confirmed');
    const api = new WebIFC.IfcAPI();
    await api.Init();
    const model = api.OpenModel(new TextEncoder().encode(text));
    try {
      const count = (t: number) => api.GetLineIDsWithType(model, t).size();
      expect(api.GetModelSchema(model)).toBe('IFC4');
      expect(count(WebIFC.IFCBUILDINGSTOREY)).toBe(plan.levels.length);
      expect(count(WebIFC.IFCWALL)).toBe(plan.walls.length);
      const doors = plan.openings.filter((o) => o.kind === 'door').length;
      const windows = plan.openings.filter((o) => o.kind === 'window').length;
      expect(count(WebIFC.IFCDOOR)).toBe(doors);
      expect(count(WebIFC.IFCWINDOW)).toBe(windows);
      expect(count(WebIFC.IFCOPENINGELEMENT)).toBe(plan.openings.length);
      expect(count(WebIFC.IFCRELFILLSELEMENT)).toBe(doors + windows);
      const spaces = api.GetLineIDsWithType(model, WebIFC.IFCSPACE);
      expect(spaces.size()).toBeGreaterThan(0);
      const names = new Set<string>();
      for (let i = 0; i < spaces.size(); i++)
        names.add((api.GetLine(model, spaces.get(i)) as { Name: { value: string } }).Name.value);
      for (const r of plan.rooms) expect(names.has(r.name)).toBe(true);
      expect(count(WebIFC.IFCPROPERTYSET)).toBeGreaterThanOrEqual(plan.walls.length);
      // Geometry builds: every wall gives a mesh.
      let meshes = 0;
      api.StreamAllMeshes(model, () => {
        meshes++;
      });
      expect(meshes).toBeGreaterThanOrEqual(plan.walls.length);
    } finally {
      api.CloseModel(model);
    }
  });

  it('W1.06: wall profiles read back never overlap, walls are connected, and the stair is an IfcStair', async () => {
    const plan = home();
    const text = planIfc(plan, { generated_at: '2026-11-26T10:00:00.000Z' });
    const api = new WebIFC.IfcAPI();
    await api.Init();
    const model = api.OpenModel(new TextEncoder().encode(text));
    try {
      type V = { value: number };
      type Line = Record<string, unknown>;
      const walls = api.GetLineIDsWithType(model, WebIFC.IFCWALL);
      const footprints: Point[][][] = [];
      for (let i = 0; i < walls.size(); i++) {
        const w = api.GetLine(model, walls.get(i), true) as Line;
        const rel = (w.ObjectPlacement as Line).RelativePlacement as Line;
        const loc = ((rel.Location as Line).Coordinates as V[]).map((c) => c.value);
        const dir = ((rel.RefDirection as Line).DirectionRatios as V[]).map((c) => c.value);
        const reps = ((w.Representation as Line).Representations as Line[])[0]!;
        const polys = (reps.Items as Line[]).map((item) => {
          const area = item.SweptArea as Line;
          expect(area.type).toBe(WebIFC.IFCARBITRARYCLOSEDPROFILEDEF);
          const pts = ((area.OuterCurve as Line).Points as Line[]).map((p) =>
            (p.Coordinates as V[]).map((c) => c.value),
          );
          return pts.slice(0, -1).map(([u, v]) => ({
            x: loc[0]! + u! * dir[0]! - v! * dir[1]!,
            y: -(loc[1]! + u! * dir[1]! + v! * dir[0]!),
          }));
        });
        footprints.push(polys);
      }
      expect(footprints).toHaveLength(plan.walls.length);
      // Pairwise: no 10 mm grid point inside two walls (points within 1 mm of an edge excluded).
      const bbox = (ps: Point[]) => ({
        x0: Math.min(...ps.map((p) => p.x)),
        x1: Math.max(...ps.map((p) => p.x)),
        y0: Math.min(...ps.map((p) => p.y)),
        y1: Math.max(...ps.map((p) => p.y)),
      });
      const edge = (p: Point, poly: Point[]) => {
        let d = Infinity;
        poly.forEach((a, k) => {
          const b = poly[(k + 1) % poly.length]!;
          const [vx, vy] = [b.x - a.x, b.y - a.y];
          const L2 = vx * vx + vy * vy || 1;
          const t = Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / L2));
          d = Math.min(d, Math.hypot(p.x - a.x - t * vx, p.y - a.y - t * vy));
        });
        return d;
      };
      let overlaps = 0;
      for (let i = 0; i < footprints.length; i++)
        for (let j = i + 1; j < footprints.length; j++)
          for (const a of footprints[i]!)
            for (const b of footprints[j]!) {
              const [ba, bb] = [bbox(a), bbox(b)];
              const x0 = Math.max(ba.x0, bb.x0);
              const x1 = Math.min(ba.x1, bb.x1);
              const y0 = Math.max(ba.y0, bb.y0);
              const y1 = Math.min(ba.y1, bb.y1);
              if (x0 > x1 || y0 > y1) continue;
              for (let x = Math.ceil(x0); x <= x1; x += 10)
                for (let y = Math.ceil(y0); y <= y1; y += 10) {
                  const p = { x, y };
                  if (edge(p, a) <= 1 || edge(p, b) <= 1) continue;
                  if (pointInPolygon(p, a) && pointInPolygon(p, b)) overlaps++;
                }
            }
      expect(overlaps).toBe(0);
      expect(
        api.GetLineIDsWithType(model, WebIFC.IFCRELCONNECTSPATHELEMENTS).size(),
      ).toBeGreaterThan(0);
    } finally {
      api.CloseModel(model);
    }
    // A two-floor plan with one straight stair: one IfcStair.
    const two = twoFloors();
    const m2 = api.OpenModel(
      new TextEncoder().encode(planIfc(two, { generated_at: '2026-11-26T10:00:00.000Z' })),
    );
    try {
      expect(api.GetLineIDsWithType(m2, WebIFC.IFCSTAIR).size()).toBe(
        two.stairs.filter((s) => s.kind !== 'spiral').length,
      );
      expect(api.GetLineIDsWithType(m2, WebIFC.IFCBUILDINGSTOREY).size()).toBe(2);
    } finally {
      api.CloseModel(m2);
    }
  });

  it('is the same file for the same plan', () => {
    const plan = home();
    const o = { generated_at: '2026-11-26T10:00:00.000Z' };
    expect(planIfc(plan, o)).toBe(planIfc(plan, o));
  });
});

describe('BOQ spreadsheet export', () => {
  it('opens in a reader: the precision sentence in row 1, totals as numbers, then a sheet per floor', () => {
    const boq = planBoq(home(), { generated_at: '2026-11-26T10:00:00.000Z' });
    const bytes = boqXlsx(boq);
    expect(Buffer.from(bytes.subarray(0, 2)).toString('ascii')).toBe('PK');
    const summary = readXlsx(bytes);
    expect(summary.rows[0]![0]).toBe(PLAN_PRECISION_SENTENCE);
    const all = summary.rows;
    const from = all.findIndex((r) => r[0] === 'Description') + 1;
    // The reader skips empty rows, so the totals end at the next block's heading.
    const end = all.findIndex(
      (r, i) => i >= from && (r[0] === 'Whole-home items' || !r.some(Boolean)),
    );
    const totals = all.slice(from, end < 0 ? undefined : end);
    expect(totals.length).toBeGreaterThan(3);
    for (const r of totals) expect(Number.isFinite(Number(r[2]))).toBe(true);
    const text = new TextDecoder().decode(bytes);
    expect(text).toContain('sheet2.xml');
    // Quantities are written as numbers (<v>), never as text cells.
    expect(text).toMatch(/<c r="D3"><v>[\d.]+<\/v><\/c>/);
    // No price column and no currency (D-EC-0601); the disclaimer itself says "No rates or prices".
    expect(text).not.toMatch(/₹|Rs\.|INR|>Rate<|>Amount<|>Price</);
  });

  it('is the same bytes for the same BOQ', () => {
    const boq = planBoq(home(), { generated_at: '2026-11-26T10:00:00.000Z' });
    expect(Buffer.from(boqXlsx(boq)).equals(Buffer.from(boqXlsx(boq)))).toBe(true);
  });
});

describe('precision sentence on every export kind', () => {
  it('is in the DXF notes, the SVG and the IFC header', () => {
    const plan = home();
    expect(planDxf(plan)).toContain(PLAN_PRECISION_SENTENCE);
    expect(planSvg(plan, { title: true })).toContain(PLAN_PRECISION_SENTENCE);
    expect(planSvg(plan)).toContain(PLAN_PRECISION_SENTENCE);
  });
});
