import type { PlanBrief, PlanFloorBrief } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import {
  checkFloorsBrief,
  DUPLEX_KITCHEN_TEXT,
  FLOOR_LIMIT_TEXT,
  floorProgrammes,
  isMultiFloorBrief,
  singleFloorBrief,
} from './floors';
import { generatePlansMultiFloor } from './multifloor';

const base: PlanBrief = {
  home: 'independent_house',
  plot_width_mm: 9_000,
  plot_depth_mm: 15_000,
  facing: null,
  bedrooms: 4,
  bathrooms: 4,
  kitchen: 'closed',
  extras: [],
  priorities: [],
  vastu: false,
  budget: 'unknown',
};
const fl = (
  bedrooms: number,
  bathrooms: number,
  kitchen: PlanFloorBrief['kitchen'],
  extras: PlanFloorBrief['extras'] = [],
): PlanFloorBrief => ({ bedrooms, bathrooms, kitchen, extras });

describe('per-floor programmes (DS-021 sub-task 3)', () => {
  it('gives each floor its own rooms; a floor with a kitchen has living and dining', () => {
    const r = floorProgrammes({
      ...base,
      kind: 'g_plus',
      floors: [fl(2, 2, 'closed', ['pooja']), fl(1, 1, 'open', ['balcony'])],
    });
    if (!r.ok) throw new Error(r.reason);
    const keys = r.floors.map((f) => f.programme.rooms.map((x) => x.key));
    expect(keys[0]).toEqual([
      'living',
      'dining',
      'kitchen',
      'pooja',
      'master_bedroom',
      'bedroom',
      'bath_attached',
      'bath_common',
    ]);
    // The first-floor home is its own home: its first bedroom is its master bedroom.
    expect(keys[1]).toEqual([
      'living',
      'dining',
      'kitchen',
      'balcony',
      'master_bedroom',
      'bath_common',
    ]);
    expect(r.floors.map((f) => f.name)).toEqual(['Ground floor', 'First floor']);
    expect(r.floors.map((f) => f.dwelling)).toEqual([0, 1]);
    expect(r.floors[1]!.programme.rooms.find((x) => x.key === 'kitchen')!.name).toBe(
      'Kitchen (open)',
    );
  });

  it('a duplex keeps living, dining and kitchen on the kitchen floor; bedrooms run on', () => {
    const r = floorProgrammes({
      ...base,
      kind: 'duplex',
      floors: [fl(1, 1, 'closed'), fl(2, 2, 'none', ['study', 'balcony'])],
    });
    if (!r.ok) throw new Error(r.reason);
    const up = r.floors[1]!.programme.rooms;
    expect(up.map((x) => x.key)).not.toContain('living');
    expect(up.map((x) => x.key)).not.toContain('kitchen');
    expect(up.map((x) => x.name)).toContain('Bedroom 2');
    expect(up.map((x) => x.name)).toContain('Bedroom 3');
    expect(r.floors[0]!.programme.rooms.map((x) => x.key)).toEqual(
      expect.arrayContaining(['living', 'dining', 'kitchen']),
    );
    expect(r.floors.map((f) => f.dwelling)).toEqual([0, 0]);
  });

  it('an upper floor without shared rooms puts one room at the stair side', () => {
    const r = floorProgrammes({
      ...base,
      kind: 'duplex',
      floors: [fl(1, 1, 'closed'), fl(2, 2, 'none')],
    });
    if (!r.ok) throw new Error(r.reason);
    const pub = r.floors[1]!.programme.rooms.filter((x) => x.zone === 'public');
    expect(pub).toHaveLength(1);
    expect(pub[0]!.key).toBe('bedroom');
  });

  it('a family lounge only when asked for on a floor without a kitchen', () => {
    const r = floorProgrammes({
      ...base,
      floors: [fl(1, 1, 'closed'), { ...fl(2, 1, 'none'), living: true }],
    });
    if (!r.ok) throw new Error(r.reason);
    expect(r.floors[1]!.programme.rooms[0]!.name).toBe('Family lounge');
  });

  it('elders at home moves a bedroom and a bathroom down to an empty ground floor', () => {
    const brief: PlanBrief = {
      ...base,
      priorities: ['elders'],
      kind: 'duplex',
      floors: [fl(0, 0, 'closed'), fl(3, 2, 'none')],
    };
    const r = floorProgrammes(brief);
    if (!r.ok) throw new Error(r.reason);
    expect(r.floors[0]!.floor.bedrooms).toBe(1);
    expect(r.floors[0]!.floor.bathrooms).toBe(1);
    expect(r.floors[1]!.floor.bedrooms).toBe(2);
    expect(r.notes[0]).toMatch(
      /Elders at home: one bedroom and one bathroom moved from the first floor/,
    );
    expect(r.floors[0]!.programme.rooms.some((x) => x.key === 'master_bedroom')).toBe(true);
  });

  it('elders at home leaves a ground floor that already has a bedroom and bathroom alone', () => {
    const r = floorProgrammes({
      ...base,
      priorities: ['elders'],
      kind: 'duplex',
      floors: [fl(1, 1, 'closed'), fl(2, 2, 'none')],
    });
    if (!r.ok) throw new Error(r.reason);
    expect(r.notes).toEqual([]);
    expect(r.floors[0]!.floor.bedrooms).toBe(1);
  });

  it('refuses four floors, and a duplex with two kitchens, in plain words', () => {
    const four = {
      ...base,
      floors: [fl(1, 1, 'closed'), fl(1, 1, 'none'), fl(1, 1, 'none'), fl(1, 1, 'none')],
    };
    const c = checkFloorsBrief(four);
    expect(c.ok).toBe(false);
    if (!c.ok) expect(c.reason).toBe(FLOOR_LIMIT_TEXT);
    expect(FLOOR_LIMIT_TEXT).toBe('Tatva lays out up to three floors.');
    const g = generatePlansMultiFloor({ brief: four, site: null });
    expect(g.ok).toBe(false);
    if (!g.ok) expect(g.reason).toBe(FLOOR_LIMIT_TEXT);
    const dup = checkFloorsBrief({
      ...base,
      kind: 'duplex',
      floors: [fl(1, 1, 'closed'), fl(1, 1, 'open')],
    });
    expect(dup.ok).toBe(false);
    if (!dup.ok) expect(dup.reason).toBe(DUPLEX_KITCHEN_TEXT);
  });

  it('a brief without floors, or with one, is a single-floor brief', () => {
    expect(isMultiFloorBrief(base)).toBe(false);
    expect(singleFloorBrief(base)).toBe(base);
    const one = { ...base, kind: 'single' as const, floors: [fl(2, 1, 'open', ['study'])] };
    expect(isMultiFloorBrief(one)).toBe(false);
    expect(singleFloorBrief(one)).toEqual({
      ...base,
      bedrooms: 2,
      bathrooms: 1,
      kitchen: 'open',
      extras: ['study'],
    });
    expect(isMultiFloorBrief({ ...base, floors: [fl(1, 1, 'closed'), fl(1, 1, 'none')] })).toBe(
      true,
    );
  });
});
