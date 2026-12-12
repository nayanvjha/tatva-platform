import type { DockTab } from './layout';

/**
 * AHS-P05.1: every word the 3D editor shell shows. Empty states say what will appear and offer one
 * action that works today; nothing here stands for a control that is not built (D-P05.1-06).
 * Tatva's own AI is always "Tatva AI" (founder rule, 29 Nov 2026).
 */
export const SHELL_COPY = {
  region: '3D editor',
  toolbar: '3D editor tools',
  back: 'Back to plan',
  view2d: '2D',
  view3d: '3D',
  viewGroup: 'Plan view',
  viewOnly: 'View only',
  viewOnlyHint: 'You can look and turn the view. Only the plan owner and editors can change it.',
  sceneOpen: 'Scene',
  sceneTitle: 'Scene',
  sceneEmpty: 'Every room, piece and part on this floor will be listed here, to find and select.',
  sceneHide: 'Hide scene',
  sceneClose: 'Close scene',
  inspectorTitle: 'Details',
  inspectorEmpty:
    'The size, turn and material of what you select in 3D will show here. For now, select and change things on the 2D plan.',
  inspectorAction: 'Edit on the 2D plan',
  inspectorViewOnly:
    'The size, turn and material of what you select in 3D will show here, to read.',
  dockTitle: 'History and checks',
  dockCollapse: 'Hide panel',
  dockExpand: 'Show panel',
  assistantTitle: 'Tatva AI',
  assistantEmpty:
    'Describe a change in words and Tatva AI will show a proposal here; nothing changes until you approve it.',
  assistantAction: 'Ask Tatva AI on the 2D plan',
  askOpen: 'Ask Tatva AI',
  largerScreen:
    'Professional modelling tools need a larger screen. Open on a larger screen to use them; the simple view is shown here.',
  checksSummary: "A short summary of this design's checks will show here.",
} as const;

export const DOCK_TAB_LABEL: Record<DockTab, string> = {
  history: 'History',
  operations: 'Operations',
  validation: 'Validation',
  jobs: 'Jobs',
  assistant: 'Tatva AI',
};

export const DOCK_TAB_EMPTY: Record<DockTab, string> = {
  history: 'Your changes in 3D and 2D will be listed here, newest first, with undo.',
  operations:
    'Modelling operations for a selected piece, such as rounded edges and arrays, will be listed here.',
  validation: 'Checks for this design will be listed here, grouped by how serious they are.',
  jobs: 'Detailed 3D previews being built for modelled pieces will show their progress here.',
  assistant: SHELL_COPY.assistantEmpty,
};
