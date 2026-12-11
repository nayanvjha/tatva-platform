import type { RoomPhotoRefusal, RoomPhotoWarning, RoomType } from '@tatva/contracts';

/**
 * Copy for the room photo and room reading (TB2.4): AI-01 start card, AI-02 "Room photo" and AI-03
 * "Your room", word for word from `DESIGN/02-DESIGN-SHEETS/src/tatva-ai-homeowner.html` (B01 to
 * B03). Lines the sheet marks PROPOSED, or that this Part had to write, say so beside them.
 */

/** The "Test answer" label while every route is the fake adapter (D-TB-17, D-TB-25). */
export const TEST_ANSWER = 'Test answer';

export const START = {
  title: 'Start from a room photo',
  // The sheet's line promises concepts, which arrive with room redesign (TB-3); D-TB-25.
  sub: 'We read the room and show you what we can see.',
  offline: 'Needs a connection',
  paused: 'Paused for now',
  offlineBanner: 'Starting a design needs a connection. Your saved designs are still here.',
  pausedTitle: 'Design with Tatva AI is paused for now.',
  pausedMessage: 'Your saved designs are still here.',
  declinedTitle: 'You chose not to use Tatva AI processing.',
  declinedMessage: 'Everything else on Tatva works as before.',
  guestTitle: 'Sign in to start a design.',
  guestMessage: 'Your designs stay in your account.',
} as const;

export const PHOTO = {
  appBar: 'Room photo',
  step: 'Photo',
  help: 'What makes a good room photo',
  title: 'Photograph one room',
  lede: 'Stand in the doorway, hold the phone level and let the daylight in. One photo is enough.',
  emptyHint: 'Two walls and the floor in view',
  emptyLabel: 'Empty photo frame. Two walls and the floor in view.',
  photoLabel: 'Your room, photo',
  tips: [
    'Stand at the doorway or a corner',
    'Daylight, or all the lights on',
    'An empty room: no people in the photo',
  ],
  caption: 'JPEG, PNG, HEIC or WebP, up to 12 MB. Used only for your designs.',
  takePhoto: 'Take a photo',
  choosePhoto: 'Choose from photos',
  useThis: 'Use this photo',
  takeAgain: 'Take it again',
  useAnyway: 'Use it anyway',
  chooseAnother: 'Choose another photo',
  differentPhoto: 'Use a different photo',
  notKept: "This photo wasn't kept.",
  checking: 'Checking the photo',
  uploading: 'Uploading',
  reading: 'Reading the room',
  longReading: "Still reading. You can leave this screen and we'll keep going.",
  leave: 'Leave',
  stopTitle: 'Stop uploading?',
  stopBody: "Your photo won't be used.",
  keepUploading: 'Keep uploading',
  stop: 'Stop',
  uploadFailedTitle: "The photo didn't upload.",
  uploadFailedMessage: 'The connection dropped partway through. Your photo is still here.',
  readingFailedTitle: "We couldn't read this photo just now.",
  readingFailedMessage: 'Your photo is saved. Try again.',
  tryAgain: 'Try again',
  offlineBanner:
    "Your photo is saved on this phone. We'll check and upload it when you're back online.",
  uploadWhenOnline: 'Upload when online',
  // The sheet names the sample person; written for any person (PROPOSED).
  queuedReason: 'You already chose this photo. It uploads when the connection returns.',
  backOnline: "You're back online. Uploading your photo.",
  cameraDenied:
    "Camera access is off for Tatva. You can turn it on in Settings, or choose a photo you've already taken.",
  photosDenied: 'Photo access is off for Tatva. Turn it on in Settings, or take a new photo.',
  bothDenied:
    'Camera and photo access are off for Tatva. Turn them on in Settings to add a room photo.',
  openSettings: 'Open settings',
  portrait: 'Use photos of your own home.',
  preTitle: 'Camera access',
  preHeadline: 'Tatva needs your camera to photograph the room.',
  preBody: 'Nothing is taken until you press the shutter.',
  preContinue: 'Continue',
  notNow: 'Not now',
  helpItems: [
    'Good: two walls and the floor, lights on',
    'Too dark: colours read wrong',
    'Too close: only part of the room',
    'People in the room: refused',
  ],
  helpNote: 'Drawn frames, never photos of people or documents.',
  done: 'Done',
} as const;

