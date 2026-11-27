import {
  VASTU_INTERPRETATIONS_NOTE,
  VastuWallFacing,
  WorkspaceBudgetBand,
  toRoomType,
  type RoomType,
  type WorkspaceRoomType,
  type WorkspaceVastuGuidance,
} from '@tatva/contracts';
import {
  VASTU_GUIDANCE_LINE,
  availableVastuRules,
  isVastuAvoidRule,
  type VastuGridZone,
  type VastuRule,
} from '@tatva/design';
import { VASTU_PHOTO_LINE, vastuPanel } from './preferences';

/*
 * RR-8 (Room Redesign v2, India first): the budget band and the wall's direction, kept as two
 * server-owned keys of `design_projects.workspace_settings` (like `reading_run_id`). They are never
 * part of the settings draft the project payload returns (`WorkspaceSettings` is strict and
 * installed phones parse it strictly), so `draft()` strips them and `saveDraft` carries them over.
 */

/** The server-owned keys of `workspace_settings` that are not part of the draft. */
export const ROOM_OPTION_KEYS = ['budget_band', 'wall_facing'] as const;

export interface StoredRoomOptions {
  budget_band: WorkspaceBudgetBand | null;
  wall_facing: VastuWallFacing | null;
}

/** The stored budget band and wall direction; anything unreadable reads as not chosen. */
export function storedRoomOptions(stored: Record<string, unknown> | null): StoredRoomOptions {
  const band = WorkspaceBudgetBand.safeParse(stored?.budget_band);
  const facing = VastuWallFacing.safeParse(stored?.wall_facing);
  return {
    budget_band: band.success ? band.data : null,
    wall_facing: facing.success ? facing.data : null,
  };
}

// ---- budget band --------------------------------------------------------------------------------

/**
 * RR-8: the words a budget band adds to the member's words for the brief and the picture. Plain
 * words about finishes and how much changes; never an amount, a price or a shop.
 */
export const BUDGET_WORDS: Readonly<Record<WorkspaceBudgetBand, string>> = {
  simple:
    'Budget: simple. Keep most existing pieces and use easy, everyday finishes such as paint, fabric and a few new accessories.',
  mid: 'Budget: mid range. Balanced finishes with a few new main pieces and good quality materials.',
  premium:
    'Budget: premium. Rich, high quality finishes and materials, with custom details where they suit the room.',
};

/**
 * The prompt text with the band's words after the member's own words, within `max` characters.
 * The member's words are shortened first when both do not fit, so the band is never cut off.
 */
export function withBudgetWords(
  promptText: string,
  band: WorkspaceBudgetBand | null,
  max: number,
): string {
  if (!band) return promptText;
  const words = BUDGET_WORDS[band];
  const own = promptText.trim();
  if (!own) return words.slice(0, max);
  const room = max - words.length - 1;
  if (room <= 0) return words.slice(0, max);
  return `${own.slice(0, room).trimEnd()} ${words}`;
}

// ---- Vastu guidance for one wall ------------------------------------------------------------------

const ZONE_WORDS: Readonly<Record<VastuGridZone, string>> = {
  n: 'north',
  ne: 'north-east',
  e: 'east',
  se: 'south-east',
  s: 'south',
  sw: 'south-west',
  w: 'west',
  nw: 'north-west',
  centre: 'centre',
};

const BEDROOMS: readonly RoomType[] = ['bedroom', 'master_bedroom', 'kids_bedroom'];

/**
 * Which rooms a Vastu rule's element is about. The rules themselves (their directions and words)
 * come unchanged from `@tatva/design` (`availableVastuRules`, the rules Plan Studio uses); this
 * only says which room a photo of one wall can use them in. Null: every room.
 */
const ELEMENT_ROOMS: Readonly<Record<string, readonly RoomType[] | null>> = {
  window: null,
  heavy_furniture: null,
  bed: BEDROOMS,
  hob: ['kitchen'],
  pooja_unit: ['pooja'],
  basin_shower: ['bathroom'],
  drain: ['bathroom'],
};

/** The rules that can speak about a wall of this room (internal and water rules only). */
function wallRules(room: RoomType | null): VastuRule[] {
  return availableVastuRules().filter((r) => {
    if (r.category !== 'internal' && r.category !== 'water') return false;
    if (!(r.element in ELEMENT_ROOMS)) return false;
    const rooms = ELEMENT_ROOMS[r.element];
    return rooms === null || rooms === undefined ? true : room !== null && rooms.includes(room);
  });
}

const LINE_MAX = 240;
const clip = (s: string) => (s.length <= LINE_MAX ? s : `${s.slice(0, LINE_MAX - 1).trimEnd()}.`);

/** One rule as a line for this wall, or null when it says nothing about it. */
function ruleLine(rule: VastuRule, zone: VastuGridZone | null): string | null {
  const said = `Commonly cited in Vastu: ${rule.recommendation}`;
  if (!rule.direction || rule.direction.length === 0) return clip(said);
  if (zone === null) return clip(said);
  const inside = rule.direction.includes(zone);
  const where = ZONE_WORDS[zone];
  if (isVastuAvoidRule(rule)) {
    // An "avoid" rule only has something to say when this wall is the side it warns about.
    return inside ? null : clip(`${said} This wall faces ${where}, the side it warns about.`);
  }
  return clip(
    inside
      ? `${said} This wall faces ${where}, one of the directions it names.`
      : `${said} This wall faces ${where}, not one of the directions it names.`,
  );
}

/** Asked when the member has not said which way the wall faces. */
export const VASTU_ASK_FACING_LINE =
  'Say which way this wall faces to see how these apply to it. Tatva never guesses it from the photo.';

/**
 * RR-8: the Vastu guidance for this room and the wall in the photo. First the room placement lines
 * the panel has always shown (`vastuPanel`), then the shared rules about walls, windows, heavy
 * furniture, the bed, the hob, the pooja unit and water, each saying whether this wall's direction
 * is one the rule names. Without a direction ("Not sure" or not given) the rules are listed with
 * no verdict. Guidance only: never part of an image instruction, never read from the photo.
 */
export function wallGuidance(
  roomType: WorkspaceRoomType,
  guess: RoomType | null,
  facing: VastuWallFacing | null,
): WorkspaceVastuGuidance {
  const placement = vastuPanel(roomType, guess).lines.filter((l) => l !== VASTU_PHOTO_LINE);
  const room: RoomType | null = roomType === 'auto' ? guess : toRoomType(roomType);
  const zone: VastuGridZone | null = facing && facing !== 'unsure' ? facing : null;
  const lines = [...placement];
  for (const rule of wallRules(room)) {
    const line = ruleLine(rule, zone);
    if (line && !lines.includes(line)) lines.push(line);
  }
  if (zone === null && lines.length > 0) lines.push(VASTU_ASK_FACING_LINE);
  return {
    facing,
    lines: lines.slice(0, 12),
    note: VASTU_INTERPRETATIONS_NOTE,
    footer: VASTU_GUIDANCE_LINE,
  };
}
