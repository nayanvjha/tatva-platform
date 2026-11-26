import { createHash } from 'node:crypto';
import {
  STYLE_SPECS,
  fromRoomType,
  type RoomReadingV3,
  type RoomType,
  type SpecPreferences,
  type WorkspaceRoomType,
} from '@tatva/contracts';
import { readingRoomKind } from './room-kind';

/**
 * ARD 07 (task 9): Auto style resolution. Each spec scores +3 when its best room types include the
 * room (Auto room: the reading's guess), +4 when the person kept a design in it on this project
 * (a little more for the most recent), +1 when the room reading's current-style guess
 * (`RoomAnalysis.current_style`) equals the slug; a disliked style is never returned. Ties keep the
 * library order (`sort_order`). The liked weight is +4, not +2, so a kept style ranks first
 * (acceptance 6; register note 24 Nov 2026).
 */
export function resolveAutoStyles(
  reading: { room_type_guess: RoomType | null } | null | undefined,
  preferences: SpecPreferences | null | undefined,
  roomType: WorkspaceRoomType,
  count: number,
  currentStyles: readonly string[] = [],
): string[] {
  const room =
    roomType === 'auto' && reading?.room_type_guess
      ? fromRoomType(reading.room_type_guess)
      : roomType;
  const liked = preferences?.liked_styles ?? [];
  const disliked = new Set(preferences?.disliked_styles ?? []);
  return STYLE_SPECS.map((s, order) => {
    let score = 0;
    if (room !== 'auto' && (s.best_room_types as string[]).includes(room)) score += 3;
    const li = liked.indexOf(s.slug);
    if (li >= 0) score += 4 + (liked.length - li) * 0.1;
    if (currentStyles.includes(s.slug)) score += 1;
    return { slug: s.slug, score, order };
  })
    .filter((x) => !disliked.has(x.slug))
    .sort((a, b) => b.score - a.score || a.order - b.order)
    .slice(0, Math.max(0, count))
    .map((x) => x.slug);
}

/**
 * AIA-3 (W6): the library styles each room type starts from under Auto, in order. Every room type
 * has its own first picks, so a bedroom, a study and a seminar room no longer all get Contemporary
 * Indian. `auto` (no room type set and none read) is a broad neutral set. Code-owned; every slug is a
 * library style (a test keeps them so).
 */
export const AUTO_ROOM_STYLES: Readonly<Record<WorkspaceRoomType, readonly string[]>> = {
  auto: [
    'japandi',
    'transitional',
    'scandinavian',
    'modern-indian',
    'mid-century-modern',
    'minimal',
  ],
  living: [
    'modern-indian',
    'mid-century-modern',
    'transitional',
    'japandi',
    'contemporary-indian',
    'art-deco',
  ],
  bedroom_master: ['japandi', 'transitional', 'contemporary-luxury', 'scandinavian'],
  bedroom_guest: ['minimal', 'scandinavian', 'japandi', 'transitional'],
  bedroom_kids: ['scandinavian', 'biophilic', 'minimal'],
  kitchen_modular: ['minimal', 'scandinavian', 'rustic'],
  dining: ['art-deco', 'mediterranean', 'contemporary-classic', 'rustic'],
  pooja: ['traditional-indian', 'modern-indian'],
  study_home_office: [
    'japandi',
    'mid-century-modern',
    'industrial',
    'scandinavian',
    'minimal',
    'biophilic',
  ],
  balcony: ['biophilic', 'mediterranean', 'rustic'],
  utility: ['minimal', 'biophilic'],
  bathroom: ['minimal', 'mediterranean'],
  foyer: ['art-deco', 'modern-indian', 'contemporary-classic'],
  multi_purpose: ['scandinavian', 'industrial', 'biophilic'],
};

/**
 * AIA-6: the room-type first picks for compiler 9. After c8 on staging, Auto with no words gave the
 * founder's bedrooms Minimalist (a reading of "bedroom" is a guest bedroom here, whose AIA-3 list led
 * with Minimalist), and they looked bare and grey. A bedroom now leads with warm, layered styles
 * (Contemporary Indian, Japandi, Transitional, Mid-century Modern) and Minimalist is never among a
 * bedroom's first picks. A study leads with Mid-century Modern and Transitional. Auto with nothing
 * known also starts warm. Other rooms keep their AIA-3 picks. Every slug is a library style.
 */
export const AUTO_ROOM_STYLES_V3: Readonly<Record<WorkspaceRoomType, readonly string[]>> = {
  ...AUTO_ROOM_STYLES,
  auto: [
    'transitional',
    'contemporary-indian',
    'mid-century-modern',
    'japandi',
    'modern-indian',
    'scandinavian',
  ],
  bedroom_master: [
    'contemporary-indian',
    'japandi',
    'transitional',
    'mid-century-modern',
    'contemporary-luxury',
  ],
  bedroom_guest: [
    'transitional',
    'contemporary-indian',
    'japandi',
    'mid-century-modern',
    'scandinavian',
  ],
  bedroom_kids: ['scandinavian', 'mid-century-modern', 'biophilic', 'transitional'],
  study_home_office: [
    'mid-century-modern',
    'transitional',
    'japandi',
    'industrial',
    'scandinavian',
    'biophilic',
  ],
  multi_purpose: ['transitional', 'scandinavian', 'mid-century-modern', 'industrial'],
};

/**
 * AIA-6: the first picks for an office, seminar room or classroom (the reading's room kind
 * `office`, which the room types do not have): professional, durable styles.
 */
