import type {
  ExecutionReadiness,
  MeasurementState,
  RoomCorner,
  RuleBasis,
  ServiceKind,
} from '@tatva/contracts';

/** Design studio words (26-AI-DESIGN-PLATFORM doc 05 §4). Plain language for homeowners. */

export const STATE_LABEL: Record<MeasurementState, string> = {
  estimated: 'Estimated',
  calibrated: 'From a plan',
  site_verified: 'Measured on site',
};

export const STATE_HELP: Record<MeasurementState, string> = {
  estimated: 'A guess or a photo. Fine for ideas, never for ordering or building.',
  calibrated: 'Scaled from a dimensioned plan. Check on site before anything is made.',
  site_verified: 'Measured with a tape or laser in the room.',
};

export const READINESS_LABEL: Record<ExecutionReadiness, string> = {
  concept_only: 'Concept only',
  needs_site_verification: 'Needs site checks',
  ready_for_review: 'Ready for a professional review',
};

export const BASIS_LABEL: Record<RuleBasis, string> = {
  regulation: 'Building code: flag for a professional',
  guideline: 'Industry guideline',
  assumption: 'Tatva starting value (not yet verified)',
  geometric: 'Geometry',
};

export const DS = {
  listTitle: 'Room designs',
  listLead:
    'Measure a room, adapt an idea to it, and move real furniture sizes around. Every change is checked for fit and clearance.',
  preview: 'Preview',
  newProject: 'New room design',
  empty: 'No room designs yet.',
  title: 'Name',
  roomType: 'Room',
  bedroomsOnly:
    'This preview lays out bedrooms and living rooms. Other rooms can be measured and edited by hand.',
  create: 'Create',
  room: 'Room size',
  editRoom: 'Edit room',
  enterRoom: 'Enter the room size',
  noRoomYet: 'Add the room size to see layouts. You can save now and measure later.',
  adapt: 'Adapt to my room',
  adapting: 'Laying out',
  openEditor: 'Open the editor',
  useLayout: 'Use this layout',
  whyPieces: 'Why these pieces',
  ruleBased:
    'Layouts come from fixed rules that read your room size, door and window. They are not Tatva AI-generated, and a professional should review them before anything is made.',
  share: 'Share a view-only link',
  stopSharing: 'Stop sharing',
  linkCopied: 'Link copied',
  quantities: 'Quantities from this design',
  noRates:
    'No prices: Tatva has no checked rates yet. A professional adds rates to these quantities.',
  demoSize: 'Demo size. Edit it to match the piece you buy.',
  save: 'Save',
  saved: 'Saved',
  conflict: 'This design changed on another device. Reload to see the latest version.',
  reload: 'Reload',
  undo: 'Undo',
  redo: 'Redo',
  view2d: 'Plan',
  view3d: '3D',
  massing: 'Massing view from the same plan: sizes are exact, colours are swatches, not a render.',
  checks: 'Checks',
  allClear: 'No clashes or clearance problems found by the supported checks.',
  typeEdit: 'Type a change',
  typeHint: 'Try "3 ft wide", "darker wood", "rotate" or "replace with sliding wardrobe".',
  apply: 'Apply',
  addPiece: 'Add a piece',
  rotate: 'Turn 90°',
  // EC-012 stage 3 (D-EC-1210..1214): more options, the resize handle, room finishes, view only.
  moreOptions: 'More options',
  fewerOptions: 'Fewer options',
  angle: 'Angle in degrees',
  angleHint: '0 to 359. 0 faces the top wall.',
  angleError: 'Enter a whole number from 0 to 359',
  turnLeft15: 'Turn 15° left',
  turnRight15: 'Turn 15° right',
  walls: 'Walls',
  floor: 'Floor',
  finishDefault: 'Not chosen',
  finishesTitle: 'Walls and floor',
  viewOnly: 'Editing is switched off for now. You can still look at the room.',
  duplicate: 'Duplicate',
  remove: 'Remove',
  lock: 'Lock',
  unlock: 'Unlock',
  finish: 'Finish',
  replace: 'Swap for',
  ceiling: 'False ceiling',
  sharedTitle: 'Shared room design',
  sharedNote: 'View only. Sizes and checks are as the owner saved them.',
  // TB-8 (D-TB-56 to D-TB-65)
  sceneNewer: 'This design was changed in a newer version of the app. Update the app to edit it.',
  overrideRefused: 'These checks cannot be changed for a project',
  saveFailed: "Couldn't save. Try again.",
  fit: 'Fit',
  dimensions: 'Dimensions',
  zoomHint: 'Pinch to zoom, two fingers to move the plan.',
  zoomHintResize:
    'Pinch to zoom, two fingers to move the plan. Drag the round handle at a corner to change the size.',
  selectSeveral: 'Select several',
  selectSeveralHint: 'Tap pieces to add or take them out.',
  selectedCount: (n: number) => `${n} selected`,
  group: 'Group',
  ungroup: 'Ungroup',
  inGroup: 'In a group: moving it moves the group.',
  alignTitle: 'Line up',
  structure: 'Columns, beams and points',
  structureLead: 'Add what stands in the room or on its walls. Pieces are checked against them.',
  addColumn: 'Column',
  addBeam: 'Beam',
  addService: 'Service point',
  column: 'Column',
  beam: 'Beam',
  beamAcross: 'Runs left to right',
  beamDown: 'Runs top to bottom',
  sizeHint: 'Enter a size like 300, 30 cm or 1 ft',
  changeValue: 'Change this value for this project',
  overrideTitle: 'Change a starting value',
  overrideLead:
    'This is a Tatva starting value, not a building code. You can change it for this room if you say why. The reason is shown with the check.',
  overrideNow: (mm: number) => `Asked now: ${mm.toLocaleString('en-IN')} mm`,
  overrideValue: 'New value',
  overrideReason: 'Why this room needs it',
  overrideReasonHint: '10 to 300 characters. A professional will read this.',
  overrideReasonShort: 'Give a reason of at least 10 characters',
  overrideSave: 'Use this value',
  overrides: 'Changed for this project',
  overrideRow: (rule: string, mm: number | undefined) =>
    `${rule}: ${mm === undefined ? '' : `${mm.toLocaleString('en-IN')} mm`}`,
  roomShape: 'Room shape',
  rectangle: 'Rectangle',
  lShape: 'L-shaped',
  cutCorner: 'Which corner is cut out?',
  cutWidth: 'Cut-out width (left to right)',
  cutDepth: 'Cut-out depth (top to bottom)',
  cutHint: 'The part of the rectangle that is not the room, such as a bathroom or a shaft.',
  wallThickness: 'Wall thickness (optional)',
  wallThicknessHint: 'Drawn around the plan only. Sizes stay from the inside faces.',
  // TB-10 (D-TB-94): exports of the last saved plan. Lines no design sheet draws are PROPOSED.
  export: 'Export',
  exportTitle: 'Export',
  exportDxf: 'Plan drawing (DXF)',
  // W1.05: the version words match the web export dialog ("DXF 2000").
  exportDxfHint: 'DXF 2000, millimetres. Walls, doors, windows and furniture at true size', // PROPOSED
  exportGlb: '3D model (glTF)',
  exportGlbHint: 'The room and its pieces in metres', // PROPOSED
  exportLead: 'Opens in free CAD and 3D viewers. Sizes marked est. are estimates.',
  exportSavedOnly:
    'The file is made from the last saved version. Save first to include your changes.', // PROPOSED
  exportOffline: 'Connect to export.',
  exportPreparing: 'Preparing the file',
  exportFailed: 'The file could not be made. Try again.', // PROPOSED
  // TB-9 (D-TB-82): the design assistant. Lines no design sheet draws are PROPOSED.
  talkItThrough: 'Talk it through',
  assistantTitle: 'Talk it through',
  assistantLead:
    'Tell the assistant how you want to use this room. It writes down what it heard, checks it against your room with the same rules as the editor, and then shows layouts.', // PROPOSED
  assistantEmpty: 'Start with how you use the room, who sleeps or works here, and what must stay.', // PROPOSED
  assistantInput: 'Your message',
  assistantPlaceholder: 'For example: a queen bed, a desk by the window, keep the wardrobe', // PROPOSED
  send: 'Send',
  sending: 'Sending',
  you: 'You',
  assistant: 'Assistant',
  report: 'Report',
  reportA11y: (n: number) => `Report the assistant's reply ${n}`,
  reported: 'Thanks. Our team will review this reply.', // PROPOSED
  reportFailed: "We couldn't send your report. Try again.", // PROPOSED
  blockedNote:
    'This reply was replaced by a fixed answer because it did not pass our checks. Your brief is kept.', // PROPOSED
  heard: 'What I heard',
  heardUse: 'Room use',
  heardPeople: 'People',
  heardKeep: 'Must keep',
  heardWants: 'Wants',
  heardWeights: 'What matters',
  notSaid: 'Not said yet',
  nothingYet: 'Nothing yet',
  weightA11y: (label: string, n: number) => `${label}: ${n} of 3`,
  startOver: 'Start over',
  startOverTitle: 'Start the brief again?',
  startOverBody:
    'What the assistant heard and this conversation are cleared. Your room and saved designs stay.', // PROPOSED
  startOverConfirm: 'Start over',
  startingOver: 'Starting over',
  startOverFailed: "Couldn't start over. Try again.", // PROPOSED
  clashesTitle: 'Clashes with your room',
  clashLead:
    'The brief asks for more than the room can hold. Change the brief, or see layouts anyway.', // PROPOSED
  changeBrief: 'Change the brief',
  showLayouts: 'Show layouts',
  showLayoutsAnyway: (n: number) => `Show layouts anyway (${n} ${n === 1 ? 'clash' : 'clashes'})`,
  showingLayouts: 'Laying out',
  layoutsTitle: 'Layouts for your brief',
  layoutsLead:
    'Ranked by what matters to you in the brief. Layouts come from fixed rules, not from Tatva AI, and a professional should review them before anything is made.', // PROPOSED
  whyThisOne: 'Why this one',
  whyLine: (parts: string[]) =>
    parts.length
      ? `Ranked for you: it does best on ${parts.join(' and ')}, which you said matter.`
      : 'Ranked for you by the brief.', // PROPOSED
  layoutsFailed: "Couldn't lay out the room. Try again.",
  roomRequired: 'Add the room size first. Then the assistant can check the brief and lay it out.', // PROPOSED
  sendFailed: "Couldn't send that. Check your connection and try again.", // PROPOSED
  limitReached: 'You have used the assistant a lot this week.', // PROPOSED
  limitResets: (day: string) => `You can send more from ${day}.`, // PROPOSED
  disabled: 'The assistant is resting for now. Your brief is kept; try again later.', // PROPOSED
  consentNeeded: 'Agree to Tatva AI processing to send messages to the assistant.', // PROPOSED
  unavailable: 'The assistant is not available for this design.', // PROPOSED
  loadFailed: "Couldn't open the conversation.",
};

