import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  partBoxMm,
  partSpecUnionMm,
  PlanCabinetRun,
  PlanScene,
  type CabinetPart,
  type PartFamily,
  type PartSpec,
  type PartSpecPart,
  type PlanFurniture,
} from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { cutListCsv } from '../../../modules/cutlist';
import { moduleParts, sheetCounts } from '../../../modules/parts';
import { BENCHMARK_HOME } from '../../benchmark-home';
import { planToGlb } from '../../export-plan-gltf';
import { furnitureFootprint } from '../../furniture/clearance';
import { planWithTable } from '../__fixtures__/plan-with-table';
import { buildPartSpec } from '../commands';
import { compilePart } from '../compile';
import { createTsBoxExecutor } from '../executors';
import { freeCabinetFamily, freeCabinetRun, freeCabinetSize } from '../families/free-cabinet';
import { specHash } from '../spec-hash';
import { wardrobeRunGeometry } from '../wardrobe-geometry';
import { worldMeshNodes } from '../winding';

/**
 * AHS-P04.7: the reference furniture set (doc 21 section 11). Each JSON file in this folder is one
 * piece with truths computed by hand and the working written beside them. This file checks the
 * generator side: part ids and boxes exactly (G-03 at 0 mm, integer mm), the envelope (G-04),
 * the analytic volume, panel areas, edge lengths and cut list rows, the placed footprint (RT-3,
 * 0.001 mm) and per-part placed boxes through the real plan merge (`planToGlb`), and a mutation
 * test that mirrors each chiral piece and expects its placed truths to fail. The executor side
 * (Manifold bbox and volume, G-03 to G-05) is in `apps/worker/.../manifold.test.ts`.
 *
 * A truth is never edited to make a test pass: a disagreement is recorded in the AHS-P04.7
 * checkpoint with which side was wrong and why (prompt acceptance 5).
 */

type Vec3 = [number, number, number];
type Bbox = [Vec3, Vec3];
interface CabinetRow {
  module?: string;
  name: string;
  class: string;
  length_mm: number;
  width_mm: number;
  quantity: number;
  edges: string;
}
interface DraftRow {
  parts: string[];
  board_mm: number;
  length_mm: number;
  width_mm: number;
  qty: number;
}
interface Fixture {
  id: string;
  family: PartFamily | 'wardrobe_run';
  family_version: string;
  params: Record<string, unknown>;
  placement: { x_mm: number; y_mm: number; rotation_deg: number; elevation_mm: number } | null;
  chiral?: { feature: string; parts: string[] };
  basis: { independent: string[]; rule: string[]; code_only_inputs: string[] };
  truths: {
    parts: { id: string; bbox_mm: Bbox }[];
    envelope_mm: Bbox;
    volume_mm3: number;
    panel_area_m2_by_board: Record<string, number>;
    edge_len_mm_by_band: Record<string, number> | null;
    cut_list_rows: (DraftRow | CabinetRow)[];
    placed?: {
      footprint_bbox_mm: [[number, number], [number, number]];
      parts: { id: string; bbox_mm: Bbox }[];
    };
  };
  not_a_truth: Record<string, string>;
  working: Record<string, string[]>;
}

const REFERENCE_DIR = __dirname;
const FIXTURES: Fixture[] = readdirSync(REFERENCE_DIR)
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => JSON.parse(readFileSync(join(REFERENCE_DIR, f), 'utf8')) as Fixture);
const byId = (id: string) => FIXTURES.find((f) => f.id === id)!;

/** The wardrobe run of a fixture, completed with the plan ids the scene needs. */
function runOf(fx: Fixture): PlanCabinetRun {
  const run = fx.params.run as Record<string, unknown>;
  return PlanCabinetRun.parse({
    level_id: BENCHMARK_HOME.levels[0]!.id,
    wall_id: 'no-wall',
    side: 'left',
    ...run,
  });
}

