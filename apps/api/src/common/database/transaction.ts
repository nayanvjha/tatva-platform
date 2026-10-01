import type { Database } from '@tatva/db';

/** A Drizzle transaction handle. Business writes, their audit row and idempotency key share one. */
export type Tx = Parameters<Parameters<Database['transaction']>[0]>[0];
