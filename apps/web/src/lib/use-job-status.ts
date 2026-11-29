'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  nextPollDelay,
  POLL_MAX_FAILURES,
  POLL_STALL_MS,
} from '@/components/ai-workspace/workspace-model';

/**
 * G-12 task 2 (TD-11): one job-status hook for the web, used by the Studio's edit and image runs.
 * It keeps the workspace poller's rules (`workspace-model.ts`): first read after 2 s, doubling to a
 * 15 s ceiling; five failures in a row stop it ("failed", with Try again); a job whose answer has
 * not changed for 10 minutes stops ("stalled", with Refresh), never shown as finished. The project
 * page keeps its own poller (the existing rule: one poller per open project); this hook polls one
 * job and stops at its terminal state.
 */
export type JobPoll<T> =
  | { kind: 'idle' }
  | { kind: 'polling'; data: T | null }
  | { kind: 'done'; data: T }
  | { kind: 'failed' }
  | { kind: 'stalled'; data: T | null };

export interface JobStatusOptions<T> {
  /** Reads the job once; `null` means a failed read. */
  read: () => Promise<T | null>;
  /** Whether the job has reached a final state. */
  terminal: (data: T) => boolean;
  /** A short signature of the answer; unchanged for POLL_STALL_MS means stalled. */
  signature?: (data: T) => string;
  /** Injected in tests. */
  now?: () => number;
  schedule?: (fn: () => void, ms: number) => unknown;
  cancel?: (handle: unknown) => void;
}

/** The pure step behind the hook (tested without React). */
export function pollStep<T>(
  state: { delay: number | null; failures: number; signature: string | null; since: number },
  answer: T | null,
  o: Pick<JobStatusOptions<T>, 'terminal' | 'signature'>,
  now: number,
): {
  next: JobPoll<T>;
  delay: number | null;
  failures: number;
  signature: string | null;
  since: number;
} {
  if (answer === null) {
    const failures = state.failures + 1;
    if (failures >= POLL_MAX_FAILURES)
      return {
        next: { kind: 'failed' },
        delay: null,
        failures,
        signature: state.signature,
        since: state.since,
      };
    return {
      next: { kind: 'polling', data: null },
      delay: nextPollDelay(state.delay),
      failures,
      signature: state.signature,
      since: state.since,
    };
  }
  if (o.terminal(answer))
    return {
      next: { kind: 'done', data: answer },
      delay: null,
      failures: 0,
      signature: null,
      since: now,
    };
  const sig = o.signature ? o.signature(answer) : JSON.stringify(answer);
  const since = sig === state.signature ? state.since : now;
  if (now - since >= POLL_STALL_MS)
    return {
      next: { kind: 'stalled', data: answer },
      delay: null,
      failures: 0,
      signature: sig,
      since,
    };
  return {
    next: { kind: 'polling', data: answer },
    delay: nextPollDelay(state.delay),
    failures: 0,
    signature: sig,
    since,
  };
}

export function useJobStatus<T>(o: JobStatusOptions<T>): {
  poll: JobPoll<T>;
  start: () => void;
  stop: () => void;
} {
  const [poll, setPoll] = useState<JobPoll<T>>({ kind: 'idle' });
  const opts = useRef(o);
  useEffect(() => {
    opts.current = o;
  });
  const handle = useRef<unknown>(null);
  const state = useRef({
    delay: null as number | null,
    failures: 0,
    signature: null as string | null,
    since: 0,
  });
  const tickRef = useRef<() => Promise<void>>(() => Promise.resolve());

  const stop = useCallback(() => {
    const cancel =
      opts.current.cancel ?? ((h: unknown) => clearTimeout(h as ReturnType<typeof setTimeout>));
    if (handle.current !== null) cancel(handle.current);
    handle.current = null;
  }, []);

  useEffect(() => {
    tickRef.current = async () => {
      const o2 = opts.current;
      const now = (o2.now ?? Date.now)();
      const step = pollStep(state.current, await o2.read(), o2, now);
      state.current = {
        delay: step.delay,
        failures: step.failures,
        signature: step.signature,
        since: step.since,
      };
      setPoll(step.next);
      if (step.delay !== null) {
        const schedule = o2.schedule ?? ((fn: () => void, ms: number) => setTimeout(fn, ms));
        handle.current = schedule(() => void tickRef.current(), step.delay);
      }
    };
  }, []);

  const start = useCallback(() => {
    stop();
    state.current = {
      delay: null,
      failures: 0,
      signature: null,
      since: (opts.current.now ?? Date.now)(),
    };
    setPoll({ kind: 'polling', data: null });
    void tickRef.current();
  }, [stop]);

  useEffect(() => stop, [stop]);
  return { poll, start, stop };
}