/** The generator's parts for a fixture: a family spec, or a wardrobe run in its run frame. */
function generated(fx: Fixture): { parts: PartSpecPart[]; spec: PartSpec | null } {
  if (fx.family === 'wardrobe_run') {
    const g = wardrobeRunGeometry(runOf(fx), { visual: fx.params.visual !== false });
    if (!g.parts) throw new Error(JSON.stringify(g.findings));
    return { parts: g.parts, spec: null };
  }
  const { spec } = buildPartSpec(fx.family, fx.params as never);
  return { parts: spec.parts, spec };
}

const boxOf = (p: PartSpecPart): Bbox => {
  const b = partBoxMm(p)!;
  return [b.min, b.max];
};

/**
 * The analytic volume of a planar part: its box less each `cut_box` clipped to the box (the
 * generators never overlap two cuts in one part). Anything else is not planar here.
 */
function analyticVolume(p: PartSpecPart): number {
  const [box, ...cuts] = p.ops;
  if (box?.op !== 'box') throw new Error(`${p.id}: first op is not a box`);
  let v = box.size[0] * box.size[1] * box.size[2];
  for (const c of cuts) {
    if (c.op !== 'cut_box') throw new Error(`${p.id}: ${c.op} is not planar`);
    let cut = 1;
    for (let a = 0; a < 3; a++)
      cut *= Math.max(0, Math.min(box.size[a]!, c.at[a]! + c.size[a]!) - Math.max(0, c.at[a]!));
    v -= cut;
  }
  return v;
}

/** Draft cut list rows from part boxes: the face without the board dimension, longer side first. */
function draftRows(parts: readonly PartSpecPart[]): DraftRow[] {
  const rows: DraftRow[] = [];
  for (const p of parts) {
    if (p.board_mm === null || p.role === 'drawer_box') continue;
    const [lo, hi] = boxOf(p);
    const size = [0, 1, 2].map((a) => hi[a]! - lo[a]!);
    const k = size.indexOf(p.board_mm);
    if (k < 0) throw new Error(`${p.id}: no side equals its board ${p.board_mm}`);
    const face = size.filter((_, a) => a !== k).sort((a, b) => b - a);
    const row = rows.find(
      (r) => r.board_mm === p.board_mm && r.length_mm === face[0] && r.width_mm === face[1],
    );
    if (row) {
      row.parts.push(p.id);
      row.qty += 1;
    } else
      rows.push({
        parts: [p.id],
        board_mm: p.board_mm,
        length_mm: face[0]!,
        width_mm: face[1]!,
        qty: 1,
      });
  }
  return rows;
}

const draftAreas = (rows: readonly DraftRow[]) => {
  const out: Record<string, number> = {};
  for (const r of rows)
    out[String(r.board_mm)] = (out[String(r.board_mm)] ?? 0) + r.length_mm * r.width_mm * r.qty;
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v / 1e6]));
};

/** The cut list the production code writes for a cabinet or wardrobe fixture. */
function cabinetCut(fx: Fixture): CabinetPart[] {
  if (fx.family === 'wardrobe_run') {
    const run = runOf(fx);
    return run.modules.flatMap((m) => moduleParts(run, m));
  }
  const { params } = freeCabinetFamily.resolve(fx.params as never);
  if (!params) throw new Error(`${fx.id}: free_cabinet params refused`);
  const run = freeCabinetRun(params);
  return moduleParts(run, run.modules[0]!, freeCabinetSize(params));
}

const classOf = (p: CabinetPart) =>
  p.material.startsWith('Back panel')
    ? `back_${p.thickness_mm}`
    : p.material.startsWith('Shutter board')
      ? `shutter_${p.thickness_mm}`
      : `carcass_${p.thickness_mm}`;
const edgesOf = (p: CabinetPart) =>
  (['l1', 'l2', 'w1', 'w2'] as const).filter((e) => p.edges[e]).join(' ');
/** doc 22 Q-EDGE-LEN@1 with no allowance, applied here to the flags `moduleParts` stores. */
const edgeLen = (p: CabinetPart) =>
  ((p.edges.l1 ? 1 : 0) + (p.edges.l2 ? 1 : 0)) * p.length_mm * p.quantity +
  ((p.edges.w1 ? 1 : 0) + (p.edges.w2 ? 1 : 0)) * p.width_mm * p.quantity;

// ---- placement through the real plan merge ---------------------------------------------------

