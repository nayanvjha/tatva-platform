// W0.07: what the real-API stack (stack.ts), the Playwright config and the real-API specs share.
import { tmpdir } from 'node:os';
import { join } from 'node:path';

/** The real API, on loopback only (never the stub on 4100). */
export const REAL_API = process.env.REAL_API_URL ?? 'http://127.0.0.1:4000';
/** Written by stack.ts once the database exists: the API address, the database URL, the log folder. */
export const STACK_FILE = join(tmpdir(), `tatva-real-api-${new URL(REAL_API).port}.json`);
/** The allow-listed test sign-in code (D-P0-01): no SMS is sent. Not a real code anywhere. */
export const TEST_CODE = '482915';
/** Allow-listed test numbers, one per flow and width, so no flow shares a member (at most 10). */
export const TEST_PHONES: readonly string[] = [
  '+919000070701',
  '+919000070702',
  '+919000070703',
  '+919000070704',
  '+919000070705',
  '+919000070706',
  '+919000070707',
  '+919000070708',
  '+919000070709',
  '+919000070710',
];
