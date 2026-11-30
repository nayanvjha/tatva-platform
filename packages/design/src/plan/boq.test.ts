import {
  BOQ_CAUTION_TEXT,
  BOQ_DISCLAIMER,
  PlanBoq,
  type PlanFurniture,
  type PlanScene,
  type PlanSource,
} from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { quantities } from '../quantities';
import { createBlankScene, measurement } from '../scene';
import { MM_PER_FOOT } from '../units';
import { analysePlan } from './analyse';
import {
  BOQ_CSV_HEADER,
  BOQ_NOTE_EMPTY,
  BOQ_NOTE_NO_ELECTRICAL,
  BOQ_NOTE_NO_FURNITURE,
  boqCsv,
  csvCell,
  planBoq,
} from './boq';
import fc from 'fast-check';
import { applyPlanCommand } from './commands';
import { finishSchedule, materialBoq, materialBoqCsv } from './finish-schedule';
import { twoFloors } from './fixtures/two-floor';
import { generatePlans } from './generate';
import { analyseLevels } from './levels';
import { DEFAULT_BRIEF } from './language';
import { createBlankPlan, planLevel } from './model';
import { planQuantities } from './outputs';

const AT = '2026-11-08T10:00:00.000Z';
const H = 3_000;

function rect(plan: PlanScene, x: number, w: number, name: string): PlanScene {
  return applyPlanCommand(plan, {
    type: 'add_rect_room',
    x_mm: x,
    y_mm: 0,
    w_mm: w,
    h_mm: 3_000,
    name,
    room_type: 'bedroom',
  });
}

/** The wall running along y = `y` between x0 and x1 (centre line). */
function wallAt(plan: PlanScene, x0: number, x1: number, y: number): string {
  const node = (id: string) => plan.nodes.find((n) => n.id === id)!;
  const w = plan.walls.find((w) => {
    const a = node(w.a);
    const b = node(w.b);
    return (
      a.y_mm === y &&
      b.y_mm === y &&
      Math.min(a.x_mm, b.x_mm) === x0 &&
      Math.max(a.x_mm, b.x_mm) === x1
    );
  });
  if (!w) throw new Error('no wall');
  return w.id;
}

/** The wall running along x = `x` (centre line). */
function wallAtX(plan: PlanScene, x: number): string {
  const node = (id: string) => plan.nodes.find((n) => n.id === id)!;
  const w = plan.walls.find((w) => node(w.a).x_mm === x && node(w.b).x_mm === x);
  if (!w) throw new Error('no wall');
  return w.id;
}

function addOpening(
  plan: PlanScene,
  wall_id: string,
  o: {
    kind?: 'door' | 'window' | 'opening';
    width?: number;
    height?: number;
    sill?: number;
    side?: 1 | -1;
    swing?: 'left' | 'right' | 'sliding' | 'none';
    offset?: number;
    source?: PlanSource;
  } = {},
): PlanScene {
  const kind = o.kind ?? 'door';
  return applyPlanCommand(plan, {
    type: 'add_opening',
    opening: {
      wall_id,
      kind,
      offset_mm: o.offset ?? 1_500,
      width_mm: o.width ?? 900,
      height_mm: o.height ?? 2_100,
      sill_mm: o.sill ?? (kind === 'window' ? 900 : 0),
      swing: o.swing ?? (kind === 'door' ? 'left' : 'none'),
      side: o.side ?? 1,
      source: o.source,
    },
  });
}

function oneRoom(): PlanScene {
  let p = rect(createBlankPlan('Flat 4B'), 0, 3_000, 'Bedroom');
  p = addOpening(p, wallAt(p, 0, 3_000, 0), { kind: 'door' });
  p = addOpening(p, wallAt(p, 0, 3_000, 3_000), {
    kind: 'window',
    width: 1_500,
    height: 1_200,
  });
  return p;
}

const line = (boq: PlanBoq, roomName: string, id: string) =>
  boq.rooms.find((r) => r.room_name === roomName)!.lines.find((l) => l.id.endsWith(id))!;

