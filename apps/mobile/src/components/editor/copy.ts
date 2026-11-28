/**
 * B-04 and B-07 copy, exactly as `tatva-board-editor.html` draws it (frame audit
 * `phases/.a4-frame-audit.txt`), except where a D-A4 decision chose another string. Sentence case,
 * no exclamation marks, no em dashes. `{n}` values come from settings, never from here.
 */
export const EDITOR = {
  done: 'Done',
  undo: 'Undo',
  redo: 'Redo',
  moreOptions: 'More options',
  saved: 'Saved',
  saving: 'Saving',
  savedOnPhone: 'Saved on this phone',
  couldNotSave: "Couldn't save. Retrying",
  readOnly: 'Read-only',
  fitPage: 'Fit page',
  boardTools: 'Board tools',

  // Toolbars
  add: 'Add',
  note: 'Note',
  colour: 'Colour',
  text: 'Text',
  crop: 'Crop',
  arrange: 'Arrange',
  align: 'Align',
  duplicate: 'Duplicate',
  remove: 'Remove',
  more: 'More',
  edit: 'Edit',

  // Overflow
  present: 'Present',
  share: 'Share',
  listView: 'List view',
  canvasView: 'Canvas view',
  pageAndBackground: 'Page and background',
  snapToGuides: 'Snap to guides',
  selectSeveral: 'Select several',
  howItWorks: 'How the canvas works',

  // Guide, empty and error
  firstGuide:
    'Tap an item to place it on the page. Drag to move, pinch to size. Every action is also in the toolbar.',
  openFailedTitle: "We couldn't open the canvas.",
  openFailedBody: 'Check your connection and try again.',
  tryAgain: 'Try again',
  backToBoard: 'Back to board',
  noItemsTitle: 'This board has no items yet.',
  /** D-A4-39: the sheet's line offers a photo and a material, which Part 11 does not build. */
  noItemsBody: 'Add a note or a colour, or save ideas to the board first.',
  addANote: 'Add a note',
  browseIdeas: 'Browse ideas',

  // Selection
  selectedCount: (n: number) => `${n} selected`,
  outsidePage: 'Outside the page',
  /** D-A4-40: the long form, as B-02 and the Sources page say it. */
  noLongerAvailable: 'No longer available on Tatva',
  /** D-A4-40: the prompt's words, so the placeholder is not an unexplained icon. */
  imageDidNotLoad: "Image didn't load",
  moreInNote: 'More in the note',

  // Arrange
  bringToFront: 'Bring to front',
  bringForward: 'Bring forward',
  sendBackward: 'Send backward',
  sendToBack: 'Send to back',
  layerCaption: (layer: number, of: number) =>
    `Layer ${layer} of ${of}. The "Made with Tatva AI" tag always stays on top of its own image.`,

  // Align
  toEachOther: 'To each other',
  toThePage: 'To the page',
  alignLeft: 'Align left',
  alignCentre: 'Align centre',
  alignRight: 'Align right',
  alignTop: 'Align top',
  alignMiddle: 'Align middle',
  alignBottom: 'Align bottom',
  distributeEvenly: 'Distribute evenly',
  across: 'Across',
  down: 'Down',

  // More sheet
  move: 'Move',
  moveSub: 'Arrow pad, step size, X and Y',
  openSource: 'Open source',
  setAsCover: 'Set as board cover',
  coverUpdated: 'Cover updated',
  resetSize: 'Reset size',
  keepProportions: 'Keep proportions',
  showCaption: 'Show caption',
  removeFromPage: 'Remove from the page',

  // Crop
  cropFree: 'Free',
  reset: 'Reset',

  // Page and background
  background: 'Background',
  ivory: 'Ivory',
  white: 'White',
  charcoal: 'Charcoal',
  orientation: 'Orientation',
  portrait: 'Portrait',
  landscape: 'Landscape',
  charcoalCaption: 'On Charcoal, text labels turn Ivory and notes keep their card ground.',

  // Toasts and banners
  removedToast: "Removed from the page. It's still on your board.",
  limitToast: (n: number) => `This canvas holds ${n} items, the most for now.`,
  largeBoard: 'This canvas is getting large. It may be slower on this phone.',
  outsideBanner: (n: number) =>
    n === 1
      ? '1 item is outside the page. Move it back or leave it out.'
      : `${n} items are outside the page. Move them back or leave them out.`,
  largeText: 'Large text is on. List view may be easier.',
  dismiss: 'Dismiss',
  suspended: 'Your account is suspended, so this board is read-only.',
  notSaved: "Your latest changes aren't saved yet. They're kept on this phone.",
  tryNow: 'Try now',
  offlineTitle: "You're offline.",
  offlineBody: "Your changes are saved on this phone and will sync when you're back.",
  removedElsewhere: (n: number) =>
    n === 1
      ? '1 item was removed from this board on another device.'
      : `${n} items were removed from this board on another device.`,

  // Conflict
  conflictTitle: 'This board changed on another device',
  conflictBody: (time: string) =>
    `You changed the canvas on this phone while offline. It was also changed on another device at ${time}.`,
  keepPhone: "Keep this phone's version",
  useOther: 'Use the other version',
  keepBoth: 'Keep both',
  keepBothCaption: (name: string) => `"Keep both" makes "${name} (copy)" with this phone's canvas.`,

  // Session expired
  signInAgainTitle: 'Sign in again to keep saving',
  signInAgainBody:
    "Your changes are kept on this phone. After you sign in, they're saved to your board and you come back here.",
  signIn: 'Sign in',

  // How the canvas works
  howOneFingerItem: 'One finger on an item moves it',
  howOneFingerEmpty: 'One finger on empty space pans',
  howTwoFingers: 'Two fingers zoom and pan the canvas',
  howPinchSelected: 'Pinch on a selected item resizes it',
  howWithoutGestures: 'Everything without gestures',
  howWithoutGesturesSub: 'More options, List view',
  howUndo: 'Undo and Redo',
  howUndoSub: 'Top bar. There is no shake to undo.',

  // Tray and sheets
  boardItems: 'Board items',
  onThePage: 'On the page',
  namedColours: 'Named colours',
  coloursOnBoard: 'Colours on this board',
  brandNote: "These are Tatva's own colour names, not paint brand shades.",
  hex: 'Hex',
  hexError: 'Enter a colour like EAE4D8',
  nameOptional: 'Name (optional)',
  namePlaceholder: 'Kitchen wall',
  addColour: 'Add colour',
  addNote: 'Add note',
  label: 'Label',
  font: 'Font',
  spectral: 'Spectral',
  plex: 'IBM Plex Sans',
  size: 'Size',
  alignment: 'Alignment',
  left: 'Left',
  centre: 'Centre',
  right: 'Right',
  addLabel: 'Add label',
  saveLabel: 'Save label',
  saveNote: 'Save note',
  needsConnection: 'Adding needs a connection',

  // List view
  listCaption: (n: number) => `${n} ${n === 1 ? 'item' : 'items'} on the page, top layer first`,
  actionsFor: (name: string) => `Actions for ${name}`,
  page: 'Page',
  layer: 'Layer',
  smallStep: 'Small step, 1',
  largeStep: 'Large step, 8',
  centreOnPage: 'Centre on page',
  moveUp: 'Move up',
  moveDown: 'Move down',
  moveLeft: 'Move left',
  moveRight: 'Move right',
  width: 'Width',
  height: 'Height',
  smaller: 'Smaller',
  larger: 'Larger',
  sizeCaption: 'Smaller and Larger change the size by 10%.',
  cropCaption: 'The Made with Tatva AI tag stays on the visible corner.',
  top: 'Top',
  bottom: 'Bottom',
  moreActions: 'More actions',
  openListView: 'Open list view',
} as const;

/** Kind words for list rows and screen readers ("Tatva AI design: Warm minimal concept"). */
export const KIND_WORD: Record<string, string> = {
  idea: 'Image',
  product: 'Product',
  ai_design: 'Tatva AI design',
  own_photo: 'Your photo',
  note: 'Note',
  colour_swatch: 'Colour',
  material_swatch: 'Material',
  label: 'Text',
};

/** Size words for text labels, mapped to the type scale (prompt 62.1). */
export const LABEL_SIZE_WORD = {
  title: 'Title',
  heading: 'Heading',
  body: 'Body',
  caption: 'Caption',
  eyebrow: 'Eyebrow',
} as const;

export const LABEL_COLOUR_WORD = {
  ink: 'Ink',
  graphite: 'Graphite',
  bronze: 'Bronze',
  ivory: 'Ivory',
} as const;
