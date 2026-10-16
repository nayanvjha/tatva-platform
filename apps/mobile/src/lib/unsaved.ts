import { useEffect } from 'react';

/**
 * Screens holding unsaved input register here so a role switch (A-07) can ask first: "Discard
 * your changes and switch?". The body names what would be lost, for example "The name you typed
 * hasn't been saved."
 */
const dirty = new Map<symbol, string>();

export function useUnsavedChanges(isDirty: boolean, body: string): void {
  useEffect(() => {
    if (!isDirty) return;
    const key = Symbol('unsaved');
    dirty.set(key, body);
    return () => {
      dirty.delete(key);
    };
  }, [isDirty, body]);
}

/** The first registered body, or null when nothing is unsaved. */
export function unsavedChanges(): string | null {
  const first = dirty.values().next();
  return first.done ? null : first.value;
}