function furniture(id: string, x: number, y: number, ref = 'bed-queen'): PlanFurniture {
  return {
    id,
    level_id: 'l1',
    item: { kind: 'demo_template', ref, variant_ref: null, label: 'Queen bed' },
    category: 'bed',
    x_mm: x,
    y_mm: y,
    rotation_deg: 0,
    size: {
      width_mm: 1_600,
      depth_mm: 2_000,
      height_mm: 900,
      source: 'demo_template',
      note: null,
    },
    elevation_mm: 0,
    front_access: null,
    floor_layer: false,
    layer_id: null,
    locked: false,
  } as unknown as PlanFurniture;
}

describe('DS-056 bill of quantities: one room', () => {
  const plan = oneRoom();
  const an = analysePlan(plan);
  const room = an.rooms[0]!;
  const xs = room.inner_polygon.map((p) => p.x);
  const ys = room.inner_polygon.map((p) => p.y);
  const W = Math.max(...xs) - Math.min(...xs);
  const D = Math.max(...ys) - Math.min(...ys);
  const boq = planBoq(plan, { generated_at: AT, units: 'metric' });

  it('parses as the strict contract with the fixed disclaimer', () => {
    expect(PlanBoq.parse(boq)).toEqual(boq);
    expect(boq.disclaimer).toBe(BOQ_DISCLAIMER);
    expect(boq.rooms).toHaveLength(1);
    expect(boq.rooms[0]!.status).toBe('measured');
  });

  it('measures floor, skirting less a door, paint less openings and a flat ceiling', () => {
    expect(line(boq, 'Bedroom', ':flooring')).toMatchObject({
      quantity: Math.round((W * D) / 10_000) / 100,
      unit: 'sq_m',
    });
    expect(line(boq, 'Bedroom', ':skirting')).toMatchObject({
      quantity: Math.round((2 * (W + D) - 900) / 10) / 100,
      unit: 'running_m',
    });
    expect(line(boq, 'Bedroom', ':wall_finish').quantity).toBe(
      Math.round((2 * (W + D) * H - 900 * 2_100 - 1_500 * 1_200) / 10_000) / 100,
    );
    const ceiling = line(boq, 'Bedroom', ':ceiling');
    expect(ceiling.quantity).toBe(line(boq, 'Bedroom', ':flooring').quantity);
    expect(ceiling.formula).toMatch(/Flat ceiling assumed/);
  });

  it('gives every line a quantity, unit, formula, state and source counts', () => {
    for (const l of [...boq.rooms.flatMap((r) => r.lines), ...boq.home_lines]) {
      expect(l.quantity).toBeGreaterThanOrEqual(0);
      expect(l.unit).toBeTruthy();
      expect(l.formula.length).toBeGreaterThan(0);
      expect(l.source_counts).toBeTruthy();
      if (l.category !== 'furniture') expect(l.depends_on_state).not.toBeUndefined();
    }
    expect(line(boq, 'Bedroom', ':flooring').source_counts.user).toBe(4);
    expect(line(boq, 'Bedroom', ':wall_finish').source_counts.user).toBe(4 + 1 + 2);
  });

  it('lists doors and windows by type, and has no electrical section', () => {
    const lines = boq.rooms[0]!.lines;
    expect(lines.filter((l) => l.category === 'doors')).toHaveLength(1);
    expect(lines.find((l) => l.category === 'doors')!.item).toBe(
      'Door 900 × 2,100 mm, hinged left',
    );
    expect(lines.find((l) => l.category === 'windows')!.item).toBe(
      'Window 1,500 × 1,200 mm, sill 900 mm',
    );
    expect(lines.some((l) => l.category === 'electrical')).toBe(false);
    expect(boq.notes).toContain(BOQ_NOTE_NO_ELECTRICAL);
    expect(boq.notes).toContain(BOQ_NOTE_NO_FURNITURE);
  });

  it('agrees with the room designer formulas for the same room within 0.01', () => {
    const scene = createBlankScene({
      name: 'Bedroom',
      roomType: 'bedroom',
      width: measurement(W, 'tape', { onSite: true }),
      depth: measurement(D, 'tape', { onSite: true }),
      ceilingHeight: measurement(H, 'tape', { onSite: true }),
    });
    const rd = quantities({
      ...scene,
      room: {
        ...scene.room,
        openings: [
          {
            id: 'd',
            kind: 'door',
            wall: 'south',
            offset_mm: 1_000,
            width: measurement(900, 'tape', { onSite: true }),
            height_mm: 2_100,
            sill_mm: 0,
            swing: 'in_left',
          },
          {
            id: 'w',
            kind: 'window',
            wall: 'north',
            offset_mm: 1_000,
            width: measurement(1_500, 'tape', { onSite: true }),
            height_mm: 1_200,
            sill_mm: 900,
            swing: null,
          },
        ],
      },
    });
    const q = (id: string) => rd.find((l) => l.id === id)!.quantity;
    expect(Math.abs(line(boq, 'Bedroom', ':flooring').quantity - q('floor'))).toBeLessThanOrEqual(
      0.01,
    );
    expect(
      Math.abs(line(boq, 'Bedroom', ':skirting').quantity - q('skirting')),
    ).toBeLessThanOrEqual(0.01);
    expect(
      Math.abs(line(boq, 'Bedroom', ':wall_finish').quantity - q('walls')),
    ).toBeLessThanOrEqual(0.01);
  });

  it('converts to feet from millimetres, not from the rounded metres', () => {
    const ft = planBoq(plan, { generated_at: AT, units: 'imperial' });
    expect(line(ft, 'Bedroom', ':flooring')).toMatchObject({
      quantity: Math.round(((W * D) / (MM_PER_FOOT * MM_PER_FOOT)) * 100) / 100,
      unit: 'sq_ft',
    });
    expect(line(ft, 'Bedroom', ':skirting')).toMatchObject({
      quantity: Math.round(((2 * (W + D) - 900) / MM_PER_FOOT) * 100) / 100,
      unit: 'running_ft',
    });
    expect(ft.rooms[0]!.lines.find((l) => l.category === 'doors')!.item).toBe(
      'Door 900 × 2,100 mm (2 ft 11 in × 6 ft 11 in), hinged left',
    );
  });

  it('keeps planQuantities as it was (the BOQ is a view beside it)', () => {
    expect(planQuantities(plan).map((l) => l.id)).toEqual(
      planQuantities(oneRoom()).map((l) => l.id),
    );
    expect(planQuantities(plan).find((l) => l.id.startsWith('floor_'))!.quantity).toBe(
      line(boq, 'Bedroom', ':flooring').quantity,
    );
  });
});

