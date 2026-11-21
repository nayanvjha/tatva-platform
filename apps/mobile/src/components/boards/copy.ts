/**
 * The board screens' strings that the MB-1 kit copy (`../canvas/copy.ts`) does not hold, taken from
 * `DESIGN/01-DESIGN-PROMPTS/19-MOODBOARDS/61` (B-01 61.1, B-02 61.2, B-03 61.3, B-05 61.4, B-06
 * 61.5). All are [PROPOSED] there. MB-3 leaves out what is not built: products, AI designs, own
 * photos, the canvas editor, links (OD-12) and Report board (no P10 target yet).
 */
export const BOARDS = {
  // Canvas tab (prompt 61.1 header and segment)
  /** EC-019 (D-EC-11): the tab is called Ideas now; the feed's hero keeps its own display word. */
  canvas: 'Ideas',
  segIdeas: 'Ideas',
  segProducts: 'Products',
  segBoards: 'Boards',
  /** EC-019 (D-EC-1902): the products saved to a board (B-02). */
  products: (n: number) => (n === 1 ? '1 product' : `${n} products`),
  removeProduct: 'Remove',

  // B-01
  yourBoards: 'Your boards',
  create: 'Create a board',
  loadFailedTitle: "We couldn't load your boards.",
  loadFailedBody: 'Check your connection and try again.',
  refreshFailed: "We couldn't refresh your boards. Showing what we last loaded.",
  createOffline: "You're offline. You can create boards when you're back online.",
  suspended: 'Your account is suspended, so your boards are read-only.',
  seeWhy: 'See why',
  // A3 (tatva-boards "B-01 / Guest signed in, returns")
  guestSignIn: 'Sign in to make boards. You will come back to Boards.',
  // A3 T-G01 (matrix "Unauthorized: standard return")
  signedOutBoard: (name: string) => `You were signed out. Sign in again to go back to ${name}.`,
  signedOutForm: 'You were signed out. Sign in again and your board name will still be there.',
  signedOutShare: (name: string) => `You were signed out. Sign in again to finish sharing ${name}.`,
  boardCreated: 'Board created',
  boardDeleted: 'Board deleted',
  renameEdit: 'Rename and edit',
  share: 'Share',
  deleteBoard: 'Delete board',
  moreActions: 'More actions',
  loading: 'Loading boards',
  // First-time example tiles (tatva-boards B-01 / First time); PROPOSED on the sheet.
  exampleWork: 'Real work', // PROPOSED
  exampleColours: 'Colours and materials', // PROPOSED
  exampleNotes: 'Your notes', // PROPOSED
  exampleNote: 'Keep the teak swing', // PROPOSED

  // B-02
  openFailedTitle: "We couldn't open this board",
  openFailedBody: 'Check your connection and try again.',
  deletedTitle: 'This board was deleted',
  deletedBody: 'It was deleted on another device.',
  suspendedBoard: 'Your account is suspended, so this board is read-only.',
  backToBoards: 'Back to boards',
  private: 'Private',
  shared: 'Shared',
  shareBoard: 'Share board',
  editBoard: 'Edit board',
  addNote: 'Add note',
  addColour: 'Add a colour',
  noteAdded: 'Note added',
  colourAdded: 'Colour added',
  coverUpdated: 'Cover updated',
  openSource: 'Open source',
  setCover: 'Set as cover',
  moveTo: 'Move to another board',
  moveUp: 'Move up',
  moveDown: 'Move down',
  remove: 'Remove from board',
  moved: (board: string) => `Moved to ${board}`,
  undo: 'Undo',
  removeFailed: "Couldn't remove it. Try again.",
  actionFailed: "Couldn't save that change. Try again.",
  offlineAction: "You're offline",
  findPros: 'Find professionals for this board',
  yourNote: 'Your note', // PROPOSED
  ownerNote: (owner: string) => `${owner}'s note`, // PROPOSED
  savedIdea: 'An idea you saved', // PROPOSED
  takeFurther: 'Take this board further',
  itemActions: 'Item actions',
  chooseBoard: 'Move to',
  colourTitle: 'Add a colour',
  colourField: 'Colour code',
  colourHelper: 'Six characters, for example C8B8A6.',
  colourInvalid: 'Enter a colour code like C8B8A6.',
  noteTitle: 'Add note',
  noteHelper: 'Only you can see notes unless you share the board.',
  /** TC-15 (D-EV-04): the note on any saved item. PROPOSED: no frame draws it yet. */
  addItemNote: 'Add a note',
  editItemNote: 'Edit note',
  itemNoteTitle: 'Why you saved this',
  itemNoteLabel: 'Note',
  itemNoteHelper: 'Up to 280 characters. Only you can see it unless you share the board.',
  itemNoteSaved: 'Note saved',
  itemNoteCleared: 'Note removed',
  itemNoteBlocked: 'Remove phone numbers and links. Share contact details in Messages.',
  itemNoteA11y: (note: string) => `Your note: ${note}`,
  /** TC-15 (D-EV-05): names, notes and labels are screened like the description. PROPOSED. */
  textBlocked: 'Remove phone numbers and links from the name or description, then save again.',
  boardFull: 'This board is full.',
  emptyBody: 'Save ideas to it, or add a note or a colour.',
  shareEmpty: 'Add something to the board before sharing it.',
  paletteTitle: 'Colours on this board',
  sharedWithBanner: (name: string) => `Shared with ${name} in Messages.`,
  save: 'Save',
  saving: 'Saving',
  itemLimit: (n: number) =>
    `This board has ${n} items, the most it can hold. Remove one to add more.`,
  noteLimit: (n: number) => `This board has ${n} notes, the most it can hold.`,
  lastUpdated: (time: string) => `Last updated ${time}`,

  // B-03
  editTitle: 'Edit board',
  createFirst: 'Create your first board',
  nameLabel: 'Board name',
  nameHelper: 'A room or a home works well, for example Living room, Sector 56.',
  nameEmpty: 'Give the board a name. A room or a home works well.',
  room: 'Room',
  privateBody: 'Only you can see this board. You can share it later with a conversation.',
  sharedBody: 'Shared in Messages. People you shared it with can view it, not change it.',
  sharedIn: (n: number) => (n === 1 ? 'Shared in 1 conversation' : `Shared in ${n} conversations`),
  sharedInBody: 'People you shared it with can view it, not change it.',
  offlineTitle: "You're offline",
  typingKept: 'Your typing is kept.',
  manageSharing: 'Manage sharing',
  createBoard: 'Create board',
  creating: 'Creating',
  saveChanges: 'Save changes',
  deleting: 'Deleting',
  keepBoard: 'Keep board',
  saveFailed: "We couldn't save the board. Check your connection and try again.",
  limitReached: (n: number) =>
    `You have ${n} boards, the most for now. Delete one to make a new board.`,
  manageBoards: 'Manage boards',
  formOffline: "You're offline. Try again when you're back online.",
  discardTitle: 'Discard changes?',
  discard: 'Discard',
  keepEditing: 'Keep editing',
  changesSaved: 'Changes saved',
  deleteTitle: (name: string) => `Delete ${name}?`,
  deleteBody: (items: number, shared: boolean, canvas = false) =>
    `This deletes the board and its ${items === 1 ? '1 item' : `${items} items`}, notes${canvas ? ', swatches and canvas layout' : ' and swatches'}. Ideas stay where they came from.${shared ? " People you shared it with will see that it's no longer shared." : ''}`,

  // A4 entry points (tatva-boards B-01, B-02, B-06 frames)
  arrangeOnCanvas: 'Arrange on canvas',
  openCanvas: 'Open canvas',
  present: 'Present',
  presentReason: 'Arrange the board on canvas first',
  coachLine: 'Arrange on canvas lays your board out freely, ready to present.',
  dismissTip: 'Dismiss tip',
  firstBoardTip: 'Tip: open a board and tap Arrange on canvas to lay it out.',
  viewArrangement: 'View arrangement',

  // B-05
  shareTitle: (name: string) => `Share ${name}`,
  thisBoard: 'this board',
  statusPrivate: 'Private. Only you can see this board.',
  statusShared: (n: number) =>
    n === 1 ? 'Shared with 1 conversation' : `Shared with ${n} conversations`,
  sendTo: 'Send to a conversation',
  sendBody: 'The board appears as a card in the conversation. They can view it, not change it.',
  searchConversations: 'Search conversations',
  showAll: 'Show all conversations',
  message: 'Add a message (optional)',
  messagePlaceholder: 'Here is the direction for our living room.',
  sendBoard: 'Send board',
  sending: 'Sending',
  stopSharing: 'Stop sharing here',
  stoppedSharing: 'Stopped sharing. The card now says it is no longer shared.',
  sharedWith: (name: string) => `Board shared with ${name}`,
  // A3 (tatva-boards B-05 frames)
  chooseConversation: 'Choose a conversation',
  conversationCount: (n: number) => (n === 1 ? '1 conversation' : `${n} conversations`),
  cantSend: "You can't send to this conversation",
  declined: 'Declined',
  closed: 'Closed',
  sharedTag: 'Shared',
  seeTitle: "What they'll see",
  // The frame also names your photos, the canvas layout and the AI tag: none is built (D-A3-24).
  seeFirst: (who: string) => `They will see the board name, ${who}, every item with its source`,
  seeRest: " and your notes. They can't edit the board or see your other boards.",
  seeAsName: (name: string) => `your name as ${name}`,
  seeAsProfile: 'your profile name',
  more: 'More',
  previewRow: "Preview what they'll see",
  stopTitle: 'Stop sharing in this conversation?',
  stopBody: (name: string) =>
    `The card stays in the conversation, but ${name} won't be able to open the board.`,
  stopConfirm: 'Stop sharing',
  keepSharing: 'Keep sharing',
  tryAgain: 'Try again',
  shareOfflineBody: 'Sharing needs a connection.',
  noConversations:
    'You have no conversations yet. Message a professional from their profile, then share this board there.',
  sendFailed: "We couldn't send the board. Check your connection and try again.",
  targetClosed: 'That conversation is closed. Choose another.',
  shareOffline: "You're offline. Sharing needs a connection.",

  // B-06
  sharedBoard: 'Shared board',
  sharedBy: (name: string) => `Shared by ${name}`,
  readOnly: 'Shared with you. You can view this board, not change it.',
  notesFrom: (name: string) => `Notes from ${name}`,
  messageOwner: (name: string) => `Message ${name}`,
  noLongerTitle: 'This board is no longer shared',
  noLongerBody: 'The person who shared it has stopped sharing it.',
  discoverPros: 'Discover professionals',
  goHome: 'Go to Home',
  // A3 (tatva-boards B-06 frames)
  moreReport: 'More options, Report board',
  reportBoard: 'Report board',
  reportedBoard: 'Thanks. Our team will review this board.',
  viewerSuspended: 'Your account is suspended, so you can view boards but not send messages.',
  showAllNotes: (n: number) => `Show all ${n} notes`,
  offlineAgain: 'Open it again when you are back online.',
  preview: 'Preview',
  previewBanner: 'Preview. This is what people you share with see.',
  notShown: 'Not shown to others',
  nothingHere: "There's nothing on this board right now.",
  notOffline: "This board isn't available offline.",
} as const;
