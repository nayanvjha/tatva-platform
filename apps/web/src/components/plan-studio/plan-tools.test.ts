import { PlanCamera } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { webFlagOn } from '../../lib/web-features';
import { fromPlanCamera, toPlanCamera } from './3d/View3DTools';

/** G-22: saved views go to the plan and back without moving, and the three switches' defaults. */
describe('saved 3D views', () => {
  it('keeps an orbit camera and a walk camera through the plan record', () => {
    const orbit = {
      kind: 'orbit' as const,
      target: { x: 4.5, y: 0.8, z: 6.25 },
      yaw: 0.7854,
      pitch: 0.6,
      distance: 14.2,
    };
    const p = toPlanCamera('From the garden', 'lvl_g', orbit);
    expect(PlanCamera.safeParse(p).success).toBe(true);
    expect(p).toMatchObject({
      target: { x_mm: 4500, y_mm: 6250, z_mm: 800 },
      distance_mm: 14200,
      eye: null,
    });
    const back = fromPlanCamera(p);
    expect(back.target).toEqual(orbit.target);
    expect(back.distance).toBeCloseTo(14.2, 3);
    expect(back.yaw).toBeCloseTo(orbit.yaw, 2);

    const walk = {
      kind: 'walk' as const,
      target: { x: 1, y: 1.6, z: 2 },
      yaw: -1.2,
      pitch: -0.1,
      eye: { x: 2, y: 1.6, z: 3 },
    };
    const w = toPlanCamera('Kitchen door', null, walk);
    expect(w.distance_mm).toBeNull();
    expect(fromPlanCamera(w).eye).toEqual(walk.eye);
  });
});

describe('Plan Studio tool switches', () => {
  it('are on in staging and off in production unless their variable says otherwise', () => {
    for (const id of ['plan_tape_measure', 'plan_ceilings', 'plan_saved_cameras'] as const) {
      expect(webFlagOn(id, { APP_ENV: 'staging' })).toBe(true);
      expect(webFlagOn(id, { APP_ENV: 'production' })).toBe(false);
    }
    expect(webFlagOn('plan_ceilings', { APP_ENV: 'production', PLAN_CEILINGS: 'on' })).toBe(true);
  });
});
