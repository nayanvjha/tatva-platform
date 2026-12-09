/**
 * C-02 Idea detail copy added in the canvas polish (tatva-canvas C-02 frames, `makerCard()`,
 * `strips()`, `related()`, `relSheet`, `actbar()`). Kept apart from `copy.ts`, which C-01 and C-03
 * share. Strings the sheet marks PROPOSED are marked here too.
 */
export const DETAIL = {
  back: 'Back',
  more: 'More options',
  /** The on-photo counter; the accessible name says "Photo 3 of 9". */
  counter: (index: number, count: number) => `${index} of ${count}`,
  counterLabel: (index: number, count: number) => `Photo ${index} of ${count}`,
  openPhoto: 'Opens the photo full screen',
  readMore: 'Read more',
  aboutProject: 'About this project',
  aiDeclared: 'Edited or created with AI, as declared by the professional',
  // Maker card
  makerLine: (business: string | null, trade: string) =>
    business ? `${business}, ${trade}` : trade,
  makerLabel: (name: string, business: string | null, trade: string, verified = true) =>
    [name, business, trade, verified ? 'verified' : null].filter(Boolean).join(', '),
  verified: 'Verified by Tatva',
  verifiedLabel: 'Verified by Tatva. See what was checked',
  // Find link: "in Gurugram" when the project names no area (C-02 Minimal project).
  find: (trade: string, area: string | null) =>
    `Find ${trade} professionals in ${area ?? 'Gurugram'}`,
  // Strips
  fromProject: 'More from this project',
  projectMore: (n: number) => `${n} more`,
  seeProject: 'See the whole project',
  fromMaker: (first: string) => `More from ${first}`,
  photoOf: (n: number, count: number, title: string) => `Photo ${n} of ${count}, ${title}`,
  // Related ideas
  relatedHow: 'How related ideas are chosen',
  relatedSheetBody:
    'Related ideas are the same room first, then the same style, the same trade and the same area.',
  relatedSheetNote:
    'At most one photo from each project and two from each professional in the first rows. Saves and views never change the order.', // PROPOSED
  done: 'Done',
  // Action bar
  saved: 'Saved',
  /** At 360 a long first name drops to "Message" only, never shorter (C-02 Narrow). */
  messageShort: 'Message',
  offlineNote: 'Connect to save or message.', // PROPOSED
  // States (C-02 Not available, Load failed): the reason an idea went is never shown.
  unavailableTitle: 'This idea is no longer available on Tatva.', // PROPOSED
  backToCanvas: 'Back to Canvas',
  loadFailedTitle: "We couldn't load this idea.",
  loadFailedLine: 'Try again.',
  /** After three nested ideas the AppBar offers a way back to C-01 (C-02 Long title). */
  canvas: 'Canvas', // PROPOSED
  /** A before and after pair is spoken with its side first (C-02 Pair, After and Before). */
  pairAlt: (side: 'before' | 'after', text: string) =>
    `${side === 'before' ? 'Before' : 'After'}: ${text}`,
} as const;
