import { type PlanFurniture, PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { applyPlanCommands, createBlankPlan } from '../index';
import { carryPartSpecs } from './carry';

// AHS-P02.5 part B: a plain save never writes a part spec; the stored one is carried.

function plan(): PlanScene {
  const p = applyPlanCommands(createBlankPlan('Carry'), [
    {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 5_000,
      h_mm: 4_000,
      name: 'Dining',
      room_type: 'living',
    },
  ]);
  const table: PlanFurniture = {
    id: 'table_1',
    level_id: p.levels[0]!.id,
    item: { kind: 'generic', ref: 'dining_table', variant_ref: null, label: 'Table' },
    category: 'dining_table',
    x_mm: 2_500,
    y_mm: 2_000,
    rotation_deg: 0,
    size: {
      width_mm: 1_200,
      depth_mm: 600,
      height_mm: 750,
      source: 'generic_standard',
      note: null,
    },
    elevation_mm: 0,
    front_access: 'none',
    floor_layer: false,
    layer_id: null,
    locked: false,
  };
  return PlanScene.parse({ ...p, furniture: [table] });
}

const withSpec = (p: PlanScene) =>
  applyPlanCommands(p, [
    {
      type: 'set_part_spec',
      furniture_id: 'table_1',
      family: 'table',
      params: { overall_width: 1200, overall_depth: 600, table_height: 450 },
    },
  ]);

describe('carryPartSpecs', () => {
  it('drops a spec a client sends for a piece the stored version has none for', () => {
    const stored = plan();
    const crafted = withSpec(stored);
    const out = carryPartSpecs(stored, crafted);
    expect(out.furniture[0]!.part_spec).toBeUndefined();
    expect(carryPartSpecs(null, crafted).furniture[0]!.part_spec).toBeUndefined();
  });

  it('keeps the stored spec and its size, takes position as sent', () => {
    const stored = withSpec(plan());
    const sent: PlanScene = {
      ...stored,
      furniture: stored.furniture.map((f) => {
        const { part_spec: _x, ...rest } = f;
        return { ...rest, x_mm: 1_800, size: { ...f.size, width_mm: 2_000 } };
      }),
    };
    const out = carryPartSpecs(stored, sent).furniture[0]!;
    expect(out.part_spec).toEqual(stored.furniture[0]!.part_spec);
    expect(out.size).toEqual(stored.furniture[0]!.size);
    expect(out.x_mm).toBe(1_800);
  });

  it('does not hand a spec to a different piece that reuses the id', () => {
    const stored = withSpec(plan());
    const sent: PlanScene = {
      ...stored,
      furniture: stored.furniture.map((f) => ({
        ...f,
        category: 'sofa',
        item: { ...f.item, ref: 'sofa_3_seat' },
      })),
    };
    expect(carryPartSpecs(stored, sent).furniture[0]!.part_spec).toBeUndefined();
  });

  it('returns the scene unchanged when no piece has a spec', () => {
    const p = plan();
    expect(carryPartSpecs(p, p)).toBe(p);
  });
});