describe('DS-056 bill of quantities: two rooms and doors', () => {
  function two(side: 1 | -1): PlanScene {
    let p = rect(createBlankPlan('Two rooms'), 0, 3_000, 'Alpha');
    p = rect(p, 3_000, 3_000, 'Beta');
    return addOpening(p, wallAtX(p, 3_000), { kind: 'door', side, offset: 1_500 });
  }

  it('gives an interior wall one face to each room it bounds', () => {
    const p = two(1);
    const an = analysePlan(p);
    const boq = planBoq(p, { generated_at: AT });
    for (const r of an.rooms) {
      const name = r.room.name;
      expect(line(boq, name, ':wall_finish').quantity).toBe(
        Math.round((r.inner_perimeter_mm * H - 900 * 2_100) / 10_000) / 100,
      );
      expect(line(boq, name, ':skirting').quantity).toBe(
        Math.round((r.inner_perimeter_mm - 900) / 10) / 100,
      );
    }
    const a = an.rooms.find((r) => r.room.name === 'Alpha')!;
    const b = an.rooms.find((r) => r.room.name === 'Beta')!;
    const shared = p.walls.find((w) => w.id === wallAtX(p, 3_000))!.thickness_mm;
    expect(Math.max(...a.inner_polygon.map((q) => q.x))).toBeCloseTo(3_000 - shared / 2, 3);
    expect(Math.min(...b.inner_polygon.map((q) => q.x))).toBeCloseTo(3_000 + shared / 2, 3);
  });

  it('counts a door once, in the room on its swing side', () => {
    const doorsIn = (boq: PlanBoq, name: string) =>
      boq.rooms
        .find((r) => r.room_name === name)!
        .lines.filter((l) => l.category === 'doors')
        .reduce((s, l) => s + l.quantity, 0);
    const p1 = two(1);
    const p2 = two(-1);
    const b1 = planBoq(p1, { generated_at: AT });
    const b2 = planBoq(p2, { generated_at: AT });
    expect(doorsIn(b1, 'Alpha') + doorsIn(b1, 'Beta')).toBe(1);
    expect(doorsIn(b2, 'Alpha') + doorsIn(b2, 'Beta')).toBe(1);
    expect(doorsIn(b1, 'Alpha')).not.toBe(doorsIn(b2, 'Alpha'));
    // The wall runs along x = 3000; its a to b direction decides which side is "left".
    const node = (id: string) => p1.nodes.find((n) => n.id === id)!;
    const w = p1.walls.find((x) => x.id === wallAtX(p1, 3_000))!;
    const up = node(w.b).y_mm > node(w.a).y_mm;
    // Left of an upward wall (maths axes) is towards smaller x: Alpha.
    expect(doorsIn(b1, up ? 'Alpha' : 'Beta')).toBe(1);
    expect(b1.home_lines.find((l) => l.id === 'home:schedule:doors')!.quantity).toBe(1);
  });

  it('lists ventilators apart from windows', () => {
    let p = rect(createBlankPlan('Bath'), 0, 3_000, 'Bath');
    p = addOpening(p, wallAt(p, 0, 3_000, 0), {
      kind: 'window',
      width: 600,
      height: 450,
      sill: 1_800,
    });
    p = addOpening(p, wallAt(p, 0, 3_000, 3_000), { kind: 'window', width: 1_200, height: 1_200 });
    const boq = planBoq(p, { generated_at: AT });
    const lines = boq.rooms[0]!.lines;
    expect(lines.find((l) => l.category === 'ventilators')!.item).toBe(
      'Ventilator 600 × 450 mm, sill 1,800 mm',
    );
    expect(lines.filter((l) => l.category === 'windows')).toHaveLength(1);
    expect(boq.home_lines.find((l) => l.id === 'home:schedule:ventilators')!.quantity).toBe(1);
    expect(boq.home_lines.find((l) => l.id === 'home:schedule:windows')!.quantity).toBe(1);
  });
});