const LEVEL = planWithTable().levels[0]!.id;

const pieceOf = (spec: PartSpec, at: NonNullable<Fixture['placement']>): PlanFurniture => ({
  id: 'ref_piece',
  level_id: LEVEL,
  item: { kind: 'generic', ref: 'desk', variant_ref: null, label: 'ref_piece' },
  category: 'desk',
  x_mm: at.x_mm,
  y_mm: at.y_mm,
  rotation_deg: at.rotation_deg,
  size: {
    width_mm: spec.envelope[0],
    depth_mm: spec.envelope[1],
    height_mm: spec.envelope[2],
    source: 'generic_standard',
    note: null,
  },
  elevation_mm: at.elevation_mm,
  front_access: 'none',
  floor_layer: false,
  layer_id: null,
  locked: false,
  part_spec: spec,
});

/**
 * Every part's box in plan mm (x east, y down the sheet, z up), measured on the merged plan GLB:
 * glTF (x, y, z) metres is plan (x, z, y) mm (doc 19 section 4, G_T).
 */
async function placedBoxes(
  spec: PartSpec,
  at: NonNullable<Fixture['placement']>,
): Promise<Map<string, Bbox>> {
  const { job, findings } = compilePart({ kind: 'spec', spec }, 'ts-box');
  if (!job) throw new Error(JSON.stringify(findings));
  const r = await createTsBoxExecutor().evaluate(job);
  if (!r.ok || !r.outputs.glb) throw new Error(`${r.error_code}`);
  const f = pieceOf(spec, at);
  const base = planWithTable();
  const scene = PlanScene.parse({ ...base, furniture: [{ ...f, level_id: base.levels[0]!.id }] });
  const assembly = { spec_hash: await specHash(spec), bytes: r.outputs.glb, reason: null };
  const { glb } = planToGlb(scene, new Map(), new Map([[f.id, assembly]]));
  const out = new Map<string, Bbox>();
  for (const n of worldMeshNodes(glb)) {
    const id = n.extras.tatva_part;
    if (typeof id !== 'string') continue;
    const lo: Vec3 = [Infinity, Infinity, Infinity];
    const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const t of n.tris)
      for (const v of t.v) {
        const p = [v[0] * 1000, v[2] * 1000, v[1] * 1000];
        for (let a = 0; a < 3; a++) {
          lo[a] = Math.min(lo[a]!, p[a]!);
          hi[a] = Math.max(hi[a]!, p[a]!);
        }
      }
    out.set(id, [lo, hi]);
  }
  return out;
}

/** The placed truths that a measured map misses by more than `tol` mm, as readable lines. */
function placedMisses(
  truth: NonNullable<Fixture['truths']['placed']>['parts'],
  got: Map<string, Bbox>,
  tol = 0.001,
): string[] {
  const out: string[] = [];
  for (const t of truth) {
    const g = got.get(t.id);
    if (!g) {
      out.push(`${t.id}: missing`);
      continue;
    }
    for (let c = 0; c < 2; c++)
      for (let a = 0; a < 3; a++)
        if (Math.abs(g[c]![a]! - t.bbox_mm[c]![a]!) > tol)
          out.push(`${t.id}: ${c ? 'max' : 'min'}[${a}] ${g[c]![a]} vs ${t.bbox_mm[c]![a]}`);
  }
  return out;
}

/** A spec mirrored in frame L along x or y (the reflection a dropped sign would cause). */
function mirrored(spec: PartSpec, axis: 0 | 1): PartSpec {
  const E = spec.envelope[axis];
  const parts = spec.parts.map((p): PartSpecPart => {
    const [, hi] = boxOf(p);
    const at = [...p.frame.at] as Vec3;
    at[axis] = E - hi[axis];
    const size = (p.ops[0] as { size: Vec3 }).size;
    const ops = p.ops.map((o) =>
      o.op === 'cut_box'
        ? {
            ...o,
            at: o.at.map((v, a) => (a === axis ? size[axis] - v - o.size[axis] : v)) as Vec3,
          }
        : o,
    );
    return { ...p, frame: { ...p.frame, at }, ops };
  });
  return { ...spec, parts };
}

