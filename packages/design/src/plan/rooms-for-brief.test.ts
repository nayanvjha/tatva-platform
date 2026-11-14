import type { PlanBrief } from '@tatva/contracts';
import { describe, expect, it } from 'vitest';
import { planFixtures } from './benchmark';
import { regressionCases } from './benchmark/regression';
import { type RoomReq, roomsForBrief } from './generate';
import type { PlanRoomKey } from './india';

/** `roomsForBrief` as it was before BF-044 (main 0432574), kept here to prove the new one gives
 * the same rooms for every brief without the new fields. */
function legacyRoomsForBrief(brief: PlanBrief): RoomReq[] {
  const out: RoomReq[] = [];
  if (brief.extras.includes('foyer')) out.push({ key: 'foyer', id: 'foyer', name: 'Foyer' });
  out.push({ key: 'living', id: 'living', name: 'Living room' });
  out.push({ key: 'dining', id: 'dining', name: 'Dining' });
  out.push({
    key: 'kitchen',
    id: 'kitchen',
    name: brief.kitchen === 'open' ? 'Kitchen (open)' : 'Kitchen',
  });
  if (brief.extras.includes('utility'))
    out.push({ key: 'utility', id: 'utility', name: 'Utility' });
  if (brief.extras.includes('pooja')) out.push({ key: 'pooja', id: 'pooja', name: 'Pooja' });
  if (brief.extras.includes('store')) out.push({ key: 'store', id: 'store', name: 'Store' });
  if (brief.extras.includes('balcony'))
    out.push({ key: 'balcony', id: 'balcony', name: 'Balcony' });
  for (let i = 1; i <= brief.bedrooms; i++) {
    const key: PlanRoomKey =
      i === 1
        ? 'master_bedroom'
        : brief.priorities.includes('children') && i === 2
          ? 'kids_bedroom'
          : 'bedroom';
    out.push({
      key,
      id: `bed${i}`,
      name:
        i === 1 ? 'Master bedroom' : key === 'kids_bedroom' ? "Children's bedroom" : `Bedroom ${i}`,
    });
  }
  if (brief.extras.includes('study')) out.push({ key: 'study', id: 'study', name: 'Study' });
  let baths = brief.bathrooms;
  let n = 1;
  const attachTo = brief.bathrooms >= 2 ? Math.min(brief.bedrooms, brief.bathrooms - 1) : 0;
  for (let i = 1; i <= attachTo; i++) {
    out.push({
      key: 'bath_attached',
      id: `bath${n}`,
      name: i === 1 ? 'Master bathroom' : `Bathroom ${n}`,
      attachedTo: `bed${i}`,
    });
    baths--;
    n++;
  }
  for (; baths > 0; baths--, n++)
    out.push({
      key: 'bath_common',
      id: `bath${n}`,
      name:
        n === 1
          ? 'Bathroom'
          : baths === 1 && !out.some((r) => r.key === 'bath_common')
            ? 'Common bathroom'
            : `Common bathroom ${n}`,
      attachedTo: undefined,
    });
  return out;
}

const briefs = [
  ...planFixtures().map((f) => [f.id, f.brief] as const),
  ...regressionCases().map((c) => [c.id, c.brief] as const),
].filter(([, b]) => b.parking_cars === undefined && b.attached_baths === undefined);

describe('BF-044: roomsForBrief without the new fields is unchanged', () => {
  it.each(briefs.filter(([, b]) => !b.priorities.includes('elders')))('%s', (_id, brief) => {
    expect(roomsForBrief(brief)).toEqual(legacyRoomsForBrief(brief));
  });

  // With elders at home only the elders' bedroom's name and mark change (D-BF-0445), and with
  // children too the children's bedroom moves to the third bedroom.
  it.each(briefs.filter(([, b]) => b.priorities.includes('elders')))(
    '%s (elders)',
    (_id, brief) => {
      const now = roomsForBrief(brief);
      const before = legacyRoomsForBrief(brief);
      expect(now.map((r) => [r.id, r.attachedTo])).toEqual(before.map((r) => [r.id, r.attachedTo]));
      const elders = now.filter((r) => r.elders);
      expect(elders.length).toBe(1);
      expect(elders[0]!.name).toBe("Elders' bedroom");
    },
  );
});
