'use client';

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