// ---- tests -------------------------------------------------------------------------------------

describe('AHS-P04.7 reference set: the fixtures themselves', () => {
  it('holds the prompt minimum plus one fixture per family on main', () => {
    expect(FIXTURES.map((f) => f.id).sort()).toEqual([
      'base_600',
      'chair_460x420x450',
      'coffee_table_1',
      'desk_1400x700_left_return',
      'desk_right_pedestal_rot270_elev450',
      'shelf_900x300x1800',
      'storage_900x450x1200_drawers_3',
      'table_1200x600x750',
      'table_rot90',
      'wardrobe_2400_3_sections',
    ]);
  });

  it.each(FIXTURES.map((f) => [f.id, f] as const))(
    'acceptance 1: every truth in %s has its hand working, every gap a reason',
    (_id, fx) => {
      for (const [key, value] of Object.entries(fx.truths)) {
        if (value === null) {
          expect(fx.not_a_truth[key], `${key} is null without a reason`).toMatch(/\w{10,}/);
          continue;
        }
        const w = fx.working[key];
        expect(Array.isArray(w) && w.length > 0, `${key} has no working`).toBe(true);
        for (const line of w!) expect(line.trim().length, key).toBeGreaterThan(0);
      }
      expect(fx.basis.rule.length + fx.basis.independent.length).toBeGreaterThan(0);
      // No strength, safety or readiness claim rides on a reference piece.
      expect(JSON.stringify(fx)).not.toMatch(/\b(safe|strong enough|load rating|ready to make)\b/i);
    },
  );

  it('has at least two chiral pieces and a rotated placement in every family that takes one', () => {
    expect(FIXTURES.filter((f) => f.chiral).map((f) => f.id)).toEqual([
      'desk_1400x700_left_return',
      'desk_right_pedestal_rot270_elev450',
    ]);
    const rotated = new Set(
      FIXTURES.filter((f) => f.placement && f.placement.rotation_deg % 360 !== 0).map(
        (f) => f.family,
      ),
    );
    expect([...rotated].sort()).toEqual([
      'chair',
      'desk',
      'free_cabinet',
      'shelf_unit',
      'storage',
      'table',
    ]);
    // The wardrobe run is placed by its wall, not by a rotation: recorded as a gap.
    expect(byId('wardrobe_2400_3_sections').not_a_truth.placed).toMatch(/wall/);
  });
});

