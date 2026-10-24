import { useEffect, useRef } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

export interface PollingOptions {
  /** Run only while true (the screen is focused and has what it needs). */
  enabled: boolean;
  /** The interval between polls (MVP-D-014: 10 s in an open thread). */
  intervalMs: number;
  /** The longest wait after repeated failures (the interval doubles per failure up to this). */
  maxBackoffMs?: number;
}

/**
 * Polls `fn` while `enabled` and the app is in the foreground (MVP-D-014, P9.10-2): once at once,
 * then every `intervalMs`. It stops in the background and resumes with an immediate poll on the
 * way back. A poll never overlaps the previous one; failures back off by doubling the wait up to
 * `maxBackoffMs` and reset on the next success. `fn` may change between renders.
 */
export function usePolling(
  fn: () => Promise<unknown>,
  { enabled, intervalMs, maxBackoffMs = 60_000 }: PollingOptions,
): void {
  const fnRef = useRef(fn);
  useEffect(() => {
    fnRef.current = fn;
  });

  useEffect(() => {
    if (!enabled) return undefined;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let running = false;
    let stopped = false;
    let failures = 0;
    let foreground = AppState.currentState === 'active' || AppState.currentState === undefined;

    const schedule = () => {
      if (stopped || !foreground) return;
      const wait = failures === 0 ? intervalMs : Math.min(intervalMs * 2 ** failures, maxBackoffMs);
      timer = setTimeout(() => void tick(), wait);
    };

    const tick = async () => {
      timer = null;
      if (stopped || !foreground || running) return;
      running = true;
      try {
        await fnRef.current();
        failures = 0;
      } catch {
        failures += 1;
      } finally {
        running = false;
      }
      schedule();
    };

    const onChange = (state: AppStateStatus) => {
      const nowForeground = state === 'active';
      if (nowForeground === foreground) return;
      foreground = nowForeground;
      if (timer) clearTimeout(timer);
      timer = null;
      if (foreground) void tick();
    };
    const sub = AppState.addEventListener('change', onChange);
    void tick();

    return () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      sub.remove();
    };
  }, [enabled, intervalMs, maxBackoffMs]);
}
