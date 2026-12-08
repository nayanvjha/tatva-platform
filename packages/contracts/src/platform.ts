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
const AppVersion = z.string().regex(/^\d+\.\d+\.\d+$/);
const PerPlatformVersion = z
  .object({ android: AppVersion.nullable(), ios: AppVersion.nullable() })
  .strict();

/** `settings.app.versions` (MVP-D-118): null means no gate for that platform. */
export const AppVersionsSetting = z
  .object({ min_supported: PerPlatformVersion, latest: PerPlatformVersion })
  .strict();
export type AppVersionsSetting = z.infer<typeof AppVersionsSetting>;

/**
 * GET /app/status (08 §2.3). Contract addition (MVP-D-118, A-16): `min_supported_version` and
 * `latest_version` per platform; below the minimum the app shows the blocking update screen.
 */
export const AppStatus = z
  .object({
    maintenance: MaintenanceSetting,
    server_time: isoInstant,
    min_supported_version: PerPlatformVersion,
    latest_version: PerPlatformVersion,
  })
  .strict();
export type AppStatus = z.infer<typeof AppStatus>;

/**
 * GET /version (MVP-T11): which commit the API runs and the newest migration applied to its
 * database. Both are null when unknown (no commit variable set on the host, or the ledger could
 * not be read). Nothing secret: a public commit id of a public repository and a migration name.
 */
export const ServerVersion = z
  .object({
    commit: z
      .string()
      .regex(/^[0-9a-f]{7,40}$/)
      .nullable(),
    migration: z
      .object({ version: z.string().regex(/^\d{4}$/), name: z.string().min(1).max(200) })
      .strict()
      .nullable(),
  })
  .strict();
export type ServerVersion = z.infer<typeof ServerVersion>;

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

/**
 * A feature switch stored in `settings` under `features.<name>` (MB-2, the `features.portfolio`
 * object pattern). Extra keys are kept so a later phase can add fields without a migration.
 */
export const FeatureSwitchSetting = z.object({ enabled: z.boolean() }).passthrough();
export type FeatureSwitchSetting = z.infer<typeof FeatureSwitchSetting>;

/**
 * GET /app/flags (MB-2, D-MB2-03): which Amendment A areas the app may show. A separate route,
 * not new keys on `AppStatus`, because installed builds parse `AppStatus` strictly and would
 * reject an unknown key. Both are false until a phase turns them on.
 */
export const AppFlags = z
  .object({
    canvas: z.boolean(),
    boards: z.boolean(),
    /** MB-7: the Ideas preference picker and soft filter. */
    canvas_prefs: z.boolean(),
    /** MB-8: the AI area (AI-01 shell, AI-10, AI-11, consent). */
    ai: z.boolean(),
  })
  .strict();
export type AppFlags = z.infer<typeof AppFlags>;

/** `settings.media.features` (MB-2): the new J-12 steps and the J-33 backfill pace. */
export const MediaFeaturesSetting = z
  .object({
    enabled: z.boolean(),
    backfill_batch: z.number().int().min(1).max(1000),
    backfill_per_minute: z.number().int().min(1),
  })
  .strict();
export type MediaFeaturesSetting = z.infer<typeof MediaFeaturesSetting>;

/**
 * `settings.media.public_delivery` (MB-2, OD-04 option A): `stream` serves approved public
 * derivatives as bytes with long immutable caching; `redirect` restores the P8 302 behaviour for
 * every variant without a deploy. Variants in `legacy_302_for` keep the 302 even in `stream`.
 */
export const PublicDeliverySetting = z
  .object({
    mode: z.enum(['stream', 'redirect']),
    legacy_302_for: z.array(z.enum(['display', 'thumb', 'w400', 'w800'])),
  })
  .strict();
export type PublicDeliverySetting = z.infer<typeof PublicDeliverySetting>;

/** `settings.media.phash_hamming_max` (MB-2, D-MB2-06): near-duplicate threshold in bits. */
export const PhashHammingSetting = z.number().int().min(0).max(32);
export type PhashHammingSetting = z.infer<typeof PhashHammingSetting>;
