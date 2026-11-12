import { beforeEach } from 'vitest';

/**
 * CI fix (12 Nov 2026): several files here run 25 to 45 s of synchronous work in a row (tb9,
 * tb8, the benchmark). Between tests the runner only awaits promises (microtasks), so the worker
 * never reaches the event loop's I/O phase and cannot read the main process's replies to
 * `onTaskUpdate`. When it finally does, the 60 s RPC timer fires first and Vitest reports an
 * unhandled "Timeout calling onTaskUpdate" although every test passed (GitHub run 43238297186,
 * twice). One macrotask turn before each test lets the replies in. Cost: well under 1 ms a test.
 */
beforeEach(() => new Promise<void>((resolve) => setImmediate(resolve)));
