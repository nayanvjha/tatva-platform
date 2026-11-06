/**
 * The chip set ST-03 builds up (Track C Part 4, D-TC-61): a pure reducer, so the app and its tests
 * share one rule. Chips keep the order they were added in; a chip appears once; the caps are the
 * search caps (`SEARCH_CAPS`), and an add past a cap leaves the set as it was. After a search answer
 * the server's interpreted chips replace the set (`from_interpreted`): the server is the truth.
 */
import { chipKey, SEARCH_CAPS, type ChipKind, type ChipRef } from './ideas-search';

export type ChipSetAction<T extends ChipRef> =
  | { type: 'add'; chip: T }
  | { type: 'remove'; chip: ChipRef }
  | { type: 'clear' }
  | { type: 'from_interpreted'; chips: readonly T[] };

/** The most chips of one kind a search keeps; tag kinds share the overall cap only. */
export function chipKindCap(kind: ChipKind): number {
  switch (kind) {
    case 'room':
      return SEARCH_CAPS.rooms;
    case 'style':
      return SEARCH_CAPS.styles;
    case 'trade':
      return SEARCH_CAPS.trades;
    case 'area':
      return SEARCH_CAPS.areas;
    default:
      return SEARCH_CAPS.chips;
  }
}

function fits<T extends ChipRef>(set: readonly T[], chip: ChipRef): boolean {
  if (set.length >= SEARCH_CAPS.chips) return false;
  return set.filter((c) => c.kind === chip.kind).length < chipKindCap(chip.kind);
}

export function chipSet<T extends ChipRef>(state: readonly T[], action: ChipSetAction<T>): T[] {
  switch (action.type) {
    case 'add': {
      const key = chipKey(action.chip);
      if (state.some((c) => chipKey(c) === key)) return [...state];
      return fits(state, action.chip) ? [...state, action.chip] : [...state];
    }
    case 'remove': {
      const key = chipKey(action.chip);
      return state.filter((c) => chipKey(c) !== key);
    }
    case 'clear':
      return [];
    case 'from_interpreted': {
      let out: T[] = [];
      for (const chip of action.chips) out = chipSet(out, { type: 'add', chip });
      return out;
    }
  }
}
