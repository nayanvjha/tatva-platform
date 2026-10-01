import { z } from './zod';

const isoInstant = z.iso.datetime({ offset: false });

/**
 * `settings.maintenance` value (07 §8.5, extended by 08 §1.15).
 * Seed: { "enabled": false, "message_key": null, "starts_at": null, "ends_at": null }.
 */
export const MaintenanceSetting = z
  .object({
    enabled: z.boolean(),
    message_key: z
      .string()
      .regex(/^[a-z0-9_.]{1,64}$/)
      .nullable(),
    starts_at: isoInstant.nullable(),
    ends_at: isoInstant.nullable(),
  })
  .strict();
export type MaintenanceSetting = z.infer<typeof MaintenanceSetting>;

/** GET /app/status, 200 (08 §2.3). Never blocked by maintenance. */
export const AppStatus = z
  .object({
    maintenance: MaintenanceSetting,
    server_time: isoInstant,
  })
  .strict();
export type AppStatus = z.infer<typeof AppStatus>;

/** GET /health: liveness. Answers while the process can serve HTTP. */
export const HealthLive = z.object({ status: z.literal('ok') }).strict();
export type HealthLive = z.infer<typeof HealthLive>;

const DependencyState = z.enum(['up', 'down']);

/** GET /health/ready: readiness. 503 when a dependency needed to act safely is down. */
export const HealthReady = z
  .object({
    status: z.enum(['ready', 'not_ready']),
    checks: z.object({ database: DependencyState, valkey: DependencyState }).strict(),
  })
  .strict();
export type HealthReady = z.infer<typeof HealthReady>;
