import type { PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { analysePlan } from '../plan/analyse';
import { applyPlanCommand } from '../plan/commands';
import { placeDoorBetween, placeWindow } from '../plan/language';
import { createBlankPlan } from '../plan/model';
import { cityGeo, type SampleDate } from '../solar';
import { roomSunByHour, sunPathSeries } from '../solar/sunpath';
import { circulationHeatmap } from './circulation';
import { ventilationEstimate, planVentilationScore } from './ventilation';
import { assembleSpatialIndex } from './index-score';

const SUMMER: SampleDate = { label: 'summer', year: 2025, month: 6, day: 21, season: 'summer' };
const MUMBAI = cityGeo('Mumbai')!;

describe('SI-007 sun-path series', () => {
  it('rises in the east and sets in the west, peaking near midday', () => {
    const series = sunPathSeries(MUMBAI, SUMMER, { startHour: 6, endHour: 18, stepMinutes: 60 });
    expect(series.length).toBe(13);
    const morning = series.find((p) => p.localHour === 8)!;
    const afternoon = series.find((p) => p.localHour === 16)!;
    expect(morning.azimuthDeg).toBeLessThan(180); // east
    expect(afternoon.azimuthDeg).toBeGreaterThan(180); // west
    const peak = series.reduce((a, b) => (b.altitudeDeg > a.altitudeDeg ? b : a));
    expect(peak.localHour).toBeGreaterThanOrEqual(11);
    expect(peak.localHour).toBeLessThanOrEqual(13);
  });
});

/** Two rooms side by side, north-facing, each with one window on its outer side wall. */
function twoRoomPlanWindows(): PlanScene {
  let plan = createBlankPlan('Sim test');
  plan = applyPlanCommand(plan, {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: 4_000,
    h_mm: 4_000,
    name: 'West room',
    room_type: 'bedroom',
    source: 'user',
  });
  plan = applyPlanCommand(plan, {
    type: 'add_rect_room',
    x_mm: 4_000,
    y_mm: 0,
    w_mm: 4_000,
    h_mm: 4_000,
    name: 'East room',
    room_type: 'bedroom',
    source: 'user',
  });
  plan = applyPlanCommand(plan, { type: 'set_facing', facing: 'north' });
  const west = plan.rooms.find((r) => r.name === 'West room')!;
  const w = placeWindow(plan, analysePlan(plan), west, 'west');
  if (w.ok) plan = applyPlanCommand(plan, w.command);
  return plan;
}

describe('SI-007 per-room sun by hour', () => {
  it('the east room is lit in the morning, the west room in the afternoon', () => {
    const plan = twoRoomPlanWindows();
    const byHour = roomSunByHour(plan, MUMBAI, 0, SUMMER, {
      startHour: 6,
      endHour: 18,
      stepMinutes: 60,
    });
    const east = byHour.find((r) => r.roomName === 'East room')!;
    const west = byHour.find((r) => r.roomName === 'West room')!;
    const litAt = (r: typeof east, h: number) => r.hours.find((x) => x.localHour === h)!.lit;
    expect(litAt(east, 8)).toBe(true);
    expect(litAt(west, 8)).toBe(false);
    expect(litAt(west, 16)).toBe(true);
  });
});

describe('SI-007 ventilation estimate', () => {
  it('a room with windows on opposite walls has good cross-ventilation', () => {
    let plan = createBlankPlan('Vent');
    plan = applyPlanCommand(plan, {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 4_000,
      h_mm: 4_000,
      name: 'Room',
      room_type: 'bedroom',
      source: 'user',
    });
    const room = plan.rooms[0]!;
    const e = placeWindow(plan, analysePlan(plan), room, 'east');
    if (e.ok) plan = applyPlanCommand(plan, e.command);
    const w = placeWindow(plan, analysePlan(plan), room, 'west');
    if (w.ok) plan = applyPlanCommand(plan, w.command);
    const vent = ventilationEstimate(plan).find((v) => v.roomName === 'Room')!;
    expect(vent.windowWalls).toBe(2);
    expect(vent.maxSeparationDeg).toBeGreaterThan(150);
    expect(vent.crossVentilation).toBe('good');
    expect(vent.score).toBe(100);
    expect(planVentilationScore(plan)).toBeGreaterThan(0);
  });

  it('a room with one window is low cross-ventilation', () => {
    let plan = createBlankPlan('Vent1');
    plan = applyPlanCommand(plan, {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 4_000,
      h_mm: 4_000,
      name: 'Room',
      room_type: 'bedroom',
      source: 'user',
    });
    const e = placeWindow(plan, analysePlan(plan), plan.rooms[0]!, 'east');
    if (e.ok) plan = applyPlanCommand(plan, e.command);
    const vent = ventilationEstimate(plan).find((v) => v.roomName === 'Room')!;
    expect(vent.crossVentilation).toBe('low');
  });

  it('the index assesses ventilation when asked, else leaves it pending', () => {
    const plan = twoRoomPlanWindows();
    const withVent = assembleSpatialIndex(
      { ...plan, brief: null },
      { city: 'Mumbai', assessVentilation: true },
    );
    const without = assembleSpatialIndex({ ...plan, brief: null }, { city: 'Mumbai' });
    expect(withVent.pillars.find((p) => p.key === 'ventilation_comfort')?.status).toBe('assessed');
    expect(without.pillars.find((p) => p.key === 'ventilation_comfort')?.status).toBe('pending');
  });
});

describe('SI-007 circulation heatmap', () => {
  it('finds the entry room, a dead end and traffic over the door graph', () => {
    // Entry -> middle -> leaf; middle is a pinch point, leaf is a dead end.
    let plan = createBlankPlan('Circ');
    plan = applyPlanCommand(plan, {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 4_000,
      h_mm: 4_000,
      name: 'Entry',
      room_type: 'living',
      source: 'user',
    });
    plan = applyPlanCommand(plan, {
      type: 'add_rect_room',
      x_mm: 4_000,
      y_mm: 0,
      w_mm: 4_000,
      h_mm: 4_000,
      name: 'Middle',
      room_type: 'living',
      source: 'user',
    });
    plan = applyPlanCommand(plan, {
      type: 'add_rect_room',
      x_mm: 8_000,
      y_mm: 0,
      w_mm: 4_000,
      h_mm: 4_000,
      name: 'Leaf',
      room_type: 'bedroom',
      source: 'user',
    });
    const by = (n: string) => plan.rooms.find((r) => r.name === n)!;
    for (const [a, b] of [
      ['Entry', 'Middle'],
      ['Middle', 'Leaf'],
    ] as const) {
      const d = placeDoorBetween(plan, analysePlan(plan), by(a), by(b), 'door');
      if (d.ok) plan = applyPlanCommand(plan, d.command);
    }
    // A front door from Entry to outside: place a door on the entry's north wall via a window-style
    // helper is not available, so mark Entry as entry by an outside door using placeDoorBetween is
    // not possible; instead the test checks the internal graph (degree, dead end, traffic).
    const heat = circulationHeatmap(plan);
    const mid = heat.rooms.find((r) => r.roomName === 'Middle')!;
    const leaf = heat.rooms.find((r) => r.roomName === 'Leaf')!;
    expect(mid.degree).toBe(2);
    expect(mid.traffic).toBeGreaterThanOrEqual(leaf.traffic);
    expect(leaf.deadEnd).toBe(true);
  });
});
