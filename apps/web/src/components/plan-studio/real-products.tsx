'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { loadRealProducts, type RealProducts } from '@/lib/catalogue';

/**
 * BF-092 (DS-034, DS-036): the verified products for the picker and the words path, read once
 * per page load and only while furniture is on. The furnish choice ("Use real products where you
 * can" or "Use generic pieces only") is kept on this device; the default is generic pieces.
 */
export function useRealProducts(on: boolean): RealProducts {
  const [state, setState] = useState<RealProducts>({ state: 'loading' });
  useEffect(() => {
    if (!on) return;
    let live = true;
    void loadRealProducts().then((r) => {
      if (live) setState(r);
    });
    return () => {
      live = false;
    };
  }, [on]);
  return on ? state : { state: 'none' };
}

export type FurnishChoice = 'real' | 'generic';
export const FURNISH_CHOICE_KEY = 'tatva.plans.furnish-choice.v1';

function readChoice(): FurnishChoice {
  try {
    return typeof window !== 'undefined' &&
      window.localStorage.getItem(FURNISH_CHOICE_KEY) === 'real'
      ? 'real'
      : 'generic';
  } catch {
    return 'generic';
  }
}

const listeners = new Set<() => void>();
let memory: FurnishChoice | null = null;
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => {
    listeners.delete(l);
  };
};
const snapshot = (): FurnishChoice => memory ?? readChoice();

/** The furnish choice on this device (a small external store over local storage). */
export function useFurnishChoice(): [FurnishChoice, (c: FurnishChoice) => void] {
  const choice = useSyncExternalStore(subscribe, snapshot, () => 'generic' as const);
  const set = (c: FurnishChoice) => {
    memory = c;
    try {
      window.localStorage.setItem(FURNISH_CHOICE_KEY, c);
    } catch {
      /* storage blocked: the choice lasts for this visit only */
    }
    for (const l of listeners) l();
  };
  return [choice, set];
}

/** Tests: forget the in-memory choice. */
export function resetFurnishChoice(): void {
  memory = null;
}
