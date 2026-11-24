import {
  STYLE_SPECS,
  fromRoomType,
  type RoomType,
  type SpecPreferences,
  type WorkspaceRoomType,
} from '@tatva/contracts';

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