/** The concerns in a brief, in the order the "What I heard" panel lists them. */
export const WEIGHT_LABEL = {
  storage: 'Storage',
  seating: 'Seating',
  circulation: 'Room to move',
  light: 'Light',
  privacy: 'Privacy',
  work: 'Work',
} as const;

/** A short name per clash kind, used when the rule table has no title for the rule id. */
export const CLASH_LABEL = {
  bed_too_wide: 'Bed width against the room',
  wall_run_too_short: 'Pieces against the free wall length',
  must_keep_blocks_door: 'A kept piece in the door swing',
  must_keep_blocks_window: 'A kept piece in front of a window',
  service_missing: 'A point the piece needs',
} as const;

export const BED_SIZE_LABEL = {
  single: 'Single bed',
  double: 'Double bed',
  queen: 'Queen bed',
  king: 'King bed',
} as const;

/** Plan corners in the room form's wall words (Top is north). */
export const CORNER_LABEL: Record<RoomCorner, string> = {
  nw: 'Top left',
  ne: 'Top right',
  sw: 'Bottom left',
  se: 'Bottom right',
};

export const SERVICE_LABEL: Record<ServiceKind, string> = {
  switch_board: 'Switch board',
  water: 'Water point',
  drain: 'Drain',
  ac_drain: 'AC drain',
  gas: 'Gas point',
};

/** Short tags drawn beside a service dot on the plan. */
export const SERVICE_TAG: Record<ServiceKind, string> = {
  switch_board: 'SB',
  water: 'W',
  drain: 'D',
  ac_drain: 'AC',
  gas: 'G',
};

/** The banner text for a failed save (TB-8 adds DESIGN_SCENE_NEWER and the refused overrides). */
export function saveErrorText(code: string | null, details: Record<string, unknown> = {}): string {
  if (code === 'DESIGN_VERSION_CONFLICT') return DS.conflict;
  if (code === 'DESIGN_SCENE_NEWER') return DS.sceneNewer;
  if (code === 'DESIGN_OVERRIDE_NOT_ALLOWED') {
    const ids = Array.isArray(details.rule_ids)
      ? details.rule_ids.filter((x): x is string => typeof x === 'string')
      : [];
    return ids.length ? `${DS.overrideRefused}: ${ids.join(', ')}.` : `${DS.overrideRefused}.`;
  }
  return DS.saveFailed;
}