describe('DS-056 bill of quantities: provenance, furniture, errors', () => {
  it('shows the weakest state and source counts, and cautions on Tatva AI estimates', () => {
    let p = oneRoom();
    const ids = p.walls.map((w) => w.id);
    p = applyPlanCommand(p, {
      type: 'set_wall_source',
      ids: ids.slice(0, 2),
      source: 'calibrated',
    });
    let boq = planBoq(p, { generated_at: AT });
    let floor = line(boq, 'Bedroom', ':flooring');
    expect(floor.source_counts).toMatchObject({ user: 2, calibrated: 2, ai_estimate: 0 });
    expect(floor.depends_on_state).toBe('estimated');
    expect(floor.caution).toBe(false);
    p = applyPlanCommand(p, { type: 'set_wall_source', ids: ids.slice(2), source: 'calibrated' });
    floor = line(planBoq(p, { generated_at: AT }), 'Bedroom', ':flooring');
    expect(floor.depends_on_state).toBe('calibrated');
    p = applyPlanCommand(p, { type: 'set_wall_source', ids: [ids[0]!], source: 'ai_estimate' });
    boq = planBoq(p, { generated_at: AT });
    floor = line(boq, 'Bedroom', ':flooring');
    expect(floor.source_counts).toMatchObject({ ai_estimate: 1, calibrated: 3 });
    expect(floor.caution).toBe(true);
    expect(boqCsv(boq)).toContain(BOQ_CAUTION_TEXT);
  });

  it('counts placed furniture per item in its room', () => {
    const p = {
      ...oneRoom(),
      furniture: [
        furniture('f1', 1_000, 1_000),
        furniture('f2', 2_000, 2_000),
        furniture('f3', 9_000, 9_000),
      ],
    };
    const boq = planBoq(p, { generated_at: AT });
    const f = boq.rooms[0]!.lines.filter((l) => l.category === 'furniture');
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ item: 'Queen bed', quantity: 2, unit: 'nos' });
    expect(f[0]!.depends_on_state).toBeNull();
    expect(boq.home_lines.find((l) => l.category === 'furniture')!.item).toMatch(/not in a room/);
    expect(boq.notes).not.toContain(BOQ_NOTE_NO_FURNITURE);
  });

  it('lists a room that is not closed, with no zero area', () => {
    const p = applyPlanCommand(oneRoom(), {
      type: 'add_room',
      name: 'Terrace',
      room_type: 'balcony',
      x_mm: 20_000,
      y_mm: 20_000,
    });
    const boq = planBoq(p, { generated_at: AT });
    const t = boq.rooms.find((r) => r.room_name === 'Terrace')!;
    expect(t).toMatchObject({ status: 'not_closed', lines: [] });
    expect(t.reason).toMatch(/do not close/);
    expect(boqCsv(boq)).toContain('Room not closed');
  });

  it('catches an engine fault in one room and returns the rest', () => {
    let p = rect(createBlankPlan('Two'), 0, 3_000, 'Alpha');
    p = rect(p, 3_000, 3_000, 'Beta');
    const an = analysePlan(p);
    const broken = an.rooms.find((r) => r.room.name === 'Beta')!;
    (broken as { inner_holes: unknown }).inner_holes = null;
    const errors: string[] = [];
    const boq = planBoq(p, {
      generated_at: AT,
      analyses: new Map([['l1', an]]),
      onRoomError: (id) => errors.push(id),
    });
    expect(boq.rooms.find((r) => r.room_name === 'Beta')).toMatchObject({
      status: 'failed',
      lines: [],
    });
    expect(boq.rooms.find((r) => r.room_name === 'Alpha')!.status).toBe('measured');
    expect(errors).toEqual([broken.room.id]);
  });

  it('says "Draw or generate a plan first" and writes only the header for an empty plan', () => {
    const boq = planBoq(createBlankPlan('Empty'), { generated_at: AT });
    expect(boq.rooms).toEqual([]);
    expect(boq.home_lines).toEqual([]);
    expect(boq.notes).toContain(BOQ_NOTE_EMPTY);
    expect(boqCsv(boq)).toBe(`${BOQ_CSV_HEADER.join(',')}\r\n`);
  });
});

