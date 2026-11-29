import { PLAN_PRECISION_SENTENCE } from '@tatva/contracts';
import {
  boqXlsx,
  DEFAULT_BRIEF,
  generatePlans,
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
