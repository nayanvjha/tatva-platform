/**
 * Every visible string of the Canvas and Boards kit, taken from the design prompts and keyed by
 * screen id: C01 and C04 (`DESIGN/01-DESIGN-PROMPTS/18-CANVAS/60`), B01, B02, B05, B06
 * (`19-MOODBOARDS/61`) and the AITag (`05-COMPONENTS/69`). No string lives in JSX. Strings the
 * prompts mark [PROPOSED] stay proposed until the design owner signs the resolutions page
 * (`DESIGN/01-DESIGN-PROMPTS/71`). Numbers that are `{n}` in settings are never written here.
 */
export const COPY = {
  // C-01 Canvas home and Ideas feed (prompt 60.1) and the masonry patterns (60.5, 60.8)
  // The prompt's one sentence is split into a title and a body; the words are unchanged.
  'C01.error.title': "We couldn't load ideas.",
  'C01.error.body': 'Check your connection and try again.',
  'C01.error.more': "Couldn't load more ideas.",
  'C01.retry': 'Try again',
  'C01.loadingMore': 'Loading more ideas',
  'C01.imageFailed': 'Tap to try again',
  'C01.offline.banner': "You're offline. Showing ideas you've already seen.",
  'C01.offline.title': "You're offline.",
  'C01.offline.body': 'Connect to see more.',
  'C01.saveOffline': 'Connect to save this idea.',
  'C01.empty.title': 'No ideas match these filters yet.',
  'C01.empty.body': 'New work appears as professionals publish.',
  'C01.empty.clear': 'Clear filters',
  'C01.browseProfessionals': 'Browse professionals',
  'C01.thin.eyebrow': 'Canvas is new',
  'C01.thin.title': 'The first finished rooms are on their way.',
  'C01.thin.body':
    'Canvas shows only real work by professionals Tatva has verified. As they publish their projects, the rooms appear here.',
  'C01.end.eyebrow': "That's everything for now",
  'C01.end.titleAll': "You've seen every idea so far.",
  'C01.end.body': 'New work appears as professionals publish.',
  'C01.skeleton': 'Loading ideas',

  // Names of the chip rows for screen readers (proposed; the prompts name no group labels)
  'C01.chips.room': 'Rooms',
  'C01.chips.style': 'Styles',
  'C01.chips.search': 'Search filters',
  'B02.chips.boardType': 'Item types',

  // C-04 Save sheet (prompt 60.4, component 69.19)
  'C04.title': 'Save to a board',
  'C04.create': 'Create a board',
  'C04.boardName': 'Board name',
  'C04.room': 'Room',
  'C04.roomPlaceholder': 'Choose a room',
  'C04.createAndSave': 'Create and save',
  'C04.creating': 'Creating',
  'C04.noBoards.title': 'Save to a new board',
  'C04.noBoards.body':
    "Boards keep ideas, products and designs together. Start one for a room you're working on.",
  'C04.notNow': 'Not now',
  'C04.saving': 'Saving',
  'C04.change': 'Change',
  'C04.undo': 'Undo',
  'C04.done': 'Done',
  'C04.notSaved': 'Not saved',
  'C04.alreadyOnBoard': 'Already on this board',
  'C04.saveFailed': "Couldn't save. Check your connection and try again.",
  'C04.tryAgain': 'Try again',
  'C04.nameEmpty': 'Give the board a name. A room or a home works well.',
  'C04.itemGone': "This idea is no longer available on Tatva, so it can't be saved.",
  'C04.guest': 'Sign in to make boards and save ideas.',
  'C04.signIn': 'Sign in',
  'C04.offline.banner': "You're offline. Changes will need a connection.",
  'C04.offline.row': 'Saving needs a connection.',
  'C04.openBoards': 'Open my boards',
  'C04.firstBoardHint': 'Create your first board to start saving.',
  // C-04 checklist sheet (tatva-canvas C-04 frames, 4-5 Oct 2026); all PROPOSED on the sheet.
  'C04.saved': 'Saved to',
  'C04.suggested': 'Suggested', // PROPOSED
  'C04.recent': 'Recent boards', // PROPOSED
  'C04.newBoard': 'New board', // PROPOSED
  'C04.reason.sameRoom': 'Same room as this idea', // PROPOSED
  'C04.reason.lastUsed': 'The board you saved to last', // PROPOSED
  'C04.suggestionInfo': 'How the suggestion is chosen', // PROPOSED
  'C04.suggestionRule':
    'Tatva suggests your board for the same room as this idea, else the board you saved to last.', // PROPOSED
  'C04.onlyYou': 'Only you can see this board.', // PROPOSED
  'C04.findBoard': 'Find a board', // PROPOSED
  'C04.backToSuggestions': 'Back to suggestions', // PROPOSED
  'C04.noMatch': 'No boards match that name.', // PROPOSED
  'C04.connectToSave': 'Connect to save this idea.',
  'C04.seeBoard': 'See board', // PROPOSED
  // C-04 project scope and likes (design parity P1.3, screens 036-037)
  'C04.project': 'Project', // PROPOSED
  'C04.noProject': 'No project', // PROPOSED
  'C04.changeProject': 'Change', // PROPOSED
  'C04.pickProject': 'Which project is this for?', // PROPOSED
  'C04.keepLoose': 'Keep it loose (no project)', // PROPOSED
  'C04.boardsInProject': 'Board in this project', // PROPOSED
  'C04.noBoardsInProject': 'No boards in this project yet.', // PROPOSED
  'C04.projectsFailed': "Couldn't load your projects.", // PROPOSED
  'C04.likeTitle': 'What do you like about it?', // PROPOSED
  'C04.like.colour': 'Colour', // PROPOSED
  'C04.like.layout': 'Layout', // PROPOSED
  'C04.like.material': 'Material', // PROPOSED
  'C04.like.furniture': 'Furniture', // PROPOSED
  'C04.like.mood': 'Mood', // PROPOSED
  'C04.addNote': 'Add a note', // PROPOSED
  'C04.note': 'Note', // PROPOSED
  'C04.notePlaceholder': 'A short note', // PROPOSED
  'C04.likesFailed': "Couldn't save what you like about it. Try again.", // PROPOSED
  'C04.attachFailed': "Saved, but couldn't add the new board to the project.", // PROPOSED
  'C04.noteBlocked': 'Notes cannot hold phone numbers or links.', // PROPOSED

  // B-01 My boards (prompt 61.1, component 69.14)
  'B01.empty.eyebrow': 'Boards',
  'B01.empty.title': 'Gather a room before you build it.',
  'B01.empty.body':
    'Save ideas, products and your own photos into a board. Arrange them, then share the board with a professional.',
  'B01.empty.create': 'Create a board',
  'B01.empty.browse': 'Browse ideas',
  'B01.guest.body': 'Sign in to make boards and keep them on any phone.',
  'B01.guest.signIn': 'Sign in',
  'B01.card.empty': 'No items yet',
  'B01.card.offline': 'Not available offline',
  'B01.tag.shared': 'Shared',
  'B01.tag.ai': 'Made with Tatva AI',
  'B01.privacy.private': 'Private',
  'B01.privacy.shared': 'Shared',

  // B-02 Board detail (prompt 61.2, components 69.17, 69.18)
  'B02.empty.title': 'This board is empty.',
  'B02.empty.body': 'Save ideas, products or Tatva AI designs to it, or add a note or a photo.',
  'B02.empty.browse': 'Browse ideas',
  'B02.empty.note': 'Add a note',
  'B02.palette.eyebrow': 'Colours on this board',
  'B02.palette.info': 'About these colours',
  'B02.palette.infoBody':
    'These colours are taken from the photos and swatches on this board. They are approximate and change as you add items.',
  'B02.filter.all': 'All',
  'B02.filter.ideas': 'Ideas',
  'B02.filter.products': 'Products',
  'B02.filter.ai': 'Tatva AI designs',
  'B02.filter.photos': 'Your photos',
  'B02.filter.notes': 'Notes',
  'B02.filter.swatches': 'Swatches',
  'B02.note.label': 'Note',
  'B02.note.placeholder': 'Write a note',
  'B02.note.edit': 'Edit note',
  'B02.note.remove': 'Remove note',
  'B02.note.more': 'More',
  'B02.note.less': 'Less',
  'B02.note.done': 'Done',
  'B02.swatch.remove': 'Remove colour',
  'B02.item.noLongerAvailable': 'No longer available on Tatva',

  // B-05 and B-06 shared board, BoardMessageCard (prompt 61.4, 61.5, component 69.29, 69.0B)
  'B05.card.type': 'Board',
  'B05.card.viewOnly': 'View only',
  'B05.card.open': 'Open board', // PROPOSED (tatva-boards B-05 recipient side)
  'B05.card.sending': 'Sending',
  'B05.card.sent': 'Sent',
  'B05.card.noLongerShared': 'No longer shared',

  // AITag (component 69.20, resolutions R6 and R7)
  'AI.tag': 'Made with Tatva AI',
} as const;

