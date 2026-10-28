/**
 * WEB-PROFILE copy (P8), exact from tatva-public-web and tatva-trust-safety. Lines the sheets mark
 * PROPOSED are marked here too. The verified line and the check rows come from @tatva/core so
 * the app, P-11 and the web say the same thing (D-P8-76).
 */

export const PROFILE = {
  verified: 'Verified',
  /** First-open (D-FO-01): staging sample professionals are always labelled. */
  sample: 'Sample',
  sampleLong: 'Sample profile for testing. Not a real professional.',
  category: 'Category',
  worksIn: 'Works in',
  experience: 'Experience',
  years: (n: number) => `${n} ${n === 1 ? 'year' : 'years'}`,
  team: 'Team',
  teamOf: (n: number) => `Team of ${n}`,
  about: 'About',
  services: 'Services',
  work: 'Work',
  noWork: 'No work to show right now.',
  photos: (n: number) => `${n} ${n === 1 ? 'photo' : 'photos'}`,
  showAll: (n: number) => `Show all ${n} photos`,
  aiEdited: 'AI-edited',
  aiEditedLong: 'Edited or created with AI, as declared by the professional', // D-P8-42
  photoAlt: (i: number, n: number, title: string) => `Photo ${i} of ${n}, ${title}`,
  before: 'Before',
  after: 'After',
} as const;

export const VERIFIED = {
  title: 'What Tatva verified',
  limitTitle: "What this doesn't mean",
  limitLine: 'Verification is not a guarantee of work quality.', // counsel placeholder (QA-27)
  orderingTitle: 'How results are ordered',
  ordering:
    'In the app, the order of results follows a published rule. No one can pay to appear higher.', // D-P8-49
} as const;

export const ACTION = {
  contactTitle: 'Contact in the app',
  toMessage: (first: string) => `To message ${first}, open Tatva on your phone.`,
  open: 'Open in the app',
  desktop: 'Tatva is a phone app. Get it on your phone.', // PROPOSED
  copyLink: 'Copy link',
  copied: 'Link copied',
  brand: 'Tatva',
  /** The sheet says "message him"; the API carries no pronoun, so the line is neutral (D-P8-77). */
  barCaption: (first: string) => `See ${first}'s work and message them in the app`, // PROPOSED
  appStore: 'Download on the App Store',
  googlePlay: 'Get it on Google Play',
  getApp: 'Get the Tatva app',
} as const;

export const UNAVAILABLE = {
  title: "This professional isn't available on Tatva.",
  body: 'The profile may have been removed, or the link may be wrong.',
  website: 'Go to the Tatva website',
  projectTitle: 'This project is no longer available',
  projectBody: 'The professional may have hidden or removed it.',
  failedTitle: "We couldn't load this page", // PROPOSED
  failedBody: 'Try again in a moment.',
  retry: 'Try again',
} as const;

/** A first name for "To message {first}" (QA-13): the display name's first word. */
export function firstName(displayName: string): string {
  return displayName.trim().split(/\s+/)[0] ?? displayName;
}

/** "Interior Designer" to "ID", "Carpenter" to "Ca": the trade mark used when there is no cover. */
export function monogram(name: string): string {
  const words = name.split(/[\s/]+/).filter(Boolean);
  if (words.length >= 2) return `${words[0]![0]}${words[1]![0]}`.toUpperCase();
  const w = words[0] ?? '';
  return `${w.charAt(0).toUpperCase()}${w.charAt(1).toLowerCase()}`;
}
