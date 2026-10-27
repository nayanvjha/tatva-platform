/**
 * The board screens' strings that the MB-1 kit copy (`../canvas/copy.ts`) does not hold, taken from
 * `DESIGN/01-DESIGN-PROMPTS/19-MOODBOARDS/61` (B-01 61.1, B-02 61.2, B-03 61.3, B-05 61.4, B-06
 * 61.5). All are [PROPOSED] there. MB-3 leaves out what is not built: products, AI designs, own
 * photos, the canvas editor, links (OD-12) and Report board (no P10 target yet).
 */
export const BOARDS = {
  // Canvas tab (prompt 61.1 header and segment)
  canvas: 'Canvas',
  segIdeas: 'Ideas',
  segBoards: 'Boards',

  // B-01
  yourBoards: 'Your boards',
  create: 'Create a board',
  loadFailedTitle: "We couldn't load your boards.",
  loadFailedBody: 'Check your connection and try again.',
  refreshFailed: "We couldn't refresh your boards. Showing what we last loaded.",
  createOffline: "You're offline. You can create boards when you're back online.",
  suspended: 'Your account is suspended, so your boards are read-only.',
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
  openFailedTitle: "We couldn't open this board.",
  openFailedBody: 'Check your connection and try again.',
  deletedTitle: 'This board was deleted',
  deletedBody: 'It is no longer on your account.',
  backToBoards: 'Back to boards',
  private: 'Private',
  shared: 'Shared',
  shareBoard: 'Share board',
  editBoard: 'Edit board',
  addNote: 'Add a note',
  addColour: 'Add a colour',
  noteAdded: 'Note added',
  colourAdded: 'Colour added',
  coverUpdated: 'Cover updated',
  openSource: 'Open source',
  setCover: 'Set as cover',
  moveTo: 'Move to another board',
  moveUp: 'Move up',
  moveDown: 'Move down',
  remove: 'Remove',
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
  noteTitle: 'Add a note',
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
  discardBody: 'Your changes to this board will be lost.',
  discard: 'Discard',
  keepEditing: 'Keep editing',
  changesSaved: 'Changes saved',
  deleteTitle: (name: string) => `Delete ${name}?`,
  deleteBody: (items: number) =>
    `This deletes the board and its ${items === 1 ? '1 item' : `${items} items`}, notes and swatches. Ideas stay where they came from. People you shared it with will see that it's no longer shared.`,

  // B-05
  shareTitle: (name: string) => `Share ${name}`,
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
  noConversations:
    'You have no conversations yet. Message a professional from their profile, then share this board there.',
  sendFailed: "We couldn't send the board. Check your connection and try again.",
  targetClosed: 'That conversation is closed. Choose another.',
  shareOffline: "You're offline. Sharing needs a connection.",
  alreadyShared: 'Already shared here',
  linkTitle: 'View-only link',
  linkBody:
    'Anyone with the link can view the board, including people without Tatva. You can turn the link off at any time.',
  linkCreate: 'Create view-only link',
  linkCounsel: '[COUNSEL: shared board privacy and image rights notice]',
  linkUnavailable: 'Links are not available yet.',

  // B-06
  sharedBoard: 'Shared board',
  sharedBy: (name: string) => `Shared by ${name}`,
  readOnly: 'Shared with you. You can view this board, not change it.',
  notesFrom: (name: string) => `Notes from ${name}`,
  messageOwner: (name: string) => `Message ${name}`,
  noLongerTitle: 'This board is no longer shared',
  noLongerBody: 'The person who shared it has stopped sharing it.',
  discoverPros: 'Discover professionals',
  nothingHere: "There's nothing on this board right now.",
  notOffline: "This board isn't available offline.",
} as const;
