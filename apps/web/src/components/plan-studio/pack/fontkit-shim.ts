/**
 * BF-196 item 4 (D-BF-1963, REVIEW): `@pdf-lib/fontkit` 1.1.1 shapes Devanagari through a state
 * machine that its build compiled with `regeneratorRuntime` (Babel's generator helper) and never
 * bundled, so laying out Hindi throws "regeneratorRuntime is not defined". The one generator it uses
 * (`StateMachine.match`) needs only `mark`, `wrap` and `_context.stop()`, so this small stand-in
 * is installed on `globalThis` before a Devanagari font is used. It is never installed over a real
 * runtime that is already there.
 */
interface Context {
  prev: number;
  next: number | string;
  done: boolean;
  stop: () => undefined;
}

type Inner = (context: Context) => unknown;

export const FONTKIT_GENERATOR_SHIM = {
  mark<T>(fn: T): T {
    return fn;
  },
  wrap(inner: Inner): IterableIterator<unknown> {
    const context: Context = {
      prev: 0,
      next: 0,
      done: false,
      stop() {
        context.done = true;
        return undefined;
      },
    };
    const iterator: IterableIterator<unknown> = {
      next() {
        if (context.done) return { value: undefined, done: true };
        const value = inner(context);
        return context.done ? { value: undefined, done: true } : { value, done: false };
      },
      [Symbol.iterator]() {
        return iterator;
      },
    };
    return iterator;
  },
};

export function installFontkitShim(): void {
  const g = globalThis as { regeneratorRuntime?: unknown };
  if (g.regeneratorRuntime === undefined) g.regeneratorRuntime = FONTKIT_GENERATOR_SHIM;
}
