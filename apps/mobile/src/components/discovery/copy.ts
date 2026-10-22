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
