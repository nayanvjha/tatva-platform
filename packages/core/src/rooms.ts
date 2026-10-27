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

/**
 * Words people type for each room (MB-5 search chips, prompt 06 section 5 item 5). Lower case,
 * single spaces; the search tokeniser compares phrases in the same form. Hindi-influenced words
 * ("mandir", "puja") map to the pooja room; "hall" and "drawing room" to the living room, as people
 * in Gurugram say them. A term listed here wins over the same term in `tag_synonyms` (D-MB5-03).
 */
export const ROOM_SYNONYMS: Readonly<Record<RoomLabelKey, readonly string[]>> = {
  living: ['living room', 'living', 'hall', 'drawing room', 'lounge', 'family room'],
  bedroom: ['bedroom', 'bed room', 'guest bedroom', 'guest room'],
  master_bedroom: ['master bedroom', 'master bed room', 'primary bedroom'],
  kids_bedroom: ["kids' bedroom", 'kids bedroom', 'kids room', 'children room', 'nursery'],
  kitchen: ['kitchen', 'modular kitchen'],
  dining: ['dining', 'dining room', 'dining area'],
  bathroom: ['bathroom', 'washroom', 'toilet', 'bath'],
  balcony: ['balcony', 'terrace', 'sit out'],
  study: ['study', 'study room', 'home office', 'work from home'],
  pooja: ['pooja room', 'pooja', 'puja room', 'puja', 'mandir', 'temple', 'prayer room'],
  foyer: ['foyer', 'entrance', 'entryway', 'entry'],
  utility: ['utility', 'utility room', 'laundry', 'store room'],
  other: [],
};
