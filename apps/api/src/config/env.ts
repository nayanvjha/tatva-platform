import { normalisePhone } from '@tatva/core';
import { checkStorageEnv, storageEnvShape } from '@tatva/storage';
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
    /** HMAC key for phone hashes and OTP code hashes (07 principle 10). 32+ characters, from Secrets Manager. */
    OTP_HMAC_KEY: z.string().min(32),
    /**
     * `msg91` sends real SMS. `dev_log` writes the code to the local API log and is refused outside
     * local and test (it replaces Rapidry's client-side DEV_OTP_CODE, which is never carried).
     * `disabled` sends nothing (every OTP send fails closed); staging only, until DLT (D-RW-08).
     */
    SMS_PROVIDER: z.enum(['msg91', 'dev_log', 'disabled']).default('dev_log'),
    /** AES-256 key (base64, 32 bytes) for TOTP seeds at rest. From Secrets Manager when deployed. */
    STAFF_SECRET_KEY: z
      .string()
      .refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 bytes, base64'),
    STAFF_SECRET_KEY_VERSION: z.coerce.number().int().min(1).max(32_000).default(1),
    /** Origins of the admin console (08 §4.1.5 CSRF check), comma separated, e.g. https://admin.tatva.in */
    ADMIN_ORIGINS: z
      .string()
      .min(1)
      .transform((v) =>
        v
          .split(',')
          .map((o) => o.trim())
          .filter(Boolean),
      ),
    /**
     * Test sign-in (D-P0-01): comma-separated phone numbers that receive `OTP_TEST_CODE` instead
     * of a random code, with no SMS sent. Every other rule (hashing, attempts, lockout, rate
     * limits, consent) still applies. Local, test and staging only; production refuses it.
     */
    OTP_TEST_NUMBERS: z
      .string()
      .optional()
      .transform((v) =>
        (v ?? '')
          .split(',')
          .map((n) => n.trim())
          .filter(Boolean),
      ),
    OTP_TEST_CODE: z
      .string()
      .regex(/^\d{6}$/, 'must be 6 digits')
      .optional(),
    MSG91_AUTH_KEY: z.string().min(10).optional(),
    MSG91_OTP_TEMPLATE_ID: z.string().min(5).optional(),
    MSG91_STEP_UP_TEMPLATE_ID: z.string().min(5).optional(),
    RELEASE: z.string().min(1).max(64).default('dev'),
    ...storageEnvShape,
  })
  .superRefine((env, ctx) => {
    checkStorageEnv(env, ctx);
    if (env.SMS_PROVIDER === 'dev_log' && env.APP_ENV !== 'local' && env.APP_ENV !== 'test') {
      ctx.addIssue({
        code: 'custom',
        path: ['SMS_PROVIDER'],
        message: 'dev_log is allowed only in local and test',
      });
    }
    if (env.OTP_TEST_NUMBERS.length > 0 || env.OTP_TEST_CODE) {
      if (env.APP_ENV === 'production') {
        ctx.addIssue({
          code: 'custom',
          path: ['OTP_TEST_NUMBERS'],
          message: 'test sign-in is refused in production',
        });
      }
      if (env.OTP_TEST_NUMBERS.length === 0 || !env.OTP_TEST_CODE) {
        ctx.addIssue({
          code: 'custom',
          path: ['OTP_TEST_CODE'],
          message: 'set both OTP_TEST_NUMBERS and OTP_TEST_CODE, or neither',
        });
      }
      if (env.OTP_TEST_CODE && /^(\d)\1{5}$|^(123456|654321)$/.test(env.OTP_TEST_CODE)) {
        ctx.addIssue({
          code: 'custom',
          path: ['OTP_TEST_CODE'],
          message: 'too easy to guess',
        });
      }
      if (env.OTP_TEST_NUMBERS.length > 10) {
        ctx.addIssue({ code: 'custom', path: ['OTP_TEST_NUMBERS'], message: 'at most 10 numbers' });
      }
      for (const n of env.OTP_TEST_NUMBERS) {
        if (!normalisePhone(n)) {
          ctx.addIssue({
            code: 'custom',
            path: ['OTP_TEST_NUMBERS'],
            message: 'every entry must be an Indian mobile number',
          });
          break;
        }
      }
    }
    if (env.SMS_PROVIDER === 'disabled' && env.APP_ENV === 'production') {
      ctx.addIssue({
        code: 'custom',
        path: ['SMS_PROVIDER'],
        message: 'production must send real SMS (msg91)',
      });
    }
    if (env.SMS_PROVIDER === 'msg91' && (!env.MSG91_AUTH_KEY || !env.MSG91_OTP_TEMPLATE_ID)) {
      ctx.addIssue({
        code: 'custom',
        path: ['MSG91_AUTH_KEY'],
        message: 'msg91 needs MSG91_AUTH_KEY and MSG91_OTP_TEMPLATE_ID',
      });
    }
    const deployed = env.APP_ENV === 'staging' || env.APP_ENV === 'production';
    if (deployed) {
      const url = new URL(env.DATABASE_URL);
      const sslmode = url.searchParams.get('sslmode');
      if (sslmode !== 'require' && sslmode !== 'verify-full') {
        ctx.addIssue({
          code: 'custom',
          path: ['DATABASE_URL'],
          message: 'deployed environments must connect with sslmode=require or verify-full',
        });
      }
      // Staging may run without error reporting until a Sentry project exists (D-RW-08).
      if (!env.SENTRY_DSN && env.APP_ENV === 'production') {
        ctx.addIssue({
          code: 'custom',
          path: ['SENTRY_DSN'],
          message: 'required in production',
        });
      }
      if (env.TRUST_PROXY_HOPS < 1) {
        ctx.addIssue({
          code: 'custom',
          path: ['TRUST_PROXY_HOPS'],
          message: 'deployed environments sit behind a proxy; set to 1 or more',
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
