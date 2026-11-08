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
export function itKnownBug(bug: KnownBugId, name: string, fn: () => void, timeout?: number): void {
  const title = `${name} [known ${bug}: ${KNOWN_BUGS[bug]}; see records/DS-016/bugs-for-DS-014.md]`;
  (STRICT ? it : it.fails)(title, fn, timeout);
}
