import { describe, expect, it } from 'vitest';
import { applyPlanCommand } from '../plan/commands';
import { createBlankPlan } from '../plan/model';
import {
  captureBlockers,
  isConfirmedForScoring,
  STUDIO_CONFIRMED,
  type CaptureState,
} from './confirm';
import { measureMm, pixelToSceneMm, pixelsToMm, planScaleFromReference } from './scale';

describe('scale maths (D-SI-05)', () => {
  it('turns a reference line and real length into mm per pixel', () => {
    const r = planScaleFromReference({
      from: { x: 0, y: 0 },
      to: { x: 100, y: 0 },
      realLengthMm: 3_000,
    });
    expect(r.ok).toBe(true);
    if (r.ok) {
      expect(r.scale.mmPerPixel).toBe(30);
      expect(pixelsToMm(r.scale, 50)).toBe(1_500);
    }
  });

  it('measures the real distance between two image points', () => {
    const r = planScaleFromReference({
      from: { x: 0, y: 0 },
      to: { x: 0, y: 200 },
      realLengthMm: 4_000,
    });
    if (!r.ok) throw new Error('scale should build');
    // 200 px = 4000 mm, so 20 mm/px; a 10px-by-0 line is 200 mm; a (30,40) line is 50px = 1000 mm.
    expect(measureMm(r.scale, { x: 0, y: 0 }, { x: 30, y: 40 })).toBe(1_000);
  });

  it('refuses a measurement before a scale is set (strict rule 9)', () => {
    expect(() => measureMm(null, { x: 0, y: 0 }, { x: 10, y: 0 })).toThrow(/No scale set/);
  });

  it('rejects a reference that is too short or out of range', () => {
    expect(
      planScaleFromReference({ from: { x: 0, y: 0 }, to: { x: 3, y: 0 }, realLengthMm: 3_000 }),
    ).toEqual({
      ok: false,
      error: 'reference_too_short_pixels',
    });
    expect(
      planScaleFromReference({ from: { x: 0, y: 0 }, to: { x: 100, y: 0 }, realLengthMm: 10 }),
    ).toEqual({
      ok: false,
      error: 'reference_length_out_of_range',
    });
  });

  it('maps a pixel point to a scene coordinate in mm', () => {
    const r = planScaleFromReference({
      from: { x: 0, y: 0 },
      to: { x: 100, y: 0 },
      realLengthMm: 1_000,
    });
    if (!r.ok) throw new Error('scale');
    expect(pixelToSceneMm(r.scale, { x: 20, y: 10 }, { x: 10, y: 10 })).toEqual({
      x_mm: 100,
      y_mm: 0,
    });
  });
});

describe('confirm-geometry gate (D-SI-05)', () => {
  function roomPlan() {
    let plan = createBlankPlan('Capture test');
    plan = applyPlanCommand(plan, {
      type: 'add_rect_room',
      x_mm: 0,
      y_mm: 0,
      w_mm: 4_000,
      h_mm: 4_000,
      name: 'Room',
      room_type: 'bedroom',
      source: 'extracted',
    });
    return plan;
  }

  const unconfirmed: CaptureState = {
    scaleSet: false,
    boundariesConfirmed: false,
    roomTypesConfirmed: false,
    entranceConfirmed: false,
  };

  it('blocks scoring until the scale, north, boundaries, types and entrance are confirmed', () => {
    const plan = roomPlan(); // no facing/north yet
    const blockers = captureBlockers(plan, unconfirmed).map((b) => b.key);
    expect(blockers).toContain('scale_set');
    expect(blockers).toContain('north_set');
    expect(blockers).toContain('room_types_confirmed');
    expect(isConfirmedForScoring(plan, unconfirmed)).toBe(false);
  });

  it('is confirmed once every step is done and north is set', () => {
    let plan = roomPlan();
    plan = applyPlanCommand(plan, { type: 'set_facing', facing: 'north' });
    expect(isConfirmedForScoring(plan, STUDIO_CONFIRMED)).toBe(true);
    expect(captureBlockers(plan, STUDIO_CONFIRMED)).toEqual([]);
  });

  it('still blocks when the plan has no rooms', () => {
    const empty = createBlankPlan('Empty');
    expect(captureBlockers(empty, STUDIO_CONFIRMED).map((b) => b.key)).toContain('has_rooms');
  });
});
