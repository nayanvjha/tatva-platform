import { describe, expect, it, vi } from 'vitest';
import { createAutosave, DEBOUNCE_MS, MIN_GAP_MS, type Timers } from './autosave';

/** DS-010 task 4: debounce, minimum gap, one in flight, edits during a save, "Save now". */
function fakeTimers(): Timers & { advance: (ms: number) => Promise<void> } {
  let now = 0;
  let seq = 0;
  const due = new Map<number, { at: number; fn: () => void }>();
  return {
    now: () => now,
    setTimeout: (fn, ms) => {
      seq += 1;
      due.set(seq, { at: now + ms, fn });
      return seq;
    },
    clearTimeout: (t) => {
      due.delete(t as number);
    },
    advance: async (ms) => {
      const end = now + ms;
      for (;;) {
        const next = [...due.entries()].sort((a, b) => a[1].at - b[1].at)[0];
        if (!next || next[1].at > end) break;
        now = next[1].at;
        due.delete(next[0]);
        next[1].fn();
        await Promise.resolve();
        await Promise.resolve();
      }
      now = end;
      await Promise.resolve();
    },
  };
}

describe('autosave', () => {
  it('waits for the debounce after the last change', async () => {
    const t = fakeTimers();
    const save = vi.fn(() => Promise.resolve());
    const a = createAutosave(save, t);
    a.changed();
    await t.advance(DEBOUNCE_MS - 1);
    a.changed();
    await t.advance(DEBOUNCE_MS - 1);
    expect(save).not.toHaveBeenCalled();
    await t.advance(1);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it('keeps two autosaves at least the minimum gap apart', async () => {
    const t = fakeTimers();
    const save = vi.fn(() => Promise.resolve());
    const a = createAutosave(save, t);
    a.changed();
    await t.advance(DEBOUNCE_MS);
    expect(save).toHaveBeenCalledTimes(1);
    a.changed();
    await t.advance(DEBOUNCE_MS);
    expect(save).toHaveBeenCalledTimes(1);
    await t.advance(MIN_GAP_MS);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('runs one save at a time and saves edits made during it in the next round', async () => {
    const t = fakeTimers();
    let release: () => void = () => undefined;
    const save = vi.fn(
      () =>
        new Promise<void>((r) => {
          release = r;
        }),
    );
    const a = createAutosave(save, t, { minGapMs: 0 });
    a.saveNow();
    await t.advance(0);
    expect(a.inFlight()).toBe(true);
    a.changed();
    a.saveNow();
    await t.advance(10_000);
    expect(save).toHaveBeenCalledTimes(1);
    release();
    await t.advance(0);
    await t.advance(0);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('"Save now" skips the debounce and the gap; pause stops scheduling', async () => {
    const t = fakeTimers();
    const save = vi.fn(() => Promise.resolve());
    const a = createAutosave(save, t);
    a.changed();
    await t.advance(DEBOUNCE_MS);
    a.saveNow();
    await t.advance(0);
    expect(save).toHaveBeenCalledTimes(2);
    a.pause();
    a.changed();
    await t.advance(MIN_GAP_MS * 2);
    expect(save).toHaveBeenCalledTimes(2);
    a.resume();
    await t.advance(MIN_GAP_MS);
    expect(save).toHaveBeenCalledTimes(3);
  });
});
