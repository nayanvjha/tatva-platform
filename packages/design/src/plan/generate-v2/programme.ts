import type { PlanBrief, RoomType } from '@tatva/contracts';
import { type RoomReq, roomsForBrief, roomTargetArea } from '../generate';
import { isHabitable, isWet, type PlanRoomKey, ROOM_TABLE } from '../india';

/**
 * The programme (DS-019 sub-task 3): the rooms a brief asks for, with their targets and minimums,
 * taken from v1's `roomsForBrief` and `ROOM_TABLE` (targets are Tatva ASSUMPTIONS; minimums for
 * habitable rooms, kitchens and bathrooms are the verified HBC 2017 values), including v1's
 * priority adjustments. The zone says where a room belongs in the home.
 */

export type Zone = 'public' | 'service' | 'private';

export interface ProgrammeRoom {
  id: string;
  key: PlanRoomKey;
  name: string;
  type: RoomType;
  zone: Zone;
  target_mm2: number;
  min_area_mm2: number;
  min_width_mm: number;
  attachedTo: string | null;
  habitable: boolean;
  wet: boolean;
}

export interface Programme {
  rooms: ProgrammeRoom[];
  /** Sum of the targets of every room. */
  target_mm2: number;
  /** Rooms with an attached bathroom, by bedroom id. */
  bathOf: Map<string, ProgrammeRoom>;
}

const ZONE: Record<PlanRoomKey, Zone> = {
  foyer: 'public',
  living: 'public',
  dining: 'public',
  balcony: 'public',
  kitchen: 'service',
  utility: 'service',
  pooja: 'service',
  store: 'service',
  bath_common: 'service',
  bath_attached: 'private',
  master_bedroom: 'private',
  bedroom: 'private',
  kids_bedroom: 'private',
  study: 'private',
  passage: 'service',
};

export function buildProgramme(brief: PlanBrief): Programme {
  return programmeFromRooms(roomsForBrief(brief), brief);
}

/**
 * A programme from a room list (DS-021: each floor of a multi-floor home gives its own list).
 * `zoneOf`, when given, overrides a room's zone (an upper floor without shared rooms puts one of
 * its rooms at the stair side so the layout has a front band).
 */
export function programmeFromRooms(
  reqs: readonly RoomReq[],
  brief: PlanBrief,
  zoneOf?: (r: RoomReq) => Zone | null,
): Programme {
  const rooms: ProgrammeRoom[] = reqs.map((r) => {
    const spec = ROOM_TABLE[r.key];
    return {
      id: r.id,
      key: r.key,
      name: r.name,
      type: spec.type,
      zone: zoneOf?.(r) ?? ZONE[r.key],
      target_mm2: roomTargetArea(r.key, brief),
      min_area_mm2: spec.min_area_mm2,
      min_width_mm: spec.min_width_mm,
      attachedTo: r.attachedTo ?? null,
      habitable: isHabitable(spec.type),
      wet: isWet(spec.type),
    };
  });
  const bathOf = new Map<string, ProgrammeRoom>();
  for (const r of rooms) if (r.attachedTo) bathOf.set(r.attachedTo, r);
  return { rooms, target_mm2: rooms.reduce((s, r) => s + r.target_mm2, 0), bathOf };
}
