import { describe, expect, it } from 'vitest';
import { applyPlanCommand } from '../plan/commands';
import { createBlankPlan } from '../plan/model';
import { planSolarCacheKey, shouldRecomputeSolar, SOLAR_MODEL_VERSION } from './cache';

function oneRoomPlan(w = 4_000) {
  let plan = createBlankPlan('Cache test');
  plan = applyPlanCommand(plan, {
    type: 'add_rect_room',
    x_mm: 0,
    y_mm: 0,
    w_mm: w,
    h_mm: 4_000,
    name: 'Room',
    room_type: 'bedroom',
    source: 'user',
  });
  plan = applyPlanCommand(plan, { type: 'set_facing', facing: 'north' });
  return plan;
}

const base = { cityLat: 19.08, cityLon: 72.88, northBearingDeg: 0 };

describe('planSolarCacheKey', () => {
  it('is stable for the same inputs and carries the model version', () => {
    const plan = oneRoomPlan();
    const k = planSolarCacheKey({ scene: plan, ...base });
    expect(k).toBe(planSolarCacheKey({ scene: plan, ...base }));
    expect(k.startsWith(SOLAR_MODEL_VERSION)).toBe(true);
  });

  it('changes when the geometry changes', () => {
    const a = planSolarCacheKey({ scene: oneRoomPlan(4_000), ...base });
    const b = planSolarCacheKey({ scene: oneRoomPlan(6_000), ...base });
    expect(a).not.toBe(b);
  });

  it('changes when the city or north changes', () => {
    const plan = oneRoomPlan();
    const k = planSolarCacheKey({ scene: plan, ...base });
    expect(planSolarCacheKey({ scene: plan, ...base, cityLat: 28.61, cityLon: 77.21 })).not.toBe(k);
    expect(planSolarCacheKey({ scene: plan, ...base, northBearingDeg: 45 })).not.toBe(k);
  });

  it('changes when the model version changes', () => {
    const plan = oneRoomPlan();
    const k = planSolarCacheKey({ scene: plan, ...base });
    expect(planSolarCacheKey({ scene: plan, ...base, modelVersion: 'other' })).not.toBe(k);
  });
});

describe('shouldRecomputeSolar', () => {
  it('recomputes when there is no previous key or it differs', () => {
    expect(shouldRecomputeSolar(null, 'k')).toBe(true);
    expect(shouldRecomputeSolar('old', 'k')).toBe(true);
    expect(shouldRecomputeSolar('k', 'k')).toBe(false);
  });
});
