/**
 * BF-011: sizes for the Simple mode, in homeowner words (D-BF-0113). They follow the person:
 * feet and inches by default, as SD-29 recommends (not yet decided), and metres with one decimal
 * for a metric plan. Never millimetres. Canvas labels move to these helpers in BF-060; until then
 * a metric plan may still show millimetres on the canvas.
 *
 * BF-070: the helpers now live in the engine (`@tatva/design`, `plan/display-units.ts`) so the
 * design context and the screens format sizes the same way; this file re-exports them.
 */
export { feetInches, metres, roomSize, simpleUnits, type SimpleUnits } from '@tatva/design';