describe('DS-056 bill of quantities: CSV', () => {
  it('writes the same bytes for the same plan, rooms by floor then name then id', () => {
    const res = generatePlans(DEFAULT_BRIEF);
    if (!res.ok) throw new Error('generator refused');
    const scene = res.variants[0]!.scene;
    const a = boqCsv(planBoq(scene, { generated_at: AT }));
    const b = boqCsv(planBoq(structuredClone(scene), { generated_at: AT }));
    expect(a).toBe(b);
    const boq = planBoq(scene, { generated_at: AT, analyses: analyseLevels(scene) });
    expect(boqCsv(boq)).toBe(a);
    const names = boq.rooms.map((r) => r.room_name);
    expect(names).toEqual([...names].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0)));
    expect(a.split('\r\n')[0]).toBe(BOQ_CSV_HEADER.join(','));
  });

  it('has no price, rate, amount or currency in a generated home', () => {
    const res = generatePlans(DEFAULT_BRIEF);
    if (!res.ok) throw new Error('generator refused');
    const csv = boqCsv(planBoq(res.variants[0]!.scene, { generated_at: AT }));
    expect(csv).not.toMatch(
      /₹|\bINR\b|\bRs\.?\s?\d|\brates?\b|\bprices?\b|\bamounts?\b|\bcurrency\b/i,
    );
    const json = JSON.stringify(planBoq(res.variants[0]!.scene, { generated_at: AT }));
    expect(json).not.toMatch(/"(rate|price|amount|currency)[a-z_]*":/i);
  });

  it('writes formula-like cells as text and quotes per RFC 4180', () => {
    const p = applyPlanCommand(oneRoom(), {
      type: 'update_room',
      id: oneRoom().rooms[0]!.id,
      name: '=HYPERLINK("x")',
    });
    const csv = boqCsv(planBoq(p, { generated_at: AT }));
    expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
    expect(csv).not.toMatch(/(^|,)=HYPERLINK/m);
    expect(csvCell('+1')).toBe("'+1");
    expect(csvCell('-1')).toBe("'-1");
    expect(csvCell('@a')).toBe("'@a");
    expect(csvCell('\tx')).toBe("'\tx");
    expect(csvCell('\rx')).toBe(`"'\rx"`);
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('plain')).toBe('plain');
  });

  it('groups rooms by floor on a plan with floors', () => {
    const scene = twoFloors('all');
    const boq = planBoq(scene, { generated_at: AT });
    const levelOrder = boq.rooms.map((r) => r.level_id);
    const ground = planLevel(scene).id;
    expect(levelOrder[0]).toBe(ground);
    expect(boq.rooms.every((r) => r.level_name !== null)).toBe(true);
    const firstUpper = levelOrder.findIndex((l) => l !== ground);
    if (firstUpper >= 0) expect(levelOrder.slice(firstUpper).includes(ground)).toBe(false);
    expect(PlanBoq.safeParse(boq).success).toBe(true);
  });
});

