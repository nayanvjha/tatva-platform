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
