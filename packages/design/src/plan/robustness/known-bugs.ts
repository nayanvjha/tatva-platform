import { it } from 'vitest';

/**
 * Engine bugs the robustness suite found but may not fix (DS-016 ran beside DS-014, which owns
 * `analyse.ts`, `commands.ts`, `validate.ts` and `robust.ts`). Each is written up in
 * `TATVA-DOCS/32-AI-DESIGN-STUDIO/IMPLEMENTATION-PROMPTS/records/DS-016/bugs-for-DS-014.md`.
 *
 * A test that shows a known bug is declared with `itKnownBug`. In the default run it is Vitest's
 * `it.fails`: it passes while the bug is there and turns red as soon as the bug is fixed, so the
 * fixer must come here and switch it back to a plain `it` (nothing is skipped silently). With
 * `PLAN_KNOWN_BUGS=strict` (the `test:known-bugs` script) every such test runs as a plain `it`, so
 * the failures and their messages show in full.
 */
export const KNOWN_BUGS = {
  'BUG-01': 'Overlapping openings: which pairs are reported depends on the openings array order',
  'BUG-02': 'Walls lying on top of each other get different cuts, leaving two pieces on one span',
  'BUG-03': 'Two labels in one closed area: the array order decides which one gets the area',
  'BUG-04':
    'Walls within a few millimetres of each other give sliver faces that come and go when the plan is moved',
  'BUG-05': 'A junction 2 to 4 mm from a corner is merged on one wall but not in the vertex index',
  'BUG-06':
    'Commands accept positions beyond the 200 m sheet and return a plan the contract refuses',
} as const;

export type KnownBugId = keyof typeof KNOWN_BUGS;

const STRICT = process.env.PLAN_KNOWN_BUGS === 'strict';

/** A test that fails because of a listed bug (see the note above). */
/**
 * Bugs DS-014 fixed (D-DS-117, regression tests in `ds016-bugs.test.ts`): their tests run as
 * ordinary tests and must pass; any bug not listed here stays an expected failure.
 * BUG-04: its corpus counterexample passes since the BUG-02 and BUG-05 piece split (the faces no
 * longer change when the plan moves). Faces of a few mm² can still exist where walls lie within
 * millimetres of each other (the BUG-05 plan keeps a 3 mm² one); a long fuzz hunt has not been
 * re-run, so a property-level BUG-04 failure may still turn up.
 */
export const FIXED_BUGS: ReadonlySet<KnownBugId> = new Set<KnownBugId>([
  'BUG-01',
  'BUG-02',
  'BUG-03',
  'BUG-04',
  'BUG-05',
  'BUG-06',
]);

export function itKnownBug(bug: KnownBugId, name: string, fn: () => void, timeout?: number): void {
  if (FIXED_BUGS.has(bug)) {
    it(`${name} [${bug} fixed in DS-014]`, fn, timeout);
    return;
  }
  const title = `${name} [known ${bug}: ${KNOWN_BUGS[bug]}; see records/DS-016/bugs-for-DS-014.md]`;
  (STRICT ? it : it.fails)(title, fn, timeout);
}
