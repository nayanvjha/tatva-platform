import { describe, expect, it } from 'vitest';
import { roomsForBrief } from '../generate';
import { ROOM_TABLE } from '../india';
import { DEFAULT_BRIEF } from '../language';
import { buildProgramme } from './programme';

describe('generator v2 programme (DS-019)', () => {
  it('takes the rooms of v1 for the brief, in the same order', () => {
    const brief = {
      ...DEFAULT_BRIEF,
      bedrooms: 3,
      bathrooms: 3,
      extras: ['pooja', 'foyer'] as const,
    };
    const p = buildProgramme({ ...brief, extras: [...brief.extras] });
    expect(p.rooms.map((r) => r.id)).toEqual(
      roomsForBrief({ ...brief, extras: [...brief.extras] }).map((r) => r.id),
    );
  });

  it('uses the India room table targets with the priority adjustments', () => {
    const plain = buildProgramme(DEFAULT_BRIEF);
    const big = buildProgramme({
      ...DEFAULT_BRIEF,
      priorities: ['large_living', 'large_bedrooms'],
    });
    const living = (p: typeof plain) => p.rooms.find((r) => r.key === 'living')!.target_mm2;
    expect(living(plain)).toBe(ROOM_TABLE.living.target_area_mm2);
    expect(living(big)).toBe(ROOM_TABLE.living.target_area_mm2 * 1.25);
    expect(big.rooms.find((r) => r.key === 'master_bedroom')!.target_mm2).toBeCloseTo(
      ROOM_TABLE.master_bedroom.target_area_mm2 * 1.15,
    );
  });

  it('zones rooms and links attached bathrooms to their bedrooms', () => {
    const p = buildProgramme({ ...DEFAULT_BRIEF, bedrooms: 2, bathrooms: 2 });
    expect(p.rooms.find((r) => r.key === 'living')!.zone).toBe('public');
    expect(p.rooms.find((r) => r.key === 'kitchen')!.zone).toBe('service');
    expect(p.rooms.find((r) => r.key === 'master_bedroom')!.zone).toBe('private');
    expect(p.bathOf.get('bed1')!.key).toBe('bath_attached');
    expect(p.target_mm2).toBe(p.rooms.reduce((s, r) => s + r.target_mm2, 0));
  });
});

describe('BF-044 programme: porch, elders and attached bathrooms', () => {
  it('adds the car porch for 1 or 2 cars, sized for its cars, and none without parking', () => {
    expect(buildProgramme(DEFAULT_BRIEF).rooms.some((r) => r.key === 'parking')).toBe(false);
    for (const cars of [1, 2]) {
      const p = buildProgramme({ ...DEFAULT_BRIEF, parking_cars: cars });
      const porch = p.rooms.find((r) => r.key === 'parking')!;
      expect(porch.name).toBe(cars === 2 ? 'Car porch (2 cars)' : 'Car porch');
      expect(porch.zone).toBe('public');
      expect(porch.min_width_mm).toBe(2_750 * cars);
      expect(porch.min_area_mm2).toBe(2_750 * cars * 5_400);
      expect(porch.habitable).toBe(false);
      expect(porch.wet).toBe(false);
    }
    expect(buildProgramme({ ...DEFAULT_BRIEF, parking_cars: 0 }).rooms.length).toBe(
      buildProgramme(DEFAULT_BRIEF).rooms.length,
    );
  });

  it("names the elders' bedroom: the second bedroom, or the only one", () => {
    const two = roomsForBrief({ ...DEFAULT_BRIEF, bedrooms: 3, priorities: ['elders'] });
    expect(two.find((r) => r.id === 'bed2')).toMatchObject({
      name: "Elders' bedroom",
      elders: true,
    });
    expect(two.find((r) => r.id === 'bed1')!.name).toBe('Master bedroom');
    const one = roomsForBrief({
      ...DEFAULT_BRIEF,
      bedrooms: 1,
      bathrooms: 1,
      priorities: ['elders'],
    });
    expect(one.find((r) => r.id === 'bed1')).toMatchObject({
      name: "Elders' bedroom",
      elders: true,
    });
    // With children too, the children's bedroom is the next one.
    const both = roomsForBrief({
      ...DEFAULT_BRIEF,
      bedrooms: 3,
      priorities: ['elders', 'children'],
    });
    expect(both.find((r) => r.id === 'bed3')!.key).toBe('kids_bedroom');
  });

  it('attaches exactly attached_baths: master first, then the elders, then in order', () => {
    const base = { ...DEFAULT_BRIEF, bedrooms: 3, bathrooms: 3 };
    for (const n of [0, 1, 2, 3]) {
      const rooms = roomsForBrief({ ...base, attached_baths: n });
      expect(rooms.filter((r) => r.key === 'bath_attached').length).toBe(n);
      expect(rooms.filter((r) => r.key === 'bath_common').length).toBe(3 - n);
    }
    const elders = roomsForBrief({ ...base, attached_baths: 2, priorities: ['elders'] });
    expect(elders.filter((r) => r.attachedTo).map((r) => r.attachedTo)).toEqual(['bed1', 'bed2']);
    const p = buildProgramme({ ...base, attached_baths: 1 });
    expect([...p.bathOf.keys()]).toEqual(['bed1']);
  });
});