export type CopyKey = keyof typeof COPY;

const plural = (n: number, one: string, many: string) => (n === 1 ? `1 ${one}` : `${n} ${many}`);

/** Strings with a name or a number in them. */
export const fmt = {
  /** "You've seen every Bedroom idea so far." (prompt 60.5) */
  endTitleRoom: (room: string) => `You've seen every ${room} idea so far.`,
  /** "Saved to Our bedroom" (prompt 60.4) */
  savedTo: (board: string) => `Saved to ${board}`,
  /** "Removed from Our bedroom" (prompt 60.4) */
  removedFrom: (board: string) => `Removed from ${board}`,
  /** "You already have a board called Bedroom." (prompt 60.4) */
  duplicateName: (name: string) => `You already have a board called ${name}.`,
  /** "You have {n} boards, the most you can keep. Remove one to make a new board." */
  boardLimit: (n: number) =>
    `You have ${n} boards, the most you can keep. Remove one to make a new board.`,
  /** "Full ({n} items)" on a board row at its item limit. */
  boardFull: (n: number) => `Full (${n} items)`,
  /** "Living room · 9 items" (prompt 61 B-01; the screen owner's order, resolution R3) */
  boardMeta: (room: string | null | undefined, items: number) =>
    [room, plural(items, 'item', 'items')].filter(Boolean).join(' · '),
  /** The count under a filter chip: "Ideas 2". */
  chipLabel: (label: string, count?: number) => (count === undefined ? label : `${label} ${count}`),
  /** "{room}, by {professional short name}, saved" (prompt 02 §5.3, IdeaTile). */
  ideaLabel: (room: string, professional: string, saved: boolean) =>
    `${room}, by ${professional}, ${saved ? 'saved' : 'not saved'}`,
  /** A tile with its own spoken name (a Studio design, TC2.5). */
  namedLabel: (name: string, saved: boolean) => `${name}, ${saved ? 'saved' : 'not saved'}`,
  /** The save control on a tile. */
  saveLabel: (room: string, saved: boolean) =>
    saved ? `${room} is saved. Change board` : `Save ${room} to a board`,
  /** "{name}, {n} items, {privacy}" (component 69.14). */
  boardLabel: (name: string, items: number, privacy: string) =>
    `${name}, ${plural(items, 'item', 'items')}, ${privacy}`,
  /** "Save to {board}, {n} items" (component 69.19). */
  boardRowLabel: (name: string, items: number) =>
    `Save to ${name}, ${plural(items, 'item', 'items')}`,
  /** A row that opens the board (H-11 "Pick up where you left off", A1). */
  boardOpenRowLabel: (name: string, items: number) =>
    `${name}, board, ${plural(items, 'item', 'items')}`,
  /** "Note: Keep the window seat" (component 69.18). */
  noteLabel: (text: string) => `Note: ${text}`,
  /** Swatch: a text name and value, never colour alone (component 69.17). */
  swatchLabel: (name: string, hex: string) => `${name}, ${hex.toUpperCase()}`,
  colourLabel: (hex: string) => `Colour ${hex.toUpperCase()}`,
  /** "Board: Living room, 14 items, view only, from Ananya Mehra, 5:00 pm. Opens board." */
  cardLabel: (name: string, items: number, from?: string, time?: string) =>
    `Board: ${name}, ${plural(items, 'item', 'items')}, view only` +
    `${from ? `, from ${from}` : ''}${time ? `, ${time}` : ''}. Opens board.`,
  /** "No more than {n} characters" counter: "{used} / {limit}" (component 69.18). */
  noteCounter: (used: number, limit: number) => `${used} / ${limit}`,
  itemCount: (n: number) => plural(n, 'item', 'items'),
  /** C-04 checklist row, "Our bedroom, Bedroom, 12 items, saved here". PROPOSED */
  boardCheckLabel: (name: string, meta: string, on: boolean) =>
    `${name}, ${meta}, ${on ? 'saved here' : 'not saved here'}`,
  /** C-04 row meta, "Bedroom, 12 items" or "No room, 3 items". PROPOSED */
  boardRowMeta: (room: string | null | undefined, items: number) =>
    `${room ?? 'No room'}, ${plural(items, 'item', 'items')}`,
  /** C-04 status: "Our bedroom", "Our bedroom and Lighting", "Our bedroom, Lighting and 1 more". */
  boardNames: (names: readonly string[]) =>
    names.length <= 1
      ? (names[0] ?? '')
      : names.length === 2
        ? `${names[0]} and ${names[1]}`
        : `${names[0]}, ${names[1]} and ${names.length - 2} more`,
  /** "All boards (7)" (C-04). PROPOSED */
  allBoards: (n: number) => `All boards (${n})`,
  /** "New board in Rao residence" (C-04 with a project chosen). PROPOSED */
  newBoardIn: (project: string) => `New board in ${project}`,
  /** Toast after an inline create, "Board created and saved: Bedroom" (C-04). PROPOSED */
  createdAndSaved: (board: string) => `Board created and saved: ${board}`,
};
