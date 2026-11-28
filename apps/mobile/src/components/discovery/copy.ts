/**
 * Discovery copy (P8), exact from the main sheets (tatva-discover, tatva-professional-profile,
 * tatva-trust-safety). Lines the sheets mark PROPOSED are marked here too.
 */

export const ANYWHERE = 'Anywhere in Gurugram';

export const AREA_SHEET = {
  title: 'Choose an area', // PROPOSED
  noSavedArea: 'This changes what you see now. To set your home area, go to Account.', // PROPOSED
  search: 'Search areas', // PROPOSED
  noMatch: (q: string) => `No Gurugram area matches '${q}'.`,
  noMatchHelp: 'Check the spelling.',
  failed: "We couldn't load the list of areas.",
  failedHelp: 'Try again.',
  retry: 'Try again',
} as const;

export const ORDERING = {
  title: 'How results are ordered',
  missing: "We couldn't load this explanation. Close this and try again.", // PROPOSED
  close: 'Close',
} as const;

export const TRADES = {
  showAll: 'Show all trades', // PROPOSED
  showFewer: 'Show fewer trades', // PROPOSED
} as const;

export const FILTERS = {
  title: 'Filters',
  clearAll: 'Clear all',
  trade: 'Trade',
  area: 'Area',
  areaLimit: 'Choose up to 5.', // PROPOSED
  showAllAreas: 'Show all areas', // PROPOSED
  experience: 'Experience',
  any: 'Any',
  years: (n: 3 | 5 | 10) => `${n}+ years`,
  show: (n: number) => `Show ${n} ${n === 1 ? 'professional' : 'professionals'}`,
  counting: 'Show professionals',
  countFailed: 'Show results',
  none: 'No matches',
  /** Names the choices to loosen (H-31 "Filter sheet, zero with advice"). */
  zeroAdvice: (f: {
    categoryId: string | null;
    localityIds: readonly string[];
    minYears: number | null;
  }) => {
    const ways = [
      f.minYears ? 'removing Experience' : null,
      f.localityIds.length > 0 ? 'choosing Anywhere in Gurugram' : null,
      f.categoryId && !f.minYears && f.localityIds.length === 0 ? 'choosing another trade' : null,
    ].filter(Boolean);
    return `No verified professionals match all of these.${ways.length ? ` Try ${ways.join(' or ')}.` : ''}`;
  },
  offline: 'Search needs a connection.',
} as const;

export const CONTACT = {
  never: (first: string) => `Tatva never shares phone numbers. Message ${first} here to start.`,
  message: (first: string) => `Message ${first}`,
  offline: (first: string) => `Connect to contact ${first}.`,
  restricted: "Your account is restricted, so you can't send messages right now.", // PROPOSED
} as const;

export const FACTS = {
  title: 'What Tatva checked',
  intro: (first: string, month: string) =>
    `Our team checked these before ${first}'s profile appeared on Tatva. Verified ${month}.`, // PROPOSED
  limitEyebrow: "What verification doesn't mean",
  limitBody:
    "We check who someone is and that their business is real. We don't inspect or guarantee the quality of their work. Look at their projects and ask questions before you hire.",
  limitLine: 'Verification is not a guarantee of work quality.', // counsel placeholder (QA-27)
  ordering: 'Everyone you see on Tatva is verified. No one pays to appear higher.',
  orderingLink: 'How results are ordered',
  howItWorks: 'How verification works',
  close: 'Close',
  failed: "We couldn't load what was checked. Close this and try again.", // PROPOSED
  rowLabel: 'Verified by Tatva. See what was checked',
} as const;

export const PAIR = { before: 'Before', after: 'After' } as const;

/** "Interior Designer" to "ID", "Carpenter" to "Ca", "Civil/Site" to "CS" (the sheet's marks). */
export function monogram(name: string): string {
  const words = name.split(/[\s/]+/).filter(Boolean);
  if (words.length >= 2) return `${words[0]![0]}${words[1]![0]}`.toUpperCase();
  const w = words[0] ?? '';
  return `${w.charAt(0).toUpperCase()}${w.charAt(1).toLowerCase()}`;
}

/** A first name for "Message {first name}" (QA-13): the display name's first word. */
export function firstName(displayName: string): string {
  return displayName.trim().split(/\s+/)[0] ?? displayName;
}

/** "Sector 56", "Sector 56, DLF Phase 2", "Sector 56, DLF Phase 2 +3" (DISCOVERY-007). */
export function shortList(names: readonly string[], max = 2): string {
  const shown = names.slice(0, max).join(', ');
  return names.length > max ? `${shown} +${names.length - max}` : shown;
}

