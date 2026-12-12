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
 * AHS-P03.3 (`features.part_model`, web `PART_MODEL`): the read-only Checks section of a selected
 * piece that has a part spec. Read on the server by the page (registry default: on in local and
 * staging, off in production) and provided here; off, the section does not render.
 */
export const PartModelFlag = createContext(false);

export function usePartModelOn(): boolean {
  return useContext(PartModelFlag);
}

/**
 * AHS-P05.1 (`features.editor_3d`, web `EDITOR_3D`): the web 3D editor workspace around the 3D view.
 * Read on the server by the page (off in every environment unless set) and provided here; off,
 * Plan Studio's 3D view is exactly as before and the shell's code is never loaded.
 */
export const Editor3DFlag = createContext(false);

export function useEditor3dOn(): boolean {
  return useContext(Editor3DFlag);
}

/**
 * AHS-P05.10: `?view=3d` from the Tatva AI dashboard's "Open in 3D": the first plan the editor
 * opens starts in the 3D editor. Used once (`pending` turns false), and only while `editor_3d` is
 * on; without the switch the address part does nothing.
 */
export const Editor3DStart = createContext<{ pending: boolean }>({ pending: false });

export function useEditor3dStart(): { pending: boolean } {
  return useContext(Editor3DStart);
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