export type PhotoResult = 'good' | RoomPhotoWarning | RoomPhotoRefusal;

export const RESULT: Record<
  PhotoResult,
  { tone: 'success' | 'warning' | 'danger'; title: string; message: string }
> = {
  good: {
    tone: 'success',
    title: 'This photo works.',
    message: 'Two walls and the floor are in view.',
  },
  too_dark: {
    tone: 'warning',
    title: 'This photo is quite dark, so the colours may read wrong.',
    message: 'Turn on the lights or open the curtains and take it again.',
  },
  blurred: {
    tone: 'warning',
    title: 'This photo is blurred.',
    message: 'Hold the phone steady for a moment and take it again.',
  },
  too_close: {
    tone: 'warning',
    title: 'This shows only part of the room.',
    message: 'Step back to the doorway so two walls and the floor are in view.',
  },
  person: {
    tone: 'danger',
    title: "There's a person in this photo.",
    message:
      "To protect their privacy, Tatva doesn't use photos of people. Take one when the room is empty.",
  },
  document: {
    tone: 'danger',
    title: 'This looks like a document, not a room.',
    message: "Tatva doesn't read documents here. Choose a photo of the room.",
  },
  not_a_room: {
    tone: 'danger',
    title: "We couldn't find a room in this photo.",
    message: 'Choose one taken inside the room you want to change.',
  },
  wrong_file: {
    tone: 'danger',
    title: "That file isn't a photo Tatva can read.",
    message: 'JPEG, PNG, HEIC or WebP, please.',
  },
  too_large: {
    tone: 'danger',
    title: 'That photo is over 12 MB.',
    message: 'A screenshot of it or a smaller copy is fine.',
  },
};

/** What stands in the frame after a refusal: the photo leaves the screen at once. */
export const GONE: Partial<Record<PhotoResult, string>> = {
  person: 'This photo was taken off the screen.',
  document: 'This photo was taken off the screen.',
  not_a_room: 'This photo was taken off the screen.',
  wrong_file: 'No preview. Checked on this phone.',
  too_large: 'No preview. Checked on this phone.',
};

export const READING = {
  appBar: 'Your room',
  step: 'Reading',
  heading: 'What we can see',
  noSize:
    "A reading of your photo, not a survey. We don't measure rooms, so there are no sizes here.",
  room: 'Room',
  furniture: 'Visible furniture',
  palette: 'Palette',
  style: 'Style as it is now',
  add: 'Add',
  addColour: 'Add a colour',
  chooseStyle: 'Choose a style',
  editedByYou: 'Edited by you',
  unclearTitle: "We're not sure which room this is.",
  unclearMessage: "Tell us and we'll use your answer.",
  chooseRoomFirst: 'Choose the room first.',
  coloursUnclear: 'Colours unclear in this light',
  styleUnclear: 'Not clear from this photo',
  whatNext: 'What next',
  findPros: 'Find professionals for this room',
  findProsSub: 'Verified interior designers near you',
  buildBrief: 'Build a brief from this room',
  makeMoodboard: 'Make a moodboard from this room',
  moodboardFailed: "The moodboard didn't start. Try again.",
  redesign: 'Redesign this room',
  // Room redesign is off in this Part (TB-3); PROPOSED reason line, D-TB-25.
  redesignLater: 'Room designs are not switched on yet.',
  needsConnection: 'Needs a connection',
  needsPhoto: 'Redesign needs the photo',
  offlineBanner: "You can still edit; changes save when you're back.",
  readingFailedTitle: "We couldn't read this photo.",
  readingFailedMessage: 'Your photo is saved. Try again, or tell us the room yourself.',
  tellUs: 'Tell us the room',
  tryAgain: 'Try again',
  blockedTitle: "We can't read this photo.",
  blockedMessage:
    "It may show something our service doesn't allow, such as a person or private papers. Try another photo of the room.",
  chooseAnother: 'Choose another photo',
  manualCaption: 'Added by you. Nothing here was made with Tatva AI.',
  photoDeleted: 'Photo deleted',
  photoLabel: 'Your room, photo.',
  loading: 'Reading the room',
  roomSheet: 'Room',
  roomQuestion: 'Which room is this?',
  roomCaption: 'Choose the room you want to change. You can make another design for the other.',
  done: 'Done',
  more: 'More',
  differentPhoto: 'Use a different photo',
  deleteReading: 'Delete this reading',
  deleteTitle: 'Delete this reading?',
  deleteBody: 'The reading and your changes are removed.', // PROPOSED
  delete: 'Delete',
  cancel: 'Cancel',
  removed: (name: string) => `Removed ${name}.`,
  undo: 'Undo',
  showMore: (n: number) => `Show ${n} more`,
  saveFailed: "We couldn't save that change. Try again.", // PROPOSED
} as const;

