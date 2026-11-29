import { createServer, type Server } from 'node:http';
import type { Redis } from 'ioredis';
import type { Sql } from 'postgres';

/**
 * G-26 (TD-12): the worker's health. A heartbeat is written to Valkey every `intervalMs`
 * (`tatva:worker:heartbeat`, with a time to live of three intervals), and a small internal HTTP
 * listener answers `GET /healthz` with the process up, Valkey reachable, the database reachable and
 * the last heartbeat. 200 when both stores answer, 503 otherwise. No other path, no request body,
 * no data in the answer. The Railway health check path is documented in docs/deploy.md, not applied.
 */
export const HEARTBEAT_KEY = 'tatva:worker:heartbeat';

export interface HealthDeps {
  redis: Pick<Redis, 'set' | 'get' | 'ping'>;
  sql: Sql;
  now?: () => number;
}

export async function beat(d: HealthDeps, intervalMs: number): Promise<void> {
  await d.redis.set(HEARTBEAT_KEY, String((d.now ?? Date.now)()), 'PX', intervalMs * 3);
}

export async function healthReport(
  d: HealthDeps,
): Promise<{ ok: boolean; body: Record<string, unknown> }> {
  const timed = <T>(p: Promise<T>) =>
    Promise.race([
      p,
      new Promise<never>((_, r) => setTimeout(() => r(new Error('timeout')), 2_000)),
    ]);
  const valkey = await timed(d.redis.ping()).then(
    () => true,
    () => false,
  );
  const database = await timed(d.sql`SELECT 1`).then(
    () => true,
    () => false,
  );
  const last = valkey ? await d.redis.get(HEARTBEAT_KEY).catch(() => null) : null;
  return {
    ok: valkey && database,
    body: {
      status: valkey && database ? 'ready' : 'degraded',
      checks: { valkey, database },
      last_heartbeat: last ? new Date(Number(last)).toISOString() : null,
    },
  };
}

export function startHealth(
  d: HealthDeps,
  port: number,
  intervalMs = 30_000,
): { server: Server; stop: () => void } {
  const timer = setInterval(() => void beat(d, intervalMs).catch(() => undefined), intervalMs);
  void beat(d, intervalMs).catch(() => undefined);
  const server = createServer((req, res) => {
    if (req.method !== 'GET' || req.url !== '/healthz') {
      res.writeHead(404).end();
      return;
    }
    void healthReport(d).then((r) => {
      res
        .writeHead(r.ok ? 200 : 503, {
          'content-type': 'application/json',
          'cache-control': 'no-store',
        })
        .end(JSON.stringify(r.body));
    });
  });
  server.listen(port);
  return {
    server,
    stop: () => {
      clearInterval(timer);
      server.close();
    },
  };
}
