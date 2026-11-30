// W0.07: a read-only window on the real-API run's temporary database, so each flow can check what
// was stored, not only the screen. Uses the postgres client the db package already depends on
// (stack.ts writes where it is), so the web app gains no dependency.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { STACK_FILE } from './stack-config';

interface Sql {
  unsafe(text: string, params: readonly unknown[]): Promise<unknown[]>;
  end(o: { timeout: number }): Promise<void>;
}
type Postgres = (url: string, o: { max: number; onnotice: () => void }) => Sql;

let client: Sql | null = null;

/** Runs one parameterised query ($1, $2 ...) and answers its rows. */
export async function query<T = Record<string, unknown>>(
  text: string,
  params: readonly unknown[] = [],
): Promise<T[]> {
  if (!client) {
    const stack = JSON.parse(readFileSync(STACK_FILE, 'utf8')) as {
      database_url: string;
      postgres_module: string;
    };
    const postgres = createRequire(STACK_FILE)(stack.postgres_module) as Postgres;
    client = postgres(stack.database_url, { max: 1, onnotice: () => undefined });
  }
  return (await client.unsafe(text, params)) as T[];
}