/** The sheet's room list, mapped to the contract's room types (PROPOSED list). */
export const ROOMS: { label: string; value: RoomType }[] = [
  { label: 'Living room', value: 'living' },
  { label: 'Bedroom', value: 'bedroom' },
  { label: 'Kitchen', value: 'kitchen' },
  { label: 'Bathroom', value: 'bathroom' },
  { label: 'Dining', value: 'dining' },
  { label: 'Study', value: 'study' },
  { label: 'Pooja', value: 'pooja' },
  { label: 'Balcony', value: 'balcony' },
  { label: 'Other', value: 'other' },
];

const ROOM_NAME: Partial<Record<RoomType, string>> = {
  master_bedroom: 'Main bedroom',
  kids_bedroom: "Children's bedroom",
  foyer: 'Entrance',
  utility: 'Utility',
};

export function roomName(value: RoomType): string {
  return ROOMS.find((r) => r.value === value)?.label ?? ROOM_NAME[value] ?? 'Other';
}

/** "coffee-table" reads "Coffee table" until the vocabulary names come from the API. */
export function slugName(slug: string): string {
  const words = slug.split('-').join(' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}

// ---------------------------------------------------------------------------------------------
// EC-008 (home design ecosystem Prompt 008): more views, saved while not set up, and findings.
// Written in this Part (no sheet frame yet); PROPOSED wording.

/** Extra views of the same room on AI-02, and the "saved, not set up" state. */
export const VIEWS = {
  title: 'More views of this room',
  sub: (left: number) =>
    left === 1
      ? 'Optional. You can add 1 more photo.'
      : `Optional. You can add ${left} more photos.`,
  add: 'Add another view',
  adding: 'Adding photo',
  remove: 'Remove this photo',
  mainView: 'Main view',
  view: (n: number) => `View ${n}`,
  lowResolution: 'Low resolution. A sharper photo reads better.',
  warned: 'Kept with a warning',
  refused: 'This photo was not added.',
  failed: "That photo didn't upload. Try again.",
  savedTitle: 'Your photos are saved',
  savedMessage:
    'Reading rooms is not set up yet. Your photos stay in your account, and you can come back to read the room when it is ready.',
  done: 'Done',
} as const;

/** The findings block on AI-03. Confidence is a word, never a percentage (D-EC-0804). */
export const FINDINGS = {
  title: 'What Tatva noticed',
  walls: 'Walls in view',
  openings: 'Doors and windows',
  materials: 'Surfaces',
  none: 'None seen',
  notRight: 'Not right?',
  editedByYou: 'Edited by you',
  save: 'Save',
  cancel: 'Cancel',
  removeItem: (label: string) => `Remove ${label}`,
  addOne: (label: string) => `Add a ${label.toLowerCase()}`,
  lessOne: (label: string) => `One fewer ${label.toLowerCase()}`,
  confidence: { high: 'Sure', medium: 'Fairly sure', low: 'Not sure' },
  provenance: (n: number) =>
    n === 1
      ? 'Read from 1 photo. No size yet: a photo cannot measure a room.'
      : `Read from ${n} photos. No size yet: a photo cannot measure a room.`,
  wallsValue: { one: 'One', two: 'Two', three: 'Three', four: 'Four', unclear: 'Hard to tell' },
  opening: {
    door: 'Door',
    window: 'Window',
    archway: 'Archway',
    balcony_door: 'Balcony door',
    ventilator: 'Ventilator',
  },
  surface: {
    floor: 'Floor',
    wall: 'Walls',
    ceiling: 'Ceiling',
    countertop: 'Countertop',
    furniture: 'Furniture',
  },
  saveFailed: "Couldn't save that. Try again.",
} as const;
