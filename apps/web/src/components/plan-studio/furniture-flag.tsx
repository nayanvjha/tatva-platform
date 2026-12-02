'use client';

import { PLACEMENT_OFF, type PlacementConfig } from '@tatva/design';
import { createContext, useContext } from 'react';

/**
 * BF-090 (D-BF-0902): `PLAN_STUDIO_FURNITURE=on`, read on the server by the page and passed down
 * as a prop to `PlanStudio`, which provides it here. Off (the default, and on staging while SD-28
 * is open), no furniture control renders in any mode: no picker, no "Add furniture", no furniture
 * drawing in 2D or 3D, no furniture panel in the inspector.
 */
export const FurnitureFlag = createContext(false);

export function useFurnitureOn(): boolean {
  return useContext(FurnitureFlag);
}

/**
 * IE-M1c/d/e: the placement rules from `PLAN_STUDIO_PLACEMENT` (a comma list of `clearance`,
 * `free_standing`, `bathroom_set`), read on the server by the page and passed down like the
 * furniture switch. All off unless named, so the browser cannot turn a rule on by itself. Every
 * furniture path reads it here: the picker, words, "Furnish the room" and the selected-thing card.
 */
export const PlacementFlag = createContext<PlacementConfig>(PLACEMENT_OFF);

export function useFurniturePlacement(): PlacementConfig {
  return useContext(PlacementFlag);
}
