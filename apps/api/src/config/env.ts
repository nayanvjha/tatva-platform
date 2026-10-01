import { z } from 'zod';

/**
 * Environment contract for the API and worker. Validated once at boot; the process exits
 * with a list of problems (names only, never values) if anything is wrong. There are no
 * fallback secrets: a missing value is a failed boot (security order 3).
 */
const postgresUrl = z
  .string()
  .url()
  .refine(
    (v) => v.startsWith('postgres://') || v.startsWith('postgresql://'),
    'must be a postgres URL',
  );

const valkeyUrl = z
  .string()
  .url()
  .refine(
    (v) => v.startsWith('redis://') || v.startsWith('rediss://'),
    'must be a redis:// or rediss:// URL',
  );

export const EnvSchema = z
  .object({
    APP_ENV: z.enum(['local', 'test', 'staging', 'production']),
    PORT: z.coerce.number().int().min(1).max(65535).default(4000),
    DATABASE_URL: postgresUrl,
    DATABASE_POOL_MAX: z.coerce.number().int().min(1).max(50).default(10),
    VALKEY_URL: valkeyUrl,
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    /** Reverse-proxy hops in front of the API (Caddy on the box = 1). Drives req.ip for rate limits. */
    TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(3).default(0),
    /** 08 §1.15: settings (maintenance, limits) are cached for at most 60 s. */
    SETTINGS_CACHE_MS: z.coerce.number().int().min(0).max(60_000).default(60_000),
    SENTRY_DSN: z.string().url().optional(),
    RELEASE: z.string().min(1).max(64).default('dev'),
  })
  .superRefine((env, ctx) => {
    const deployed = env.APP_ENV === 'staging' || env.APP_ENV === 'production';
    if (deployed) {
      const url = new URL(env.DATABASE_URL);
      const sslmode = url.searchParams.get('sslmode');
      if (sslmode !== 'require' && sslmode !== 'verify-full') {
        ctx.addIssue({
          code: 'custom',
          path: ['DATABASE_URL'],
          message: 'deployed environments must connect to RDS with sslmode=require or verify-full',
        });
      }
      if (!env.SENTRY_DSN) {
        ctx.addIssue({
          code: 'custom',
          path: ['SENTRY_DSN'],
          message: 'required in staging and production',
        });
      }
      if (env.TRUST_PROXY_HOPS < 1) {
        ctx.addIssue({
          code: 'custom',
          path: ['TRUST_PROXY_HOPS'],
          message: 'deployed environments sit behind Caddy; set to 1 or more',
        });
      }
    }
  });

export type Env = z.infer<typeof EnvSchema>;

export class EnvError extends Error {
  constructor(public readonly problems: string[]) {
    super(`Invalid environment:\n${problems.map((p) => `  - ${p}`).join('\n')}`);
    this.name = 'EnvError';
  }
}

/** Parses the environment. Problems name the variable and the rule, never the value. */
export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const result = EnvSchema.safeParse(source);
  if (!result.success) {
    throw new EnvError(
      result.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`),
    );
  }
  return result.data;
}

export const ENV = Symbol('ENV');
