import { z } from './zod';
import type { RoomType } from './portfolio';

/**
 * ARD 03C (canonical amendment 4, review decision R-04, D-ARD-19): the room types the AI Redesign
 * workspace offers, Indian rooms first. The values are fixed here so a settings draft saved before
 * P07 stays valid; P07 adds room logic, never new values. `design_projects.room_type` keeps the
 * nearest existing `RoomType` (`toRoomType()`); the finer value lives in
 * `design_projects.workspace_settings.room_type` (canonical amendment 11).
 */
export const WorkspaceRoomType = z.enum([
  'auto',
  'living',
  'bedroom_master',
  'bedroom_kids',
  'bedroom_guest',
  'kitchen_modular',
  'dining',
  'pooja',
  'study_home_office',
  'balcony',
  'utility',
  'bathroom',
  'foyer',
  'multi_purpose',
]);
export type WorkspaceRoomType = z.infer<typeof WorkspaceRoomType>;

/** Labels from `04-PRODUCT-SPEC/04-COPY.md` section 3.3 (`ws.room.*`; Auto is `ws.settings.auto`). */
export const WORKSPACE_ROOM_TYPE_LABELS: Readonly<Record<WorkspaceRoomType, string>> = {
  auto: 'Auto',
  living: 'Living room',
  bedroom_master: 'Master bedroom',
  bedroom_kids: 'Kids bedroom',
  bedroom_guest: 'Guest bedroom',
  kitchen_modular: 'Modular kitchen',
  dining: 'Dining',
  pooja: 'Pooja room or corner',
  study_home_office: 'Study or home office',
  balcony: 'Balcony',
  utility: 'Utility',
  bathroom: 'Bathroom',
  foyer: 'Foyer',
  multi_purpose: 'Multi-purpose room',
};

const TO_ROOM_TYPE: Readonly<Record<WorkspaceRoomType, RoomType>> = {
  auto: 'other',
  living: 'living',
  bedroom_master: 'master_bedroom',
  bedroom_kids: 'kids_bedroom',
  bedroom_guest: 'bedroom',
  kitchen_modular: 'kitchen',
  dining: 'dining',
  pooja: 'pooja',
  study_home_office: 'study',
  balcony: 'balcony',
  utility: 'utility',
  bathroom: 'bathroom',
  foyer: 'foyer',
  multi_purpose: 'other',
};

/** The nearest existing `RoomType` (the `room_type` enum a design project must hold). */
export function toRoomType(value: WorkspaceRoomType): RoomType {
  return TO_ROOM_TYPE[value];
}

const FROM_ROOM_TYPE: Readonly<Record<RoomType, WorkspaceRoomType>> = {
  living: 'living',
  bedroom: 'bedroom_guest',
  master_bedroom: 'bedroom_master',
  kids_bedroom: 'bedroom_kids',
  kitchen: 'kitchen_modular',
  dining: 'dining',
  bathroom: 'bathroom',
  balcony: 'balcony',
  study: 'study_home_office',
  pooja: 'pooja',
  foyer: 'foyer',
  utility: 'utility',
  other: 'auto',
};

/** The workspace value for a stored `RoomType` (a room reading or an older project): `other` is Auto. */
export function fromRoomType(value: RoomType): WorkspaceRoomType {
  return FROM_ROOM_TYPE[value];
}

/** `GET /workspace/room-types` (public): the fixed list with labels, in order. */
export const WorkspaceRoomTypeItem = z
  .object({
    value: WorkspaceRoomType,
    label: z.string().max(60),
    order: z.number().int().min(0),
  })
  .strict();
export type WorkspaceRoomTypeItem = z.infer<typeof WorkspaceRoomTypeItem>;

export const WorkspaceRoomTypeList = z.object({ items: z.array(WorkspaceRoomTypeItem) }).strict();
export type WorkspaceRoomTypeList = z.infer<typeof WorkspaceRoomTypeList>;

export function workspaceRoomTypeList(): WorkspaceRoomTypeList {
  return {
    items: WorkspaceRoomType.options.map((value, order) => ({
      value,
      label: WORKSPACE_ROOM_TYPE_LABELS[value],
      order,
    })),
  };
}

// ---- ARD 07: room logic -------------------------------------------------------------------------

/** The room logic fragment keys compiler v3 can use (`ai_prompts ('room_redesign','c3')`). */
export const ROOM_LOGIC_FRAGMENTS = [
  'logic.circulation',
  'logic.storage',
  'logic.ventilation',
  'logic.compact',
] as const;
export const ROOM_FRAGMENTS = WorkspaceRoomType.options
  .filter((v) => v !== 'auto')
  .map((v) => `room.${v}` as const);
export type RoomLogicKey =
  (typeof ROOM_LOGIC_FRAGMENTS)[number] | `room.${Exclude<WorkspaceRoomType, 'auto'>}`;

/**
 * ARD 07 (prompt 07 section G): the room logic each room type uses, in order. `room.<type>` is the
 * room's own line. `logic.compact` is also added when the room reading says the space is compact.
 * Auto uses the list of the room type the reading guessed.
 */
export const ROOM_LOGIC_KEYS: Readonly<Record<WorkspaceRoomType, readonly RoomLogicKey[]>> = {
  auto: [],
  living: ['room.living', 'logic.circulation', 'logic.storage'],
  bedroom_master: ['room.bedroom_master', 'logic.storage', 'logic.circulation'],
  bedroom_kids: ['room.bedroom_kids', 'logic.compact', 'logic.storage'],
  bedroom_guest: ['room.bedroom_guest', 'logic.compact'],
  kitchen_modular: ['room.kitchen_modular', 'logic.ventilation', 'logic.storage'],
  dining: ['room.dining', 'logic.circulation'],
  pooja: ['room.pooja'],
  study_home_office: ['room.study_home_office', 'logic.storage'],
  balcony: ['logic.ventilation', 'room.balcony'],
  utility: ['logic.ventilation', 'room.utility'],
  bathroom: ['room.bathroom', 'logic.ventilation'],
  foyer: ['room.foyer', 'logic.circulation', 'logic.storage'],
  multi_purpose: ['logic.compact', 'room.multi_purpose'],
};

/**
 * The room logic keys for a room: the chosen type's list (Auto: the reading's guess), plus
 * `logic.compact` when the reading says the space is compact.
 */
export function roomLogicKeys(
  roomType: WorkspaceRoomType,
  reading: { room_type_guess: RoomType | null; space_impression: string } | null | undefined,
): RoomLogicKey[] {
  const effective =
    roomType === 'auto' && reading?.room_type_guess
      ? fromRoomType(reading.room_type_guess)
      : roomType;
  const keys = [...ROOM_LOGIC_KEYS[effective]];
  if (reading?.space_impression === 'compact' && !keys.includes('logic.compact'))
    keys.push('logic.compact');
  return keys;
}