describe('BF-090 generic pieces in the bill of quantities', () => {
  it('lists a generic piece by its label with the word Generic', () => {
    const f = furniture('g1', 1_000, 1_000);
    const p = {
      ...oneRoom(),
      furniture: [
        {
          ...f,
          item: {
            kind: 'generic' as const,
            ref: 'bed_king',
            variant_ref: null,
            label: 'King-size bed',
          },
          size: { ...f.size, source: 'generic_standard' as const },
        },
      ],
    };
    const line = planBoq(p, { generated_at: AT }).rooms[0]!.lines.find(
      (l) => l.category === 'furniture',
    )!;
    expect(line.item).toBe('King-size bed (Generic)');
    expect(line.formula).toMatch(/generic, not a real product/);
  });
});

describe('W2.08 material BOQ equals the room BOQ', () => {
  const home = () => {
    const res = generatePlans(DEFAULT_BRIEF);
    if (!res.ok) throw new Error('generator refused');
    return res.variants[0]!.scene;
  };
  /** Per finish and category, the room-wise total in raw mm (from the finish schedule surfaces). */
  const roomTotals = (scene: PlanScene) => {
    const out = new Map<string, number>();
    for (const r of finishSchedule(scene, { generated_at: AT }).rooms)
      for (const s of r.surfaces) {
        const cat =
          s.surface === 'floor' ? 'flooring' : s.surface === 'wall' ? 'wall_finish' : 'ceiling';
        const k = `${cat}:${s.finish_id ?? 'none'}`;
        out.set(k, (out.get(k) ?? 0) + s.net_mm2);
        if (s.surface === 'floor' && s.skirting_mm !== null) {
          const sk = `skirting:${s.finish_id ?? 'none'}`;
          out.set(sk, (out.get(sk) ?? 0) + s.skirting_mm);
        }
      }
    return out;
  };
  const materialTotals = (scene: PlanScene) =>
    new Map(materialBoq(scene, { generated_at: AT }).lines.map((l) => [l.id, l.raw_mm]));

  it('adds up to the room totals to the square millimetre on the benchmark home', () => {
    const scene = home();
    expect(materialTotals(scene)).toEqual(roomTotals(scene));
    // And the room-wise BOQ lines carry the same finish and a surface reference.
    const boq = planBoq(scene, { generated_at: AT });
    const measured = boq.rooms.filter((r) => r.status === 'measured');
    for (const r of measured)
      for (const l of r.lines.filter((x) =>
        ['flooring', 'skirting', 'wall_finish', 'ceiling'].includes(x.category),
      )) {
        expect(l.surface_ref).toMatch(new RegExp(`^room:${r.room_id}:`));
        expect(l).toHaveProperty('finish_id');
      }
    const m = materialBoq(scene, { generated_at: AT });
    const floorArea = (b: PlanBoq) =>
      b.rooms.flatMap((r) => r.lines).filter((l) => l.category === 'flooring');
    const sumRooms = floorArea(boq).reduce((s, l) => s + l.quantity, 0);
    const sumMaterial = m.lines
      .filter((l) => l.category === 'flooring')
      .reduce((s, l) => s + l.quantity, 0);
    expect(Math.abs(sumRooms - sumMaterial)).toBeLessThanOrEqual(0.01 * floorArea(boq).length);
  });

  it('moves a floor total to marble when the living room floor changes (AC-02)', () => {
    let scene = home();
    const living = scene.rooms.find((r) => r.type === 'living') ?? scene.rooms[0]!;
    const before = materialTotals(scene);
    const old = `flooring:${living.finishes?.floor ?? scene.style.floor}`;
    scene = applyPlanCommand(scene, {
      type: 'update_room',
      id: living.id,
      finishes: { floor: 'marble-white' },
    });
    const after = materialTotals(scene);
    const area = finishSchedule(scene, { generated_at: AT })
      .rooms.find((r) => r.room_id === living.id)!
      .surfaces.find((s) => s.surface === 'floor')!.net_mm2;
    expect(after.get('flooring:marble-white')! - (before.get('flooring:marble-white') ?? 0)).toBe(
      area,
    );
    expect((before.get(old) ?? 0) - (after.get(old) ?? 0)).toBe(area);
    const marble = materialBoq(scene, { generated_at: AT }).lines.find(
      (l) => l.id === 'flooring:marble-white',
    )!;
    expect(marble.rooms.reduce((s, r) => s + r.raw_mm, 0)).toBe(marble.raw_mm);
  });

  it('changes both rooms on a moved wall and keeps the totals equal (AC-03)', () => {
    let p = rect(createBlankPlan('Two rooms'), 0, 3_000, 'Bedroom');
    p = rect(p, 3_000, 3_000, 'Study');
    const shared = wallAtX(p, 3_000);
    const w = p.walls.find((x) => x.id === shared)!;
    const area = (s: PlanScene, name: string) =>
      finishSchedule(s, { generated_at: AT })
        .rooms.find((r) => r.room_name === name)!
        .surfaces.find((x) => x.surface === 'floor')!.net_mm2;
    const before = [area(p, 'Bedroom'), area(p, 'Study')];
    p = applyPlanCommand(p, { type: 'move_wall', id: w.id, dx_mm: 100, dy_mm: 0 });
    // The bedroom gains 100 mm by its inside depth, the study loses the same.
    const depth = 3_000 - w.thickness_mm;
    expect(area(p, 'Bedroom') - before[0]!).toBeCloseTo(100 * depth, 3);
    expect(before[1]! - area(p, 'Study')).toBeCloseTo(100 * depth, 3);
    expect(area(p, 'Bedroom')).toBeGreaterThan(before[0]!);
    expect(area(p, 'Study')).toBeLessThan(before[1]!);
    expect(materialTotals(p)).toEqual(roomTotals(p));
  });

  it('keeps totals equal for random finish choices (property)', () => {
    const scene = home();
    const floors = ['marble-white', 'tile-vitrified-ivory', 'kota-stone', 'oak-natural'];
    const paints = ['paint-ivory', 'paint-olive', 'gypsum-white', 'paint-terracotta'];
    fc.assert(
      fc.property(
        fc.array(fc.tuple(fc.nat(scene.rooms.length - 1), fc.nat(3), fc.nat(3)), { maxLength: 12 }),
        (picks) => {
          let s = scene;
          for (const [i, f, w] of picks)
            s = applyPlanCommand(s, {
              type: 'update_room',
              id: scene.rooms[i]!.id,
              finishes: { floor: floors[f]!, wall: paints[w]! },
            });
          const m = materialTotals(s);
          const r = roomTotals(s);
          return m.size === r.size && [...m].every(([k, v]) => r.get(k) === v);
        },
      ),
      { numRuns: 25 },
    );
  });

  it('has no money field anywhere in the material BOQ or the finish schedule (AC-08)', () => {
    const scene = home();
    const text = JSON.stringify([
      materialBoq(scene, { generated_at: AT }),
      finishSchedule(scene, { generated_at: AT }),
      planBoq(scene, { generated_at: AT }),
    ]);
    for (const k of ['"rate"', '"amount"', '"price"', '"currency"', '"wastage"'])
      expect(text).not.toContain(k);
    const csv = materialBoqCsv(materialBoq(scene, { generated_at: AT }));
    expect(csv.split('\r\n')[0]).toBe('Category,Finish,Room,Quantity,Unit,Surfaces');
    expect(csv).not.toMatch(/rate|amount|price|currency|wastage/i);
  });
});
