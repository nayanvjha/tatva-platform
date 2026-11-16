import type { VastuRule, VastuSourceRef, Zone } from '../types';
import { CANDIDATE_VASTU_RULES } from './candidate';

/**
 * BF-195 (SD-13 DECIDED as option A, 16 Nov 2026; D-BF-1950 to D-BF-1953): the BF-190 candidates
 * switched on as popular practice from dated guides, with classical disagreements as notes.
 *
 * The test a candidate passes (D-BF-1950):
 * 1. `verified` by BF-190;
 * 2. at least two dated popular sources (class D, dated 2021 or later) that agree, as listed in
 *    the rule's own sources (`datedPopularSources`);
 * 3. no dated popular source read by BF-190 that disagrees with the rule's main placement
 *    (`research/VASTU-KNOWLEDGE-BASE.md`, the topic's "Disagreements"). A source that accepts one
 *    more zone is a variant, not a disagreement; a source that puts the main placement elsewhere,
 *    or recommends a zone the rule advises against, is a disagreement.
 * A rule that fails stays off and is listed in `SD13_A_REVIEW` with the reason. A zone named by
 * only one dated source, or only by an older text, is taken out of the active rule's `direction`
 * (D-BF-1951). Where an older text disagrees with an active rule, the disagreement is a note
 * ("Some older texts say ..."), never a second rule (D-BF-1952). Every rule stays a preference.
 */

/** The tradition id of option A (BF-190's `tradition_id` on every candidate). */
export const SD13_A_TRADITION = 'sd13-a-popular-practice';

/** Older texts in the BF-190 source list (class A and B): never counted as popular sources. */
const OLDER_TEXT = /Brihat Samhita|Manasara|Vastu-Sastra \(Hindu Science of Architecture\)/;

/** The first year an edition line names, or null ("undated" lines have none of their own). */
function editionYear(edition: string): number | null {
  if (/^undated/i.test(edition.trim())) return null;
  const m = /\b(1[89]\d\d|20\d\d)\b/.exec(edition);
  return m ? Number(m[1]) : null;
}

/** A source that counts toward option A: a popular guide dated 2021 or later. */
export function isDatedPopularSource(s: VastuSourceRef): boolean {
  if (OLDER_TEXT.test(s.title)) return false;
  const y = editionYear(s.edition_or_year);
  return y !== null && y >= 2021;
}

/** The rule's sources that count toward option A. */
export function datedPopularSources(rule: Pick<VastuRule, 'sources'>): VastuSourceRef[] {
  return rule.sources.filter(isDatedPopularSource);
}

/** One BF-190 candidate as BF-195 reviewed it. */
export interface Sd13Review {
  id: string;
  on: boolean;
  /** Why it is on or off, in plain words (the record and `docs/plan-rules.md` repeat it). */
  reason: string;
  /** Zones kept when a zone had only one dated source or only an older text (D-BF-1951). */
  direction?: readonly Zone[];
  description?: string;
  recommendation?: string;
  interpretation?: string;
  homeowner_text?: { satisfied: string; not_satisfied: string };
  /** Older texts that disagree or add a point, as notes (D-BF-1952). */
  notes?: readonly string[];
}