/** "Usually replies in 3 hours" only when the server sends a median (DISCOVERY-007). */
export function repliesIn(seconds: number | null): string | null {
  if (seconds === null) return null;
  const minutes = Math.max(1, Math.round(seconds / 60));
  if (minutes < 60) return `Usually replies in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `Usually replies in ${hours} ${hours === 1 ? 'hour' : 'hours'}`;
  const days = Math.round(hours / 24);
  return `Usually replies in ${days} ${days === 1 ? 'day' : 'days'}`;
}

/** H-30 Discover (tatva-discover). */
export const DISCOVER = {
  title: 'Discover',
  search: 'Search professionals',
  /** H-30: the 44 filter IconButton beside the search field (discover sheet). */
  filters: 'Filters',
  heading: (area: string | null) => `Verified professionals in ${area ?? 'Gurugram'}`,
  loading: 'Loading professionals',
  loadMore: 'Load more',
  loadingMore: 'Loading',
  moreFailed: "We couldn't load more. Try again.", // PROPOSED
  verifiedOnly: 'Only verified professionals appear on Tatva.',
  ordering: 'How results are ordered',
  seenBoth: (area: string) => `You've seen both verified professionals in ${area}.`, // PROPOSED
  showAllGurugram: 'Show all of Gurugram',
  zeroTrade: (trade: string, area: string | null) =>
    `No verified ${trade} professionals in ${area ?? 'Gurugram'} yet.`,
  related: 'Related trades:',
  searchAll: (n: number) => `Search all of Gurugram (${n})`,
  clearFilters: 'Clear filters',
  emptyArea: (area: string) => `We're verifying professionals in ${area}.`,
  emptyAreaBody: 'Nobody in this area has finished verification yet.', // PROPOSED
  refreshFailed: "We couldn't refresh results.",
  refreshFailedBody: 'Showing what we last loaded.',
  loadFailed: "We couldn't load professionals.", // PROPOSED
  loadFailedBody: 'Check your connection and try again.',
  retry: 'Try again',
  invalid: "Some filters weren't valid and were cleared.",
  waitCaption: (s: number) => `You can search again in ${s} ${s === 1 ? 'second' : 'seconds'}.`, // PROPOSED
  waitBanner: (s: number) =>
    `You're searching very quickly. Please wait ${s} ${s === 1 ? 'second' : 'seconds'} and try again.`,
  offline: 'Search needs a connection.',
  lastUpdated: (time: string) => `Last updated ${time}`,
} as const;

/** H-31 results and the search field (tatva-discover). */
export const RESULTS = {
  label: 'Search professionals',
  placeholder: 'Search by name, business, trade or service',
  byTrade: 'Search by trade', // PROPOSED
  short: 'Type at least 2 characters.', // PROPOSED
  tooLong: 'Searches can be up to 80 characters.', // PROPOSED
  digits: 'Search by name, trade or service',
  count: (n: number) => `${n} verified ${n === 1 ? 'professional' : 'professionals'}`,
  loading: 'Loading results',
  noText: (q: string) => `No professionals match '${q}'.`,
  noTextHelp: "Check the spelling or search by trade, like 'carpenter' or 'false ceiling'.",
  noFilters: 'No verified professionals match all of this.',
  clearAllFilters: 'Clear all filters',
  clearAll: 'Clear all',
  failed: "We couldn't run this search.", // PROPOSED
  failedBody: 'Check your connection and try again.',
  keptFailed: "We couldn't refresh results. Try again.",
  seenOne: "You've seen the 1 verified professional.", // PROPOSED
  seenAll: (n: number) => `You've seen all ${n} verified professionals.`, // PROPOSED
  years: (n: number) => `${n}+ years`,
} as const;

