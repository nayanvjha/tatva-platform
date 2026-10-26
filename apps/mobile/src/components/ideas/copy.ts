/**
 * Ideas copy for C-01 and C-02 (MB-4) beyond the MB-1 canvas table (`components/canvas/copy.ts`).
 * Strings follow prompt 60; the ones prompt 60 does not give are marked PROPOSED for the design owner.
 */
export const IDEAS = {
  list: 'Ideas',
  listFor: (room: string) => `Ideas for ${room}`,
  room: 'Room',
  // C-02 (prompt 60 C-02)
  detailTitle: 'Idea',
  viewProfile: 'View profile',
  viewProject: 'See the whole project',
  photoOf: (index: number, count: number) => `Photo ${index} of ${count}`,
  save: 'Save',
  message: (first: string) => `Message ${first}`,
  findSimilar: 'Find similar professionals',
  colours: 'Colours in this photo',
  styles: 'Style',
  unavailableTitle: "This idea isn't available",
  unavailableBody: 'It may have been removed by the professional.',
  back: 'Back to Ideas',
  errorTitle: "This idea couldn't load",
  retry: 'Try again',
  offline: "You're offline. Connect to see this idea.",
  // P-14 Ideas tagging (prompt 60 section 60.2; PROPOSED where noted)
  showInIdeas: 'Show in Ideas',
  showInIdeasHelp: 'Your published photos can appear in Ideas, with a link back to your profile.',
  stylesTitle: 'Style',
  stylesCount: (n: number) => `${n} of 2`,
  photoRoom: 'Room in this photo',
  photoRoomN: (n: number) => `Room in photo ${n}`, // PROPOSED
  tagFailed: "We couldn't save that. Try again.", // PROPOSED
  styleLimit: 'Choose up to two styles.',
  styleNotActive: 'That style is not available any more. Choose another.',
} as const;
