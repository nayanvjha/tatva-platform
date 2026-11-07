import { describe, expect, it } from 'vitest';
import { PlanRoomLinkBase } from './index';

// DS-007: the stored base of a plan room projection. The engine test
// (`packages/design/src/plan/room-link.test.ts`) parses every base `projectPlanRoom` returns for
// the TB-8 mirror and the TB-10 fixtures; this test pins the shape with one hand-built base equal
// to the TB-8 mirror's projection.

const base = {
  room_id: 'room-bed',
  level_id: 'l1',
  plan_version: 3,
  engine: 'plan-rules-2026.11-v1',
  shape: 'l_shape',
  width_mm: 3_600,
  depth_mm: 4_200,
  ceiling_height_mm: 2_900,
  wall_thickness_mm: 115,
  notches: [{ corner: 'ne', width_mm: 900, depth_mm: 1_200 }],
  openings: [
    {
      id: 'door-1',
      kind: 'door',
      wall: 'south',
      offset_mm: 2_300,
      width_mm: 900,
      height_mm: 2_100,
      sill_mm: 0,
      swing: 'in_right',
    },
    {
      id: 'window-1',
      kind: 'window',
      wall: 'north',
      offset_mm: 1_000,
      width_mm: 1_500,
      height_mm: 1_200,
      sill_mm: 900,
      swing: null,
    },
  ],
  states: {
    width: 'site_verified',
    depth: 'estimated',
    ceiling_height: 'calibrated',
    'notch:ne:width': 'estimated',
    'notch:ne:depth': 'estimated',
    'opening:door-1:width': 'site_verified',
    'opening:window-1:width': 'site_verified',
  },
};

describe('PlanRoomLinkBase (DS-007)', () => {
  it('accepts a projection base, with or without a plan version', () => {
    expect(PlanRoomLinkBase.parse(base)).toEqual(base);
    expect(PlanRoomLinkBase.safeParse({ ...base, plan_version: null }).success).toBe(true);
    expect(
      PlanRoomLinkBase.safeParse({
        ...base,
        shape: 'rectangle',
        notches: [],
        wall_thickness_mm: null,
      }).success,
    ).toBe(true);
  });

  it('rejects unknown keys at every level', () => {
    expect(PlanRoomLinkBase.safeParse({ ...base, extra: 1 }).success).toBe(false);
    expect(
      PlanRoomLinkBase.safeParse({ ...base, notches: [{ ...base.notches[0], extra: 1 }] }).success,
    ).toBe(false);
    expect(
      PlanRoomLinkBase.safeParse({ ...base, openings: [{ ...base.openings[0], extra: 1 }] })
        .success,
    ).toBe(false);
  });

  it('rejects unknown state keys and states, and out-of-range values', () => {
    expect(
      PlanRoomLinkBase.safeParse({ ...base, states: { ...base.states, colour: 'estimated' } })
        .success,
    ).toBe(false);
    expect(
      PlanRoomLinkBase.safeParse({ ...base, states: { ...base.states, width: 'verified' } })
        .success,
    ).toBe(false);
    expect(PlanRoomLinkBase.safeParse({ ...base, width_mm: 100_001 }).success).toBe(false);
    expect(PlanRoomLinkBase.safeParse({ ...base, plan_version: 0 }).success).toBe(false);
    expect(
      PlanRoomLinkBase.safeParse({
        ...base,
        openings: [{ ...base.openings[1], kind: 'opening' }],
      }).success,
    ).toBe(false);
  });
});
