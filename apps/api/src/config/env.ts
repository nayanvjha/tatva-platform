import { normalisePhone, parseSmsTemplates } from '@tatva/core';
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

const base64Key = z
  .string()
  .refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 bytes, base64');

/** An empty value (`NAME=` copied from .env.example) counts as not set. */
const emptyAsUnset = <T extends z.ZodType>(schema: T) =>
  z.preprocess((v) => (v === '' ? undefined : v), schema.optional());

/**
 * Parses `VERIFICATION_ENC_KEY_PREVIOUS` (`<version>:<base64>[,<version>:<base64>...]`). Throws
 * with a message that names the rule, never the value.
 */
export function parsePreviousKeys(value: string | undefined): { version: number; key: Buffer }[] {
  if (!value || !value.trim()) return [];
  return value.split(',').map((entry) => {
    const match = /^\s*(\d{1,5}):([A-Za-z0-9+/=]+)\s*$/.exec(entry);
    const version = match ? Number(match[1]) : NaN;
    const key = match ? Buffer.from(match[2]!, 'base64') : Buffer.alloc(0);
    if (!match || version < 1 || version > 32_000 || key.length !== 32) {
      throw new Error('each entry must be <version>:<32 bytes, base64>');
    }
    return { version, key };
  });
}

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
    /**
     * MVP-T11: the commit this build runs, shown by GET /version. Railway sets
     * RAILWAY_GIT_COMMIT_SHA itself when it deploys from GitHub; GIT_COMMIT_SHA is for any other
     * deploy source (D-RW-06) and wins when both are set. Not checked here, so a malformed value
     * can never stop a boot: the route shows only a 7 to 40 character lowercase hex id, else null.
     */
    GIT_COMMIT_SHA: emptyAsUnset(z.string().max(200)),
    RAILWAY_GIT_COMMIT_SHA: emptyAsUnset(z.string().max(200)),
    /**
     * EC-003 (D-EC-03): AI provider keys, set as Railway variables, never in code or chat. Only
     * whether each is present is ever shown (console Feature status, EC-A-10); the value is not
     * logged or returned. The adapters that use them arrive with Prompts 008 and 009.
     */
    GEMINI_API_KEY: z.string().min(1).optional(),
    /** EC-009a: the Claude key; with it the `anthropic` adapter registers (text and image understanding). */
    ANTHROPIC_API_KEY: z.string().min(1).optional(),
    /** AI3-01: Claude capabilities that use native structured output (comma list or `all`). */
    ANTHROPIC_NATIVE_SCHEMA: z.string().max(2000).optional(),
    /** ARD 03B: the `openai-image` adapter (mask edits, image fallback). */
    OPENAI_API_KEY: z.string().min(1).optional(),
    /** ARD 03B: the `fal` SAM 3 segmentation adapter. Only presence is ever reported. */
    FAL_KEY: z.string().min(1).optional(),
    /** HMAC key for phone hashes and OTP code hashes (07 principle 10). 32+ characters, from Secrets Manager. */
    OTP_HMAC_KEY: z.string().min(32),
    /**
     * `msg91` sends real SMS. `dev_log` writes the code to the local API log and is refused outside
     * local and test (it replaces Rapidry's client-side DEV_OTP_CODE, which is never carried).
     * `disabled` sends nothing (every OTP send fails closed); staging only, until DLT (D-RW-08).
     */
    SMS_PROVIDER: z.enum(['msg91', 'dev_log', 'disabled']).default('dev_log'),
    /**
     * W4.05 email notices (D-S2-4502): the same variable and values as the worker's. `disabled`
     * (the default) writes no email row at all, hides the email rows on A-19 and answers 404 on the
     * email routes. `fake` is local and test only. A real provider is added only after D-RM-10;
     * the API never sends mail itself (the worker does, through its adapter).
     */
    EMAIL_PROVIDER: z.enum(['disabled', 'fake']).default('disabled'),
    /**
     * W4.06 SMS notices (D-S2-4601): the same variable and values as the worker's. `disabled` (the
     * default) writes no SMS row, hides the SMS rows on A-19 and refuses every delivery report.
     * `fake` is local and test only. `msg91` needs MSG91_NOTICE_TEMPLATES and the webhook secret;
     * the API never sends an SMS notice itself (the worker does) and so needs no auth key for it.
     * Separate from SMS_PROVIDER, which is the sign-in code path and is not changed.
     */
    SMS_NOTICE_PROVIDER: z.enum(['disabled', 'fake', 'msg91']).default('disabled'),
    /**
     * W4.06: JSON object of NTF code to DLT template id (D-RM-10). Only codes in SMS_CODES with an id
     * here can queue an SMS, for every provider including `fake`. Never stored in settings or logs.
     */
    MSG91_NOTICE_TEMPLATES: z.string().max(4000).optional(),
    /** W4.06: shared secret the MSG91 delivery report sends in `x-tatva-webhook-secret`. */
    MSG91_SMS_WEBHOOK_SECRET: z.string().min(32).max(200).optional(),
    /** AES-256 key (base64, 32 bytes) for TOTP seeds at rest. From Secrets Manager when deployed. */
    STAFF_SECRET_KEY: z
      .string()
      .refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 bytes, base64'),
    STAFF_SECRET_KEY_VERSION: z.coerce.number().int().min(1).max(32_000).default(1),
    /**
     * Verification field encryption (D-P7-02; no KMS on Railway, same accepted risk as D-RW-07).
     * AES-256 key (base64, 32 bytes) for ID numbers and reference contacts, its version, and the
     * earlier keys still needed to open older values (`<version>:<base64>`, comma separated).
     * Required in staging and production; optional locally (verification routes then answer 503).
     */
    VERIFICATION_ENC_KEY: emptyAsUnset(base64Key),
    VERIFICATION_ENC_KEY_VERSION: z.coerce.number().int().min(1).max(32_000).default(1),
    VERIFICATION_ENC_KEY_PREVIOUS: emptyAsUnset(z.string()),
    /** Blind-index key (base64, 32 bytes) for ID number duplicates; never the encryption key. */
    VERIFICATION_HMAC_KEY: emptyAsUnset(base64Key),
    /**
     * Discovery (P8). HMAC key (base64, 32 bytes) signing list and search cursors (DISCOVERY-006,
     * D-P8-08); a shared secret (base64, 32 bytes) the web app uses to sign the visitor IP it
     * forwards from server rendering (DISCOVERY-018 rule 3, D-P8-24); and the marketing website
     * origins allowed to post leads (D-P8-25), comma separated. Keys are required in staging and
     * production; locally the list and search routes answer 503 without the cursor key, and a
     * forwarded IP is ignored without the shared secret.
     */
    /**
     * The public web origin that serves WEB-PROFILE (no trailing slash), for `share_url` and
     * canonical links (SEO-005). Required in staging and production; locally `share_url` is the
     * path alone.
     */
    PUBLIC_WEB_URL: emptyAsUnset(
      z
        .string()
        .url()
        .transform((v) => v.replace(/\/+$/, '')),
    ),
    /**
     * G-16 (D-G-06): the realtime service. REALTIME_SECRET signs tickets and checks the service's own
     * calls (the same value is set on the service, never sent to clients); REALTIME_PUBLIC_URL is the
     * WebSocket address members connect to. Both unset (as on staging today): the ticket route
     * answers 503 and the canvas uses the save path.
     */
    REALTIME_SECRET: emptyAsUnset(base64Key),
    REALTIME_PUBLIC_URL: emptyAsUnset(z.string().regex(/^wss?:\/\/[^\s]+$/)),
    DISCOVERY_CURSOR_KEY: emptyAsUnset(base64Key),
    WEB_FORWARD_SECRET: emptyAsUnset(base64Key),
    WEBSITE_ORIGINS: z
      .string()
      .optional()
      .transform((v) =>
        (v ?? '')
          .split(',')
          .map((o) => o.trim())
          .filter(Boolean),
      ),
    /**
     * DS-008 (SD-01 option B): origins of the public web host whose pages may make
     * cookie-authenticated member writes (the CSRF origin check), comma separated bare origins.
     * Unset: the origin of PUBLIC_WEB_URL only.
     */
    PUBLIC_ORIGINS: z
      .string()
      .optional()
      .transform((v) =>
        (v ?? '')
          .split(',')
          .map((o) => o.trim())
          .filter(Boolean),
      ),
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
     * limits, consent) still applies. Local, test and staging freely; production only with
     * `OTP_TEST_PRODUCTION_UNTIL` (C-1, founder requirement 7).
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
    /**
     * C-1: the last day (YYYY-MM-DD, UTC) on which production accepts the fixed test code, and only
     * for the allow-listed internal numbers. Absent means production refuses test sign-in. It may be
     * at most 31 days ahead when the API starts, so it always runs out; real customers still get
     * real SMS (msg91 stays required).
     */
    OTP_TEST_PRODUCTION_UNTIL: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be YYYY-MM-DD')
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
    if (env.EMAIL_PROVIDER === 'fake' && env.APP_ENV !== 'local' && env.APP_ENV !== 'test') {
      ctx.addIssue({
        code: 'custom',
        path: ['EMAIL_PROVIDER'],
        message: 'fake is allowed only in local and test',
      });
    }
    if (env.SMS_NOTICE_PROVIDER === 'fake' && env.APP_ENV !== 'local' && env.APP_ENV !== 'test') {
      ctx.addIssue({
        code: 'custom',
        path: ['SMS_NOTICE_PROVIDER'],
        message: 'fake is allowed only in local and test',
      });
    }
    const smsTemplates = parseSmsTemplates(env.MSG91_NOTICE_TEMPLATES);
    if (!smsTemplates.ok) {
      ctx.addIssue({
        code: 'custom',
        path: ['MSG91_NOTICE_TEMPLATES'],
        message: smsTemplates.reason,
      });
    }
    if (
      env.SMS_NOTICE_PROVIDER === 'msg91' &&
      (!env.MSG91_NOTICE_TEMPLATES || !env.MSG91_SMS_WEBHOOK_SECRET)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['SMS_NOTICE_PROVIDER'],
        message: 'msg91 needs MSG91_NOTICE_TEMPLATES and MSG91_SMS_WEBHOOK_SECRET',
      });
    }
    if (env.OTP_TEST_NUMBERS.length > 0 || env.OTP_TEST_CODE) {
      if (env.APP_ENV === 'production') {
        const reason = productionTestSignInProblem(env.OTP_TEST_PRODUCTION_UNTIL, Date.now());
        if (reason) {
          ctx.addIssue({ code: 'custom', path: ['OTP_TEST_NUMBERS'], message: reason });
        }
        if (env.OTP_TEST_NUMBERS.length > 5) {
          ctx.addIssue({
            code: 'custom',
            path: ['OTP_TEST_NUMBERS'],
            message: 'at most 5 internal numbers in production',
          });
        }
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
    if (
      env.OTP_TEST_PRODUCTION_UNTIL &&
      (env.APP_ENV !== 'production' || env.OTP_TEST_NUMBERS.length === 0)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['OTP_TEST_PRODUCTION_UNTIL'],
        message: 'only for production, together with OTP_TEST_NUMBERS and OTP_TEST_CODE',
      });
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
    checkVerificationKeys(env, deployed, ctx);
    // DS-008: bare origins only (scheme, host and port, no path); https once deployed.
    for (const o of env.PUBLIC_ORIGINS) {
      let ok = false;
      try {
        const u = new URL(o);
        ok = u.origin === o && (!deployed || u.protocol === 'https:');
      } catch {
        ok = false;
      }
      if (!ok)
        ctx.addIssue({
          code: 'custom',
          path: ['PUBLIC_ORIGINS'],
          message: deployed ? 'must be bare https origins' : 'must be bare origins',
        });
    }
    if (deployed) {
      for (const name of [
        'DISCOVERY_CURSOR_KEY',
        'WEB_FORWARD_SECRET',
        'PUBLIC_WEB_URL',
      ] as const) {
        if (!env[name])
          ctx.addIssue({ code: 'custom', path: [name], message: 'required when deployed' });
      }
      if (env.DISCOVERY_CURSOR_KEY && env.DISCOVERY_CURSOR_KEY === env.WEB_FORWARD_SECRET) {
        ctx.addIssue({
          code: 'custom',
          path: ['WEB_FORWARD_SECRET'],
          message: 'must differ from DISCOVERY_CURSOR_KEY',
        });
      }
    }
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

/** The verification keys come as a set, stay apart from each other, and are required when deployed. */
function checkVerificationKeys(
  env: {
    VERIFICATION_ENC_KEY?: string;
    VERIFICATION_ENC_KEY_VERSION: number;
    VERIFICATION_ENC_KEY_PREVIOUS?: string;
    VERIFICATION_HMAC_KEY?: string;
  },
  deployed: boolean,
  ctx: z.RefinementCtx,
): void {
  const enc = env.VERIFICATION_ENC_KEY;
  const mac = env.VERIFICATION_HMAC_KEY;
  if (deployed) {
    if (!enc) {
      ctx.addIssue({
        code: 'custom',
        path: ['VERIFICATION_ENC_KEY'],
        message: 'required when deployed',
      });
    }
    if (!mac) {
      ctx.addIssue({
        code: 'custom',
        path: ['VERIFICATION_HMAC_KEY'],
        message: 'required when deployed',
      });
    }
  } else if (Boolean(enc) !== Boolean(mac)) {
    ctx.addIssue({
      code: 'custom',
      path: ['VERIFICATION_HMAC_KEY'],
      message: 'set both VERIFICATION_ENC_KEY and VERIFICATION_HMAC_KEY, or neither',
    });
  }
  if (enc && mac && Buffer.from(enc, 'base64').equals(Buffer.from(mac, 'base64'))) {
    ctx.addIssue({
      code: 'custom',
      path: ['VERIFICATION_HMAC_KEY'],
      message: 'must differ from VERIFICATION_ENC_KEY',
    });
  }
  let previous: { version: number; key: Buffer }[] = [];
  try {
    previous = parsePreviousKeys(env.VERIFICATION_ENC_KEY_PREVIOUS);
  } catch (err) {
    ctx.addIssue({
      code: 'custom',
      path: ['VERIFICATION_ENC_KEY_PREVIOUS'],
      message: (err as Error).message,
    });
  }
  if (previous.length > 0 && !enc) {
    ctx.addIssue({
      code: 'custom',
      path: ['VERIFICATION_ENC_KEY_PREVIOUS'],
      message: 'needs VERIFICATION_ENC_KEY',
    });
  }
  const versions = new Set([env.VERIFICATION_ENC_KEY_VERSION]);
  for (const p of previous) {
    if (versions.has(p.version)) {
      ctx.addIssue({
        code: 'custom',
        path: ['VERIFICATION_ENC_KEY_PREVIOUS'],
        message: 'versions must differ from VERIFICATION_ENC_KEY_VERSION and from each other',
      });
      break;
    }
    versions.add(p.version);
  }
}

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

const MAX_PRODUCTION_TEST_DAYS = 31;

/** End of the given UTC day in ms, or null when the date is not a real calendar date. */
export function endOfUtcDay(day: string): number | null {
  const start = Date.parse(`${day}T00:00:00Z`);
  if (Number.isNaN(start) || new Date(start).toISOString().slice(0, 10) !== day) return null;
  return start + 86_400_000;
}

/**
 * C-1: why production may not use test sign-in right now, or null when it may. The switch must be
 * named, a real date, not past, and at most 31 days ahead.
 */
export function productionTestSignInProblem(until: string | undefined, now: number): string | null {
  if (!until)
    return 'test sign-in is refused in production unless OTP_TEST_PRODUCTION_UNTIL is set';
  const end = endOfUtcDay(until);
  if (end === null) return 'OTP_TEST_PRODUCTION_UNTIL is not a real date';
  if (end <= now) return 'OTP_TEST_PRODUCTION_UNTIL has passed';
  if (end - now > (MAX_PRODUCTION_TEST_DAYS + 1) * 86_400_000) {
    return `OTP_TEST_PRODUCTION_UNTIL may be at most ${MAX_PRODUCTION_TEST_DAYS} days ahead`;
  }
  return null;
}
