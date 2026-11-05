import type { ExecutionReadiness, MeasurementState, RuleBasis } from '@tatva/contracts';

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
    'Layouts come from fixed rules that read your room size, door and window. They are not AI-generated, and a professional should review them before anything is made.',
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
  duplicate: 'Duplicate',
  remove: 'Remove',
  lock: 'Lock',
  unlock: 'Unlock',
  finish: 'Finish',
  replace: 'Swap for',
  ceiling: 'False ceiling',
  sharedTitle: 'Shared room design',
  sharedNote: 'View only. Sizes and checks are as the owner saved them.',
};
