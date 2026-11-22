import type { PlanScene } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { analysePlan } from '../plan/analyse';
import { applyPlanCommand } from '../plan/commands';
import { placeWindow } from '../plan/language';
import { createBlankPlan } from '../plan/model';
import { DEFAULT_SAMPLES, type SampleConfig, roomSolarEstimates } from './exposure';
import { cityGeo } from './geo';
import { roomSolarEstimatesForPlan } from './index';

/**
 * SI-001 acceptance: a per-room estimate for a sample confirmed plan, every number labelled
 * `estimated` with a method and confidence, and an east-facing room showing more morning sun than
 * a west-facing one.
 */

/** Two rooms side by side sharing a vertical wall, facing north (bearing 0, so +x on the sheet is
 * east). The left room's only side exterior wall faces west; the right room's faces east. */
function twoRoomPlan(): PlanScene {
  let plan = createBlankPlan('Solar test');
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
  // A window on the west room's west wall and the east room's east wall, so each room's sun is read
  // from its one window facing (basis `window_facings`), not its shared north and south walls.
  const west = plan.rooms.find((r) => r.name === 'West room')!;
  const east = plan.rooms.find((r) => r.name === 'East room')!;
  const w = placeWindow(plan, analysePlan(plan), west, 'west');
  if (!w.ok) throw new Error(w.reason);
  plan = applyPlanCommand(plan, w.command);
  const e = placeWindow(plan, analysePlan(plan), east, 'east');
  if (!e.ok) throw new Error(e.reason);
  plan = applyPlanCommand(plan, e.command);
  return plan;
}

const MUMBAI = cityGeo('Mumbai')!;

const morning: SampleConfig = { ...DEFAULT_SAMPLES, startHour: 6, endHour: 10 };
const afternoon: SampleConfig = { ...DEFAULT_SAMPLES, startHour: 14, endHour: 18 };

describe('roomSolarEstimates', () => {
  it('labels every number as estimated with a method, basis and confidence', () => {
    const est = roomSolarEstimates(twoRoomPlan(), MUMBAI, 0);
    expect(est.length).toBe(2);
    for (const e of est) {
      expect(e.method).toBe('estimated');
      expect(['window_facings', 'exterior_wall_facings', 'no_exterior_wall']).toContain(e.basis);
      expect(['low', 'medium']).toContain(e.confidence);
      expect(e.reason).toMatch(/estimated/i);
    }
  });

  it('an east-facing room gets more morning sun than a west-facing one', () => {
    const plan = twoRoomPlan();
    const east = (cfg: SampleConfig) =>
      roomSolarEstimates(plan, MUMBAI, 0, cfg).find((e) => e.roomName === 'East room')!;
    const west = (cfg: SampleConfig) =>
      roomSolarEstimates(plan, MUMBAI, 0, cfg).find((e) => e.roomName === 'West room')!;
    expect(east(morning).directSunHoursEstimate).toBeGreaterThan(
      west(morning).directSunHoursEstimate,
    );
    // The mirror holds in the afternoon.
    expect(west(afternoon).directSunHoursEstimate).toBeGreaterThan(
      east(afternoon).directSunHoursEstimate,
    );
  });

  it('reports the compass facing of each room', () => {
    const est = roomSolarEstimates(twoRoomPlan(), MUMBAI, 0);
    const east = est.find((e) => e.roomName === 'East room')!;
    const west = est.find((e) => e.roomName === 'West room')!;
    expect(east.facings.some((f) => f.compass === 'E')).toBe(true);
    expect(west.facings.some((f) => f.compass === 'W')).toBe(true);
  });

  it('is deterministic (same inputs, same output)', () => {
    const plan = twoRoomPlan();
    expect(roomSolarEstimates(plan, MUMBAI, 0)).toEqual(roomSolarEstimates(plan, MUMBAI, 0));
  });

  it('makes no estimate when north is unknown', () => {
    expect(roomSolarEstimates(twoRoomPlan(), MUMBAI, null)).toEqual([]);
  });
});

describe('roomSolarEstimatesForPlan', () => {
  it('resolves the city and north and returns estimates', () => {
    const out = roomSolarEstimatesForPlan(twoRoomPlan(), 'Mumbai');
    expect(out.unavailable).toBeUndefined();
    expect(out.city?.city).toBe('Mumbai');
    expect(out.northBearingDeg).toBe(0);
    expect(out.estimates.length).toBe(2);
  });

  it('says the city is unknown when it is not in the table', () => {
    const out = roomSolarEstimatesForPlan(twoRoomPlan(), 'Atlantis');
    expect(out.unavailable).toBe('unknown_city');
    expect(out.estimates).toEqual([]);
  });

  it('says north is unknown when the plan has no facing', () => {
    const plan = createBlankPlan('No north');
    const out = roomSolarEstimatesForPlan(plan, 'Mumbai');
    expect(out.unavailable).toBe('unknown_north');
  });
});
