import { useEffect, useState } from 'react';

/** True once `ms` have passed. Skeletons appear after 300 ms so a fast load never flashes. */
export function useDelayedFlag(ms: number, active = true): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!active) return undefined;
    const t = setTimeout(() => setOn(true), ms);
    return () => {
      clearTimeout(t);
      setOn(false);
    };
  }, [ms, active]);
  return on;
}