/** The 45 BF-190 candidates in table order (the three default rules included). */
export const SD13_A_REVIEW: readonly Sd13Review[] = [
  {
    id: 'VR-SITE-01',
    on: false,
    reason: 'One dated popular source (Digit 2026); UltraTech is undated.',
  },
  {
    id: 'VR-SITE-02',
    on: true,
    reason: 'Two dated guides agree (L&T Realty 2025, The Goan 2021); the Brihat Samhita agrees.',
  },
  {
    id: 'VR-SITE-03',
    on: false,
    reason:
      'Sources disagree: UltraTech calls a south-west slope good, and the Brihat Samhita asks for level ground.',
  },
  { id: 'VR-SITE-04', on: false, reason: 'One dated popular source (The Goan 2021).' },
  { id: 'VR-SITE-05', on: false, reason: 'One dated popular source (The Goan 2021).' },
  {
    id: 'VR-ENT-01',
    on: true,
    reason:
      'Four dated guides agree (DesignCafe 2026, Livspace 2022, The Goan 2021, Houseyog 2026). Livspace also allows west: a variant.',
  },
  {
    id: 'VR-ENT-02',
    on: false,
    reason:
      'Sources disagree: Digit (2026) puts the west-side door on a different square (Varun pada), not the north-west end.',
  },
  {
    id: 'VR-ENT-03',
    on: false,
    reason:
      'Sources disagree: Digit (2026) puts the south-side door toward the west end, against L&T Realty, acchelp and Houseyog.',
  },
  {
    id: 'VR-ENT-04',
    on: true,
    reason: 'Three dated guides agree (L&T Realty 2025, Houseyog 2026, Digit 2026).',
  },
  { id: 'VR-ENT-05', on: false, reason: 'Not verified by BF-190 (no square model; texts differ).' },
  { id: 'VR-ENT-06', on: false, reason: 'One dated popular source (The Goan 2021).' },
  {
    id: 'VR-ROOM-01',
    on: true,
    reason:
      'Four dated guides agree (DesignCafe 2026, L&T Realty 2025, Houseyog 2026, The Goan 2021). DesignCafe and Digit also name the north-west, so it stays in.',
  },
  {
    id: 'VR-ROOM-02',
    on: true,
    reason:
      'Default rule. Four dated guides agree (DesignCafe 2026, Livspace 2022, Houseyog 2026, Interior Company 2026).',
    notes: [
      'The older texts Tatva read (Brihat Samhita, Manasara) give no direction for a main bedroom.',
    ],
  },
  {
    id: 'VR-ROOM-03',
    on: false,
    reason:
      'Sources disagree: DesignCafe and Interior Company say west or north-west, Livspace says south-west, Digit says north-east.',
  },
  {
    id: 'VR-ROOM-04',
    on: true,
    reason:
      'Two dated guides agree (Digit 2026, Interior Company 2026). Digit also allows west and south-east: a variant.',
  },
  {
    id: 'VR-ROOM-05',
    on: true,
    reason:
      'Default rule. Four dated guides agree on the south-east, three name the north-west as the alternative (DesignCafe 2026, Houseyog 2026, The Goan 2021).',
    notes: [
      'Some older texts place the kitchen in the north or north-east instead (Manasara, 1933 translation, chapter 36). The Brihat Samhita agrees with the south-east.',
    ],
  },
  {
    id: 'VR-ROOM-06',
    on: true,
    reason:
      'Two dated guides agree (L&T Realty 2025, Digit 2026). Livspace also avoids the north: a stricter variant.',
    notes: [
      'Some older texts place the kitchen in the north or north-east (Manasara, 1933 translation, chapter 36).',
    ],
  },
  {
    id: 'VR-ROOM-07',
    on: true,
    reason:
      'Default rule. Three dated guides agree on the north-east (DesignCafe 2026, L&T Realty 2025, Houseyog 2026). Only DesignCafe also names the east, so the east stays out.',
    direction: ['ne'],
    notes: [
      'Some older texts place the room for worship in the north-west instead (Manasara, 1933 translation, chapter 36). The Brihat Samhita agrees with the north-east.',
    ],
  },
  {
    id: 'VR-ROOM-08',
    on: true,
    reason: 'Three dated guides agree (L&T Realty 2025, Digit 2026, Interior Company 2025).',
  },
  {
    id: 'VR-ROOM-09',
    on: true,
    reason: 'Two dated guides agree (L&T Realty 2025, acchelp 2025); Shukla (1960) agrees.',
  },
  {
    id: 'VR-ROOM-10',
    on: false,
    reason: 'One dated popular source (Digit 2026), and the Manasara names other zones.',
  },
  {
    id: 'VR-ROOM-11',
    on: true,
    reason:
      'Four dated guides agree (Livspace 2022, L&T Realty 2025, Interior Company 2025, The Decor Journal 2021). Houseyog also accepts the east: a variant.',
  },
  {
    id: 'VR-ROOM-12',
    on: false,
    reason:
      'Sources disagree: The Decor Journal (2021) ranks the north-east as next best for a toilet, against the others.',
  },
  { id: 'VR-ROOM-13', on: false, reason: 'Not verified by BF-190 (one clear source).' },
  {
    id: 'VR-ROOM-14',
    on: true,
    reason:
      'Two dated guides agree on the south-west (Houseyog 2026, Digit 2026). The north-west came only from the Brihat Samhita, so it is a note, not a zone.',
    direction: ['sw'],
    recommendation: 'A store room or heavy storage is placed in the south-west.',
    interpretation:
      'Popular practice from dated guides (SD-13 option A). The Brihat Samhita puts the granary and treasury in the north-west; shown as a note.',
    notes: [
      'Some older texts put the granary and treasury in the north-west (Brihat Samhita, 1884 translation, verse 53.118).',
    ],
  },
  {
    id: 'VR-ROOM-15',
    on: true,
    reason: 'Three dated guides agree (Livspace 2022, DesignCafe 2025, Interior Company 2026).',
  },
  {
    id: 'VR-INT-01',
    on: true,
    reason: 'Three dated guides agree (L&T Realty 2025, acchelp 2025, Digit 2026).',
  },
  {
    id: 'VR-INT-02',
    on: true,
    reason:
      'Three dated guides agree (Livspace 2022, Digit 2026, Interior Company 2026); the Brihat Samhita agrees.',
    notes: [
      'Some older texts also advise against sleeping with the head toward the west (Brihat Samhita, 1884 translation, verse 53.124).',
    ],
  },
  {
    id: 'VR-INT-03',
    on: true,
    reason: 'Three dated guides agree (Interior Company 2026, DesignCafe 2025, Livspace 2022).',
  },
  {
    id: 'VR-INT-04',
    on: true,
    reason:
      'Three dated guides agree (L&T Realty 2025, acchelp 2025, Digit 2026); BF-190 found their positions compatible.',
  },
  {
    id: 'VR-INT-05',
    on: true,
    reason: 'Three dated guides agree (L&T Realty 2025, acchelp 2025, Houseyog 2026).',
  },
  {
    id: 'VR-INT-06',
    on: true,
    reason: 'Three dated guides agree (DesignCafe 2026, L&T Realty 2025, Digit 2026).',
  },
  {
    id: 'VR-INT-07',
    on: true,
    reason: 'Two dated guides agree (Houseyog 2026, The Goan 2021).',
  },
  {
    id: 'VR-INT-08',
    on: true,
    reason:
      'Two dated guides agree on the door (Digit 2026, Interior Company 2026). Only one dated guide names the beam, so the beam is a note from the Brihat Samhita.',
    description: 'Bed not facing the door',
    recommendation: 'Do not place the bed directly facing the door.',
    interpretation:
      'Popular practice from dated guides (SD-13 option A). The beam point has one dated guide and the Brihat Samhita, so it is shown as a note. Needs bed placement.',
    homeowner_text: {
      satisfied: 'The bed does not face the door.',
      not_satisfied: 'The bed faces the door.',
    },
    notes: [
      'Some older texts also advise against a bed under a beam (Brihat Samhita, 1884 translation, verse 53.124).',
    ],
  },
  {
    id: 'VR-WATER-01',
    on: false,
    reason: 'One dated popular source (Houseyog 2026); the Manasara also names other squares.',
  },
  {
    id: 'VR-WATER-02',
    on: true,
    reason:
      'Three dated guides agree on the south-west or west (Livspace 2022, Houseyog 2026, Digit 2026). Only Digit allows the south, so it stays out.',
    direction: ['sw', 'w'],
    interpretation:
      'Popular practice from dated guides (SD-13 option A). Livspace says west or south-west, Houseyog south-west, Digit west first. Digit alone also allows the south.',
  },
  {
    id: 'VR-WATER-03',
    on: true,
    reason: 'Two dated guides agree (Interior Company 2025, The Decor Journal 2021).',
  },
  {
    id: 'VR-WATER-04',
    on: true,
    reason: 'Two dated guides agree (The Decor Journal 2021, Interior Company 2025).',
  },
  {
    id: 'VR-WATER-05',
    on: false,
    reason: 'Not verified by BF-190 (one source gives the direction).',
  },
  {
    id: 'VR-STAIR-01',
    on: false,
    reason:
      'Sources disagree: Digit (2026) lists the south-east as best, and Casagrand (2024) names the south-east for east-facing homes.',
  },
  {
    id: 'VR-STAIR-02',
    on: true,
    reason: 'Three dated guides agree (Houseyog 2026, Casagrand 2024, L&T Realty 2026).',
  },
  {
    id: 'VR-STAIR-03',
    on: true,
    reason: 'Two dated guides agree on the clockwise turn (Casagrand 2024, L&T Realty 2026).',
  },
  {
    id: 'VR-OPEN-01',
    on: true,
    reason: 'Three dated guides agree (Houseyog 2026, L&T Realty 2025, The Goan 2021).',
  },
  {
    id: 'VR-OPEN-02',
    on: true,
    reason: 'Three dated guides agree (L&T Realty 2025, Houseyog 2026, acchelp 2025).',
  },
  {
    id: 'VR-OPEN-03',
    on: true,
    reason:
      'Three dated guides agree (L&T Realty 2025, Digit 2026, L&T Realty 2026); the Brihat Samhita and Manasara agree.',
  },
];

/** The review row of a candidate id, or undefined. */
export function sd13aReview(id: string): Sd13Review | undefined {
  return SD13_A_REVIEW.find((r) => r.id === id);
}

/** A candidate with the option A review applied (direction, words and notes). */
export function applySd13aReview(c: VastuRule, r: Sd13Review): VastuRule {
  return {
    ...c,
    ...(r.direction ? { direction: r.direction } : {}),
    ...(r.description ? { description: r.description } : {}),
    ...(r.recommendation ? { recommendation: r.recommendation } : {}),
    ...(r.interpretation ? { interpretation: r.interpretation } : {}),
    ...(r.homeowner_text ? { homeowner_text: { ...c.homeowner_text, ...r.homeowner_text } } : {}),
    ...(r.notes ? { notes: r.notes } : {}),
  };
}

/**
 * The candidates option A switches on, reviewed (the three default ids included; `rules/index.ts`
 * keeps the default rules' own objects for those ids). Table order.
 */
export const SD13_A_RULES: readonly VastuRule[] = CANDIDATE_VASTU_RULES.flatMap((c) => {
  const r = sd13aReview(c.id);
  return r?.on && c.verified ? [applySd13aReview(c, r)] : [];
});
