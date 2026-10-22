/**
 * Room type words for card meta lines, the P-14 Select, H-34 and the web project page, shared by
 * the app and the web (moved from apps/mobile lib/portfolio.ts in P8 phase 3.5). The sheets draw
 * only "Kitchen", "Living room", "Bedroom" and "Master bedroom"; the rest follow the same
 * pattern (D-P6-71). Keys match the contracts `RoomType` enum.
 */
export const ROOM_LABEL = {
  living: 'Living room',
  bedroom: 'Bedroom',
  master_bedroom: 'Master bedroom',
  kids_bedroom: "Kids' bedroom",
  kitchen: 'Kitchen',
  dining: 'Dining',
  bathroom: 'Bathroom',
  balcony: 'Balcony',
  study: 'Study',
  pooja: 'Pooja room',
  foyer: 'Foyer',
  utility: 'Utility',
  other: 'Other',
} as const;

export type RoomLabelKey = keyof typeof ROOM_LABEL;