/** H-32 profile (tatva-professional-profile, tatva-global-states). */
export const PROFILE = {
  loading: 'Loading the profile',
  share: 'Share profile',
  back: 'Back',
  worksIn: (names: string) => `Works in ${names}`,
  andMore: (n: number) => `and ${n} more`, // PROPOSED
  areasTitle: 'Works in', // PROPOSED
  years: (n: number) => `${n} ${n === 1 ? 'year' : 'years'} of experience`,
  team: (n: number) => `Team of ${n}`,
  work: 'Work',
  noWork: (first: string) => `${first} hasn't published any projects right now.`,
  showAllProjects: (n: number) => `Show all ${n} projects`, // PROPOSED
  photos: (n: number) => `${n} ${n === 1 ? 'photo' : 'photos'}`,
  aiShort: 'Edited or created with AI',
  about: 'About',
  readMore: 'Read more', // PROPOSED
  services: 'Services',
  failed: "We couldn't load this profile",
  failedBody: 'Check your connection and try again.',
  goneTitle: 'This professional is no longer available',
  goneBody: 'You can find other verified professionals in Discover.', // PROPOSED
  backToDiscover: 'Back to Discover',
  ownTitle: 'This is how homeowners see your profile', // PROPOSED
  editProfile: 'Edit profile',
  messagingSoon: 'Messaging opens in the next update.', // PROPOSED (D-P8-34)
  signInContext: (first: string) => `Sign in to message ${first}`,
  switchTitle: 'Switch to your homeowner profile', // PROPOSED
  switchBody: 'Switch to your homeowner profile to send enquiries.',
  switchRole: 'Switch role',
  addTitle: 'Add a homeowner profile', // PROPOSED
  addBody: "You don't have a homeowner profile yet. Add one to switch.",
  addAction: 'Add a homeowner profile',
  notNow: 'Not now',
  howItWorksOffline: 'Connect to open this page.', // PROPOSED
} as const;

/** H-34 project (tatva-professional-profile). */
export const PROJECT = {
  loading: 'Loading the project',
  share: 'Share project',
  aiLong: 'Edited or created with AI, as declared by the professional', // D-P8-42
  photoFailed: "This photo didn't load. Tap to try again.",
  photoOffline: 'Connect to load this photo.',
  failed: "We couldn't load this project",
  failedBody: 'Check your connection and try again.',
  goneTitle: 'This project is no longer available',
  goneBody: 'The professional may have hidden or removed it.',
  seeProfile: (first: string) => `See ${first}'s profile`,
  strip: (name: string, trade: string) => `${name}, ${trade}, verified. View profile`,
  viewProfile: 'View profile',
  photoAlt: (n: number, total: number, title: string) => `Photo ${n} of ${total}, ${title}`,
} as const;

/** H-10 basic face (prompt 07.1; tatva-home-navigation shared parts). */
export const HOME = {
  hello: (first: string | null) => (first ? `Hello, ${first}` : 'Hello'),
  welcome: (first: string | null) => (first ? `Welcome to Tatva, ${first}.` : 'Welcome to Tatva.'), // PROPOSED
  line: 'Find a verified professional for your home in Gurugram.',
  /** With Canvas on and Shop not built (70.1 purpose line without "materials"). */
  lineIdeas: 'Find verified professionals and ideas for your home in Gurugram.', // PROPOSED
  tilesLabel: 'Explore Tatva',
  /** Door copy from the kit (FT, tatva-components-commerce). */
  tiles: {
    professionals: {
      title: 'Professionals',
      body: 'Architects, designers and trades, checked by our team before they appear.',
    },
    canvas: {
      title: 'Canvas',
      body: 'Real rooms by verified professionals. Save what you love to a board.',
    },
    ai: {
      title: 'Design with Tatva AI',
      body: 'Photograph your room and explore concepts to discuss with a professional.',
    },
  },
  /** The Design with AI band's line when AI cannot run now (H-10 "Tatva AI unavailable", D-A1-05). */
  aiUnavailable: 'Not available right now.',
  /** EC-003 (spec 7.5): AI is on for testing but no real provider is set up yet. */
  aiNotSetUp: 'Not set up yet in this test version.',
  /** Only with a real `remaining` 0 and `reset_at` from GET /ai/status (OD-08: never invented). */
  aiLimit: (date: string) => `You've used this month's designs. They renew on ${date}.`,
  aiOffline: 'Needs a connection.',
  welcomeLine: 'Here are verified professionals who work in Gurugram.', // PROPOSED
  search: 'Search by name, trade or service',
  searchLabel: 'Search professionals',
  areaTitle: 'Where is your home?', // PROPOSED
  areaBody: 'Tell us your area to see professionals who work there first.', // PROPOSED
  areaAction: 'Choose your area', // PROPOSED
  trades: 'Trades',
  near: (locality: string) => `Verified professionals near ${locality}`,
  inGurugram: 'Verified professionals in Gurugram',
  reason: 'They work in your area.', // PROPOSED
  seeAll: 'See all',
  empty: (locality: string) => `We're still verifying professionals near ${locality}.`,
  seeAllGurugram: 'See all of Gurugram',
  failed: "We couldn't load professionals near you",
  failedBody: 'You can still search for professionals.',
  retry: 'Try again',
  loading: 'Loading professionals near you',
  howTitle: 'How Tatva works',
  how: [
    'Our team checks every professional before they appear.', // PROPOSED
    'See their real work, then message them on Tatva.', // PROPOSED
  ],
  howLink: 'How verification works',
} as const;
