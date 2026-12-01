import { PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { boardPlanStart, furnitureFamilies } from './board-start';
import { emptyRequirements } from './requirements';

/** Scenario 2 W2.04: a board brief start never invents a size and places furniture by rule. */
const fields = [
  { kind: 'furniture' as const, text: 'A deep three-seat sofa', kept: true },
  { kind: 'furniture' as const, text: 'Low TV console', kept: true },
  { kind: 'furniture' as const, text: 'Cane armchair', kept: false },
  { kind: 'material' as const, text: 'Oak', kept: true },
];

describe('boardPlanStart', () => {
  it('whole home without a plot asks for width and depth, with reasons', () => {
    const r = boardPlanStart({ mode: 'whole_home', name: 'Home', fields, requirements: null });
    expect(r).toEqual({
      status: 'needs_measurements',
      missing: [
        { field: 'plot_width_mm', reason: 'The plot width is needed to fit the rooms.' },
        { field: 'plot_depth_mm', reason: 'The plot depth is needed to fit the rooms.' },
      ],
    });
  });

  it('whole home uses the project plot, or typed values, and says which', () => {
    const req = { ...emptyRequirements(), plot: { width_mm: 9000, depth_mm: 15000 } };
    const fromProject = boardPlanStart({
      mode: 'whole_home',
      name: 'H',
      fields,
      requirements: req,
    });
    expect(fromProject).toMatchObject({
      status: 'whole_home',
      plot_source: 'project',
      brief: { plot_width_mm: 9000, plot_depth_mm: 15000 },
    });
    const typed = boardPlanStart({
      mode: 'whole_home',
      name: 'H',
      fields,
      requirements: req,
      measurements: { plot_width_mm: 10000, plot_depth_mm: 18000 },
    });
    expect(typed).toMatchObject({ plot_source: 'typed', brief: { plot_width_mm: 10000 } });
  });

  it('one room needs its type and two lengths', () => {
    const r = boardPlanStart({ mode: 'one_room', name: 'R', fields, requirements: null });
    expect(r.status === 'needs_measurements' && r.missing.map((m) => m.field)).toEqual([
      'room_type',
      'room_length_mm',
      'room_width_mm',
    ]);
  });

  it('one room is a valid closed room typed by you, furnished only with what the board names', () => {
    const r = boardPlanStart({
      mode: 'one_room',
      name: 'Living',
      fields,
      requirements: null,
      measurements: { room: { type: 'living', length_mm: 3600, width_mm: 4200 } },
    });
    if (r.status !== 'one_room') throw new Error(r.status);
    expect(PlanScene.safeParse(r.scene).success).toBe(true);
    expect(r.scene.walls.every((w) => w.length.source === 'user')).toBe(true);
    expect(JSON.stringify(r.scene)).not.toContain('ai_estimate');
    expect(r.placed.some((k) => k.startsWith('sofa_'))).toBe(true);
    expect(r.placed).toContain('tv_unit');
    expect(r.placed).not.toContain('coffee_table');
    expect(r.scene.furniture).toHaveLength(r.placed.length);
    expect(r.left_out).toEqual([]);
  });

  it('names furniture families from kept lines only', () => {
    expect(furnitureFamilies(fields).map((f) => f.family)).toEqual(['sofa_', 'tv_unit']);
  });
});