export const AUTO_OFFICE_STYLES: readonly string[] = [
  'transitional',
  'contemporary-classic',
  'mid-century-modern',
  'industrial',
];

const BEDROOM_TYPES: readonly WorkspaceRoomType[] = [
  'bedroom_master',
  'bedroom_guest',
  'bedroom_kids',
];

/** How many of a room's first picks the project key rotates among (so two bedrooms can differ). */
const ROTATE_AMONG = 3;

export interface AutoStylesV2Options {
  /** The reading's current-style guess (`RoomAnalysis.current_style`). */
  currentStyles?: readonly string[];
  /**
   * Styles already shown on this project ("More like this" asks for a different look): they go
   * last, used only when nothing else is left.
   */
  avoid?: readonly string[];
  /** A stable key (the project id): rotates the room's first picks, so projects differ. */
  key?: string | null;
  /**
   * AIA-6 (compiler 9): `v3` uses `AUTO_ROOM_STYLES_V3`, and with room type Auto the reading's room
   * kind (`readingRoomKind`: a bed makes a bedroom, a projector screen an office); Minimalist is
   * never a bedroom's first pick unless the member kept it. Absent: the AIA-3 table, unchanged.
   */
  table?: 'v2' | 'v3';
}

/** A stable small number from a key (0 when there is none). */
function keyNumber(key: string | null | undefined): number {
  if (!key) return 0;
  return createHash('sha256').update(key).digest().readUInt32BE(0);
}

/**
 * RR-9 (compiler 9 and later): the room's picks in this project's own order. The first pick is one
 * of the room's first three (rotated by the project key, as before, so a bedroom still leads warm and
 * an office professional); the room's other picks follow in an order shuffled by the same key, so the
 * second and third concepts also differ between projects. AIA-0 section 10 found every bedroom with
 * 3 concepts got the same three styles: rotating only the first three of a list and taking three
 * always gave the same set, in one of three orders. Deterministic: the same key gives the same order.
 */
function projectOrder(picks: readonly string[], key: string | null | undefined): string[] {
  const head = picks.slice(0, ROTATE_AMONG);
  if (!head.length) return [];
  const first = head[keyNumber(key) % head.length]!;
  const rest = picks
    .filter((x) => x !== first)
    .map((x, i) => ({ x, i, n: key ? keyNumber(`${key}:${x}`) : i }))
    .sort((a, b) => a.n - b.n || a.i - b.i)
    .map((r) => r.x);
  return [first, ...rest];
}

/**
 * AIA-3 (W6): Auto style resolution for compiler 7. Deterministic: the same inputs give the same
 * styles. Order: styles the person kept on this project (most recent first), then the room type's
 * own picks (the setting, else the reading's guess; `AUTO_ROOM_STYLES`, the first three rotated by
 * the project key), then the reading's current-style guess, then the rest of the library by the ARD
 * 07 score. Disliked styles are never returned; styles in `avoid` go last. Every returned slug is
 * different, so each concept gets its own library style.
 */
export function resolveAutoStylesV2(
  reading: { room_type_guess: RoomType | null } | RoomReadingV3 | null | undefined,
  preferences: SpecPreferences | null | undefined,
  roomType: WorkspaceRoomType,
  count: number,
  o: AutoStylesV2Options = {},
): string[] {
  const v3 = o.table === 'v3';
  const kind =
    v3 && roomType === 'auto' && reading && 'furniture' in reading
      ? readingRoomKind(reading)
      : null;
  const room: WorkspaceRoomType =
    kind && kind.kind !== 'office'
      ? fromRoomType(kind.kind)
      : roomType === 'auto' && reading?.room_type_guess
        ? fromRoomType(reading.room_type_guess)
        : roomType;
  const library = new Set(STYLE_SPECS.map((s) => s.slug as string));
  const disliked = new Set(preferences?.disliked_styles ?? []);
  const avoid = new Set(o.avoid ?? []);
  const table = v3 ? AUTO_ROOM_STYLES_V3[room] : AUTO_ROOM_STYLES[room];
  const picks = (kind?.kind === 'office' ? AUTO_OFFICE_STYLES : table).filter((x) =>
    library.has(x),
  );
  const head = picks.slice(0, ROTATE_AMONG);
  const shift = head.length ? keyNumber(o.key) % head.length : 0;
  const roomOrder = v3
    ? projectOrder(picks, o.key)
    : [...head.slice(shift), ...head.slice(0, shift), ...picks.slice(ROTATE_AMONG)];
  const ordered = [
    ...(preferences?.liked_styles ?? []),
    ...roomOrder,
    ...(o.currentStyles ?? []),
    ...resolveAutoStyles(reading, preferences, roomType, STYLE_SPECS.length, o.currentStyles),
  ].filter((x) => library.has(x) && !disliked.has(x));
  const unique = [...new Set(ordered)];
  const fresh = unique.filter((x) => !avoid.has(x));
  const seen = unique.filter((x) => avoid.has(x));
  const out = [...fresh, ...seen];
  // AIA-6: a bedroom never leads with Minimalist unless the member kept it on this project.
  if (
    v3 &&
    kind?.kind !== 'office' &&
    BEDROOM_TYPES.includes(room) &&
    out[0] === 'minimal' &&
    !(preferences?.liked_styles ?? []).includes('minimal') &&
    out.length > 1
  )
    out.push(out.shift()!);
  return out.slice(0, Math.max(0, count));
}
