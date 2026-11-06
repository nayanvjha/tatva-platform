/**
 * Member controls copy (Track C Part 6a; COMMUNITY_UI_UX_SPECIFICATION.md and prompt 6 section 7).
 * British spelling, no em dashes; errors say what to do next.
 */
export const MEMBER = {
  notForMe: 'Not for me',
  more: 'More options',
  hidden: 'Hidden.',
  undo: 'Undo',
  couldNotHide: 'Could not hide. Try again.',
  menuTitle: 'This photo',
  interestsTitle: 'Interests',
  interestsRow: 'Interests',
  interestsExplainer:
    'Interests narrow what you see first. They never change the order others see.',
  rooms: 'Rooms',
  styles: 'Styles',
  materials: 'Materials',
  colours: 'Colours',
  counter: (n: number, max: number) => `${n} of ${max}`,
  save: 'Save',
  clearAll: 'Clear all',
  saved: 'Interests saved.',
  saveFailed: 'Could not save. Your choices are kept; try again.',
  loadFailedTitle: 'Could not load your interests',
  loadFailedMessage: 'Check your connection and try again.',
  tryAgain: 'Try again',
  loading: 'Loading interests',
  editInterests: 'Edit interests',
  notSet: 'Not set',
  description: 'Description',
  descriptionHelp: 'Optional. No phone numbers or links.',
  descriptionCounter: (n: number, max: number) => `${n} of ${max}`,
  descriptionBlocked: 'Remove phone numbers and links, then save again.',
};
