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
  // C-02 related rail (MB-5; prompt 60 C-02, PROPOSED strings marked there)
  relatedTitle: 'Related ideas',
  relatedRule: 'Same room first, then the same style, trade and area.',
  relatedFailed: "Couldn't load related ideas.",
  relatedOffline: 'Connect to see related ideas.',
  relatedList: 'Related ideas',
  // C-03 search and filters (MB-5; prompt 60 section 60.3, PROPOSED strings marked there)
  searchLabel: 'Search ideas',
  searchPlaceholder: 'Search rooms, styles or materials',
  cancel: 'Cancel',
  filterTitle: 'Filter ideas',
  clearAll: 'Clear all',
  rooms: 'Room',
  stylesGroup: 'Style',
  trades: 'Trade',
  areas: 'Area',
  pairsGroup: 'Before and after',
  pairsOnly: 'Only show before and after',
  chooseUpTo: (n: number) => `Choose up to ${n}`,
  showIdeas: (n: number) => (n === 1 ? 'Show 1 idea' : `Show ${n} ideas`),
  counting: 'Counting ideas',
  noneMatch: 'No ideas match',
  refusedDigits: "Search can't include phone numbers or long numbers.",
  tooShort: 'Type at least 2 letters.',
  tooLong: 'Use up to 100 characters.',
  countFailed: "We couldn't count ideas. Try again.",
  searchOffline: "You're offline. Search needs a connection.",
  understood: 'We understood',
  showingFor: (q: string) => `Showing ideas for ${q}`,
  clearSearch: 'Clear search',
  removeChip: (label: string) => `Remove ${label}`,
  noResultsTitle: (q: string) => `No ideas match '${q}' yet.`,
  noResultsBody:
    'We match the words professionals use to describe their work. Try fewer words, or a room or style.',
} as const;
