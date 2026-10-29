/**
 * Ideas copy for C-01 and C-02 (MB-4) beyond the MB-1 canvas table (`components/canvas/copy.ts`).
 * Strings follow prompt 60; the ones prompt 60 does not give are marked PROPOSED for the design owner.
 */
export const IDEAS = {
  // C-01 hero and ordering line (tatva-canvas C-01 Default, F4 "How ideas are ordered")
  heroEyebrow: 'Ideas from real homes',
  heroTitle: 'Canvas',
  heroBody:
    'Rooms finished by verified professionals in Gurugram. Save what you like into boards, and message the person who made it.',
  createBoard: 'Create a board',
  // A2 T-G01 (prompt 60.6 G3): a guest's "Create a board" asks to sign in first
  createBoardGuest: 'Sign in to make a board',
  heroOffline: 'Connect to continue.', // PROPOSED
  orderLink: 'How ideas are ordered',
  orderTitle: 'How ideas are ordered',
  orderBody:
    "Ideas show work only from professionals Tatva has verified. We show each project's main photo first, spread work across different professionals, and show newer work first. No one pays to appear higher, and saves never change the order.",
  done: 'Done',
  lastUpdated: (time: string) => `Last updated ${time}`, // PROPOSED
  allRooms: 'All',
  filters: 'Filters',
  filtersSelected: (n: number) => `Filters, ${n} selected`,
  searchOfflineShort: 'Connect to search.', // PROPOSED
  list: 'Ideas',
  listFor: (room: string) => `Ideas for ${room}`,
  // A2 T-C02 (C-01 Chip selected, Bedroom): "Browse professionals for bedrooms"
  browseFor: (rooms: string) => `Browse professionals for ${rooms}`,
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
  // A2 T-E02: result lines from meta.result_count (C-03 Results frames)
  showingCount: (n: number) => (n === 1 ? 'Showing 1 idea' : `Showing ${n} ideas`),
  showingRoomCount: (n: number, room: string) =>
    `Showing ${n} ${room} ${n === 1 ? 'idea' : 'ideas'}`,
  showingForCount: (n: number, q: string) => `Showing ${n} ${n === 1 ? 'idea' : 'ideas'} for ${q}`,
  // PROPOSED (sheet frame "Filtered, no ideas")
  showingWith: (n: number) => `Showing ideas with ${n} ${n === 1 ? 'filter' : 'filters'}`,
  showIdeasUncounted: 'Show ideas',
  findArea: 'Find an area',
  closeFilters: 'Close',
  // C-03 focus page (recent searches PROPOSED in the sheet)
  recentTitle: 'Recent searches',
  removeRecent: (q: string) => `Remove ${q}`,
  clearRecent: 'Clear recent searches',
  searchFailed: "We couldn't search right now. Try again.", // PROPOSED
  clearSearch: 'Clear search',
  removeChip: (label: string) => `Remove ${label}`,
  noResultsTitle: (q: string) => `No ideas match '${q}' yet.`,
  noResultsBody:
    'We match the words professionals use to describe their work. Try fewer words, or a room or style.',
  // A2 (C-03 focus page eyebrows; the sheet groups stay "Room" and "Style")
  focusRooms: 'Rooms',
  focusStyles: 'Styles',
  // A2 T-E05 to T-E08, T-E11 (C-03 Search failed, Rate limited, Invalid filters cleared, Sheet)
  searchFailedTitle: "We couldn't search right now.",
  searchFailedBody: 'Try again.',
  rateLimited: 'Too many searches in a short time. Wait a minute and try again.',
  filtersCleared: "Some filters weren't valid and were cleared.",
  styleLimitWarn: 'You can choose up to 2 styles.',
  areaLimitWarn: 'You can choose up to 5 areas.',
  offlineTitle: "You're offline",
} as const;