describe.each(FIXTURES.map((f) => [f.id, f] as const))('AHS-P04.7 %s: generator', (_id, fx) => {
  const { parts, spec } = generated(fx);

  it('acceptance 2 (G-03 at 0 mm): the same part ids and every box exactly', () => {
    expect(parts.map((p) => p.id).sort()).toEqual(fx.truths.parts.map((p) => p.id).sort());
    for (const t of fx.truths.parts)
      expect(boxOf(parts.find((p) => p.id === t.id)!), t.id).toEqual(t.bbox_mm);
  });

  it('G-04: the envelope exactly', () => {
    const u = partSpecUnionMm(parts)!;
    expect([u.min, u.max]).toEqual(fx.truths.envelope_mm);
    if (spec) {
      const [lo, hi] = fx.truths.envelope_mm;
      expect(spec.envelope).toEqual([0, 1, 2].map((a) => hi[a]! - lo[a]!));
    }
  });

  it('G-05 (analytic): the volume exactly', () => {
    expect(parts.reduce((t, p) => t + analyticVolume(p), 0)).toBe(fx.truths.volume_mm3);
  });

  it('panel areas, edge lengths and cut list rows', () => {
    const areas = fx.truths.panel_area_m2_by_board;
    if (fx.family === 'free_cabinet' || fx.family === 'wardrobe_run') {
      const cut = cabinetCut(fx);
      if (fx.family === 'free_cabinet') {
        // The free cabinet at its defaults is the kitchen base module itself (doc 22 section 8a):
        // `moduleParts` with the library size gives the same rows.
        const run = freeCabinetRun(freeCabinetFamily.resolve(fx.params as never).params!);
        expect(moduleParts(run, run.modules[0]!)).toEqual(cut);
      }
      const rows: CabinetRow[] = cut.map((p) => ({
        ...(fx.family === 'wardrobe_run' ? { module: p.module_id } : {}),
        name: p.name,
        class: classOf(p),
        length_mm: p.length_mm,
        width_mm: p.width_mm,
        quantity: p.quantity,
        edges: edgesOf(p),
      }));
      expect(rows).toEqual(fx.truths.cut_list_rows);
      // The CSV the person downloads has one line per row after the header.
      expect(cutListCsv(cut).trimEnd().split('\r\n')).toHaveLength(rows.length + 1);
      const byClass: Record<string, number> = {};
      for (const p of cut)
        byClass[classOf(p)] = (byClass[classOf(p)] ?? 0) + p.length_mm * p.width_mm * p.quantity;
      for (const [k, v] of Object.entries(areas)) expect(byClass[k]! / 1e6, k).toBeCloseTo(v, 12);
      expect(Object.keys(byClass).sort()).toEqual(Object.keys(areas).sort());
      // `sheetCounts` rounds each board's area to 0.001 m2.
      for (const s of sheetCounts(cut)) {
        const k = classOf({ material: s.material, thickness_mm: s.thickness_mm } as CabinetPart);
        expect(Math.abs(s.parts_area_m2 - areas[k]!), k).toBeLessThanOrEqual(0.0005);
      }
      const bands: Record<string, number> = { carcass: 0, shutter: 0 };
      for (const p of cut)
        bands[classOf(p).startsWith('shutter') ? 'shutter' : 'carcass']! += edgeLen(p);
      expect(bands).toEqual(fx.truths.edge_len_mm_by_band);
    } else {
      const rows = draftRows(parts);
      expect(rows).toEqual(fx.truths.cut_list_rows);
      const got = draftAreas(rows);
      expect(Object.keys(got).sort()).toEqual(Object.keys(areas).sort());
      for (const [k, v] of Object.entries(areas)) expect(got[k], k).toBeCloseTo(v, 12);
      expect(fx.truths.edge_len_mm_by_band).toBeNull();
    }
  });

  if (fx.placement && spec) {
    const at = fx.placement;
    const placed = fx.truths.placed!;

    it(`RT-3: the footprint at rotation ${at.rotation_deg} within 0.001 mm`, () => {
      const fp = furnitureFootprint(pieceOf(spec, at));
      const xs = fp.map((p) => p.x);
      const ys = fp.map((p) => p.y);
      const [[x0, y0], [x1, y1]] = placed.footprint_bbox_mm;
      expect(Math.abs(Math.min(...xs) - x0)).toBeLessThan(0.001);
      expect(Math.abs(Math.max(...xs) - x1)).toBeLessThan(0.001);
      expect(Math.abs(Math.min(...ys) - y0)).toBeLessThan(0.001);
      expect(Math.abs(Math.max(...ys) - y1)).toBeLessThan(0.001);
    });

    it('placed part boxes through planToGlb within 0.001 mm', async () => {
      expect(placedMisses(placed.parts, await placedBoxes(spec, at))).toEqual([]);
    });

    if (fx.chiral)
      it('acceptance 4: mirrored in x or in y (a dropped sign), the placed truths fail', async () => {
        const ids = [...(await placedBoxes(spec, at)).keys()].sort();
        for (const axis of [0, 1] as const) {
          const got = await placedBoxes(mirrored(spec, axis), at);
          // The mirrored piece is built and merged: every part is there, so a miss is a position.
          expect([...got.keys()].sort(), `axis ${axis}`).toEqual(ids);
          const misses = placedMisses(placed.parts, got);
          expect(misses.filter((m) => m.endsWith('missing'))).toEqual([]);
          const chiral = misses.filter((m) => fx.chiral!.parts.some((p) => m.startsWith(`${p}:`)));
          expect(chiral.length, `axis ${axis}`).toBeGreaterThan(0);
          // A mirror across the width leaves the full-width top where it was.
          if (axis === 0)
            expect(
              misses.filter((m) => m.startsWith('top:')),
              'top under an x mirror',
            ).toEqual([]);
        }
      });
  }
});
