import { CANDIDATE_VASTU_RULES } from './candidate';
import { sd13aReview } from './sd13-a';
import type { VastuRule, Zone } from '../types';
import { VASTU_NO_DIRECTION_TEXT } from '../words';

/**
 * BF-191 default Vastu rules (D-BF-1911): the three preferences that are active today
 * (PL-VASTU-01 to 03), as `VastuRule` objects with the BF-190 ids (D-BF-1907). Only these three are
 * active while SD-13 is open.
 *
 * Each keeps the zone the preference has always used (kitchen south-east, master bedroom
 * south-west, pooja north-east). The BF-190 rows also list an alternative zone (north-west for the
 * kitchen, east for the pooja room); those alternatives are new content and wait on SD-13 with the
 * other candidates, so the active result for a saved plan does not change. The sources,
 * recommendation and interpretation are the BF-190 rows', which read the same guides as the
 * existing registry entries (`designcafe-vastu-2026`, `livspace-vastu-2022`).
 *
 * BF-195 (SD-13 DECIDED as option A, D-BF-1951): the kitchen also matches in the north-west, the
 * alternative three dated guides name; the pooja room stays north-east only (one dated guide names
 * the east). Each default carries its option A notes (older texts that differ).
 */

/** The tradition the three default rules belong to (the existing source id). */
export const DEFAULT_VASTU_TRADITION = 'vastu-popular-practice';

/** Old preference ids to the BF-190 ids. Saved briefs that hold `PL-VASTU-nn` read correctly. */
export const LEGACY_VASTU_IDS: Readonly<Record<string, string>> = {
  'PL-VASTU-01': 'VR-ROOM-05',
  'PL-VASTU-02': 'VR-ROOM-02',
  'PL-VASTU-03': 'VR-ROOM-07',
};

/** The BF-190 id to the old preference id (for v1 findings and the catalogue). */
export const VASTU_ID_TO_LEGACY: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(LEGACY_VASTU_IDS).map(([a, b]) => [b, a]),
);

function fromCandidate(
  id: string,
  direction: readonly Zone[],
  text: { satisfied: string; not_satisfied: string },
  description?: string,
): VastuRule {
  const c = CANDIDATE_VASTU_RULES.find((r) => r.id === id);
  if (!c) throw new Error(`BF-190 rule ${id} is missing`);
  const notes = sd13aReview(id)?.notes;
  return {
    ...c,
    direction,
    tradition_id: DEFAULT_VASTU_TRADITION,
    exceptions: [],
    homeowner_text: { ...text, not_evaluated: VASTU_NO_DIRECTION_TEXT },
    ...(notes ? { notes } : {}),
    ...(description ? { description } : {}),
  };
}

export const DEFAULT_VASTU_RULES: readonly VastuRule[] = [
  fromCandidate(
    'VR-ROOM-05',
    ['se', 'nw'],
    {
      satisfied: 'Your kitchen is in the south-east or the north-west, as guides recommend.',
      not_satisfied:
        'Your kitchen is not in the south-east or the north-west, which guides recommend.',
    },
    'Kitchen in the south-east or north-west',
  ),
  fromCandidate('VR-ROOM-02', ['sw'], {
    satisfied: 'Your master bedroom is in the south-west, as guides recommend.',
    not_satisfied: 'Your master bedroom is not in the south-west, which guides recommend.',
  }),
  fromCandidate('VR-ROOM-07', ['ne'], {
    satisfied: 'Your pooja room is in the north-east, as guides recommend.',
    not_satisfied: 'Your pooja room is not in the north-east, which guides recommend.',
  }),
];

/** A rule id from a brief as the engine id: legacy ids mapped, others unchanged. */
export function canonicalVastuId(id: string): string {
  return LEGACY_VASTU_IDS[id] ?? id;
}
