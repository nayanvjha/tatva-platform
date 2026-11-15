import type { PlanBrief, RoomType } from '@tatva/contracts';
import { type RoomReq, roomsForBrief, roomTargetArea } from '../generate';
import {
  isHabitable,
  isWet,
  PARKING_BAY,
  parkingCarsOf,
  parkingClearWidth,
  type PlanRoomKey,
  ROOM_TABLE,
} from '../india';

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
  /** BF-044: the elders' bedroom (only present, and true, for that room). */
  elders?: true;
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
  // BF-044: public, but laid out as a fixed cell on the road side, never in a band.
  parking: 'public',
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
  const cars = Math.max(1, parkingCarsOf(brief));
  const rooms: ProgrammeRoom[] = reqs.map((r) => {
    const spec = ROOM_TABLE[r.key];
    if (r.key === 'parking') {
      // BF-044: the porch's clear size for its cars (HBC garage minimum, D-BF-0440).
      const area = parkingClearWidth(cars) * PARKING_BAY.depth_mm;
      return {
        id: r.id,
        key: r.key,
        name: r.name,
        type: spec.type,
        zone: ZONE.parking,
        target_mm2: area,
        min_area_mm2: area,
        min_width_mm: parkingClearWidth(cars),
        attachedTo: null,
        habitable: false,
        wet: false,
      };
    }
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
      ...(r.elders ? { elders: true as const } : {}),
    };
  });
  const bathOf = new Map<string, ProgrammeRoom>();
  for (const r of rooms) if (r.attachedTo) bathOf.set(r.attachedTo, r);
  return { rooms, target_mm2: rooms.reduce((s, r) => s + r.target_mm2, 0), bathOf };
}
