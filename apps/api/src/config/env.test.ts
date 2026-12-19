import { describe, expect, it } from 'vitest';
import { EnvError, loadEnv, parsePreviousKeys, productionTestSignInProblem } from './env';

const base = {
  APP_ENV: 'local',
  DATABASE_URL: 'postgres://postgres@127.0.0.1:5433/tatva',
  VALKEY_URL: 'redis://127.0.0.1:6380',
  OTP_HMAC_KEY: 'k'.repeat(40),
  STAFF_SECRET_KEY: Buffer.alloc(32, 7).toString('base64'),
  ADMIN_ORIGINS: 'http://admin.localhost:3000',
  S3_PRIVATE_BUCKET: 'tatva-local-private',
  S3_MEDIA_BUCKET: 'tatva-local-media',
};

/** Fixed test values only: deployed environments must carry both verification keys (D-P7-02). */
const verificationKeys = {
  VERIFICATION_ENC_KEY: Buffer.alloc(32, 3).toString('base64'),
  VERIFICATION_HMAC_KEY: Buffer.alloc(32, 4).toString('base64'),
};

/** Fixed test values: deployed environments also carry the discovery keys (D-P8-08, D-P8-24). */
const discoveryKeys = {
  DISCOVERY_CURSOR_KEY: Buffer.alloc(32, 5).toString('base64'),
  WEB_FORWARD_SECRET: Buffer.alloc(32, 6).toString('base64'),
  PUBLIC_WEB_URL: 'https://edge-staging.example/',
};
const deployedKeys = { ...verificationKeys, ...discoveryKeys };

/** A UTC day (YYYY-MM-DD) this many days from now. */
function utcDay(offset: number): string {
  return new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
}

/** A complete production environment with one internal test number (C-1), without its date. */
function productionTestEnv() {
  return {
    ...base,
    ...deployedKeys,
    APP_ENV: 'production',
    DATABASE_URL: 'postgres://u@db.example:5432/tatva?sslmode=require',
    TRUST_PROXY_HOPS: '2',
    SMS_PROVIDER: 'msg91',
    MSG91_AUTH_KEY: 'm'.repeat(20),
    MSG91_OTP_TEMPLATE_ID: 'tmpl-123',
    SENTRY_DSN: 'https://k@o1.ingest.sentry.io/1',
    S3_ENDPOINT: 'https://t3.storageapi.dev',
    S3_ACCESS_KEY_ID: 'tid_abc',
    S3_SECRET_ACCESS_KEY: 'x'.repeat(20),
    OTP_TEST_NUMBERS: '9876543210',
    OTP_TEST_CODE: '482915',
  };
}

describe('STAFF_TWO_STEP_OFF (D-PM-12, testing only)', () => {
  it('is off unless it says true', () => {
    expect(loadEnv(base).STAFF_TWO_STEP_OFF).toBe(false);
    expect(loadEnv({ ...base, STAFF_TWO_STEP_OFF: '' }).STAFF_TWO_STEP_OFF).toBe(false);
    expect(loadEnv({ ...base, STAFF_TWO_STEP_OFF: 'false' }).STAFF_TWO_STEP_OFF).toBe(false);
    expect(loadEnv({ ...base, STAFF_TWO_STEP_OFF: 'true' }).STAFF_TWO_STEP_OFF).toBe(true);
    expect(() => loadEnv({ ...base, STAFF_TWO_STEP_OFF: '1' })).toThrow(/STAFF_TWO_STEP_OFF/);
  });

  it('production refuses to start with it, and starts without it', () => {
    const production = {
      ...productionTestEnv(),
      OTP_TEST_NUMBERS: undefined,
      OTP_TEST_CODE: undefined,
    };
    expect(loadEnv(production).STAFF_TWO_STEP_OFF).toBe(false);
    expect(() => loadEnv({ ...production, STAFF_TWO_STEP_OFF: 'true' })).toThrow(
      /STAFF_TWO_STEP_OFF: staff two-step verification cannot be turned off in production/,
    );
  });
});

describe('loadEnv', () => {
  it('parses a valid local environment with defaults', () => {
    const env = loadEnv(base);
    expect(env.PORT).toBe(4000);
    expect(env.SETTINGS_CACHE_MS).toBe(60_000);
  });

  it('reads ADMIN_ORIGINS as a list, so a custom console host can sit beside the generated one', () => {
    const env = loadEnv({
      ...base,
      ADMIN_ORIGINS:
        'https://edge-admin-production.up.railway.app, https://admin.tatvaenvironment.com',
    });
    expect(env.ADMIN_ORIGINS).toEqual([
      'https://edge-admin-production.up.railway.app',
      'https://admin.tatvaenvironment.com',
    ]);
  });

  it('fails with variable names only, never values', () => {
    try {
      loadEnv({ ...base, DATABASE_URL: 'mysql://user:hunter2@db/x', VALKEY_URL: undefined });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(EnvError);
      const message = (err as Error).message;
      expect(message).toContain('DATABASE_URL');
      expect(message).toContain('VALKEY_URL');
      expect(message).not.toContain('hunter2');
    }
  });

  it('requires TLS to the database, Sentry and a proxy hop in deployed environments', () => {
    expect(() => loadEnv({ ...base, APP_ENV: 'production' })).toThrow(
      /sslmode[\s\S]*SENTRY_DSN[\s\S]*TRUST_PROXY_HOPS/,
    );
    expect(
      loadEnv({
        ...base,
        ...deployedKeys,
        APP_ENV: 'production',
        DATABASE_URL: 'postgres://u@rds.example:5432/tatva?sslmode=require',
        SENTRY_DSN: 'https://key@o0.ingest.sentry.io/1',
        TRUST_PROXY_HOPS: '1',
        SMS_PROVIDER: 'msg91',
        MSG91_AUTH_KEY: 'm'.repeat(20),
        MSG91_OTP_TEMPLATE_ID: 'tmpl-1',
        S3_ENDPOINT: 'https://t3.storageapi.dev',
        S3_ACCESS_KEY_ID: 'tid_abc',
        S3_SECRET_ACCESS_KEY: 'x'.repeat(20),
      }).APP_ENV,
    ).toBe('production');
  });

  it('refuses the dev SMS logger outside local and test', () => {
    expect(() => loadEnv({ ...base, APP_ENV: 'staging', SMS_PROVIDER: 'dev_log' })).toThrow(
      /SMS_PROVIDER/,
    );
  });

  it('W4.05: EMAIL_PROVIDER defaults to disabled and refuses fake outside local and test', () => {
    expect(loadEnv({ ...base, APP_ENV: 'test' }).EMAIL_PROVIDER).toBe('disabled');
    expect(loadEnv({ ...base, APP_ENV: 'test', EMAIL_PROVIDER: 'fake' }).EMAIL_PROVIDER).toBe(
      'fake',
    );
    expect(() =>
      loadEnv({ ...base, APP_ENV: 'staging', SMS_PROVIDER: 'disabled', EMAIL_PROVIDER: 'fake' }),
    ).toThrow(/EMAIL_PROVIDER/);
  });

  it('W4.06: SMS_NOTICE_PROVIDER defaults to disabled, refuses fake outside local and test, and checks the template map', () => {
    expect(loadEnv({ ...base, APP_ENV: 'test' }).SMS_NOTICE_PROVIDER).toBe('disabled');
    expect(
      loadEnv({ ...base, APP_ENV: 'test', SMS_NOTICE_PROVIDER: 'fake' }).SMS_NOTICE_PROVIDER,
    ).toBe('fake');
    expect(() =>
      loadEnv({
        ...base,
        APP_ENV: 'staging',
        SMS_PROVIDER: 'disabled',
        SMS_NOTICE_PROVIDER: 'fake',
      }),
    ).toThrow(/SMS_NOTICE_PROVIDER/);
    expect(() => loadEnv({ ...base, APP_ENV: 'test', SMS_NOTICE_PROVIDER: 'msg91' })).toThrow(
      /SMS_NOTICE_PROVIDER/,
    );
    expect(() =>
      loadEnv({ ...base, APP_ENV: 'test', MSG91_NOTICE_TEMPLATES: '{"NTF-10":"tmpl-x"}' }),
    ).toThrow(/MSG91_NOTICE_TEMPLATES/);
    const ok = loadEnv({
      ...base,
      APP_ENV: 'test',
      SMS_NOTICE_PROVIDER: 'msg91',
      MSG91_NOTICE_TEMPLATES: '{"NTF-99":"tmpl-handover"}',
      MSG91_SMS_WEBHOOK_SECRET: 'w'.repeat(40),
    });
    expect(ok.SMS_NOTICE_PROVIDER).toBe('msg91');
    // The sign-in code path is unchanged: SMS_PROVIDER still defaults to dev_log.
    expect(ok.SMS_PROVIDER).toBe('dev_log');
  });

  it('lets staging run without SMS or Sentry, never production (D-RW-08)', () => {
    const staging = {
      ...base,
      ...deployedKeys,
      APP_ENV: 'staging',
      DATABASE_URL: 'postgres://u@db.example:5432/tatva?sslmode=require',
      TRUST_PROXY_HOPS: '2',
      SMS_PROVIDER: 'disabled',
      S3_ENDPOINT: 'https://t3.storageapi.dev',
      S3_ACCESS_KEY_ID: 'tid_abc',
      S3_SECRET_ACCESS_KEY: 'x'.repeat(20),
    };
    expect(loadEnv(staging).SMS_PROVIDER).toBe('disabled');
    expect(() => loadEnv({ ...staging, APP_ENV: 'production' })).toThrow(
      /SMS_PROVIDER[\s\S]*SENTRY_DSN/,
    );
  });

  it('allows test sign-in numbers outside production only, with a strong code (D-P0-01)', () => {
    const t = { OTP_TEST_NUMBERS: '9876543210, +91 98765 43211', OTP_TEST_CODE: '482915' };
    expect(loadEnv({ ...base, ...t }).OTP_TEST_NUMBERS).toEqual(['9876543210', '+91 98765 43211']);
    expect(() => loadEnv({ ...base, ...t, APP_ENV: 'production' })).toThrow(/OTP_TEST_NUMBERS/);
    expect(() => loadEnv({ ...base, OTP_TEST_NUMBERS: '9876543210' })).toThrow(/OTP_TEST_CODE/);
    expect(() => loadEnv({ ...base, ...t, OTP_TEST_CODE: '111111' })).toThrow(/too easy/);
    expect(() => loadEnv({ ...base, ...t, OTP_TEST_CODE: '12ab56' })).toThrow(/6 digits/);
    expect(() => loadEnv({ ...base, ...t, OTP_TEST_NUMBERS: '12345' })).toThrow(/Indian mobile/);
  });

  it('allows production test sign-in only for listed numbers with a dated switch and msg91 (C-1)', () => {
    const day = utcDay;
    const prod = productionTestEnv();
    expect(() => loadEnv(prod)).toThrow(/OTP_TEST_PRODUCTION_UNTIL is set/);
    expect(loadEnv({ ...prod, OTP_TEST_PRODUCTION_UNTIL: day(10) }).OTP_TEST_CODE).toBe('482915');
    expect(() => loadEnv({ ...prod, OTP_TEST_PRODUCTION_UNTIL: day(60) })).toThrow(/31 days/);
    expect(() => loadEnv({ ...prod, OTP_TEST_PRODUCTION_UNTIL: '2026-02-30' })).toThrow(
      /real date/,
    );
    // Real customers still need real SMS: the switch never lifts the msg91 rule.
    expect(() =>
      loadEnv({ ...prod, OTP_TEST_PRODUCTION_UNTIL: day(10), SMS_PROVIDER: 'disabled' }),
    ).toThrow(/SMS_PROVIDER/);
    expect(() =>
      loadEnv({
        ...prod,
        OTP_TEST_PRODUCTION_UNTIL: day(10),
        OTP_TEST_NUMBERS: '9876543210,9876543211,9876543212,9876543213,9876543214,9876543215',
      }),
    ).toThrow(/at most 5/);
    // The switch alone, or outside production, is refused so it cannot sit there by mistake.
    expect(() => loadEnv({ ...base, OTP_TEST_PRODUCTION_UNTIL: day(10) })).toThrow(
      /only for production/,
    );
  });

  it('starts production after the test switch has expired, with test sign-in switched off (C-1)', () => {
    const expired = loadEnv({ ...productionTestEnv(), OTP_TEST_PRODUCTION_UNTIL: utcDay(-1) });
    expect(expired.OTP_TEST_NUMBERS).toEqual([]);
    expect(expired.OTP_TEST_CODE).toBeUndefined();
    // The date stays readable, so the start can say why test sign-in is off.
    expect(expired.OTP_TEST_PRODUCTION_UNTIL).toBe(utcDay(-1));
    // Expiry excuses nothing else: the other production rules still stop the start.
    expect(() =>
      loadEnv({
        ...productionTestEnv(),
        OTP_TEST_PRODUCTION_UNTIL: utcDay(-1),
        SMS_PROVIDER: 'disabled',
      }),
    ).toThrow(/SMS_PROVIDER/);
    expect(() =>
      loadEnv({
        ...productionTestEnv(),
        OTP_TEST_PRODUCTION_UNTIL: utcDay(-1),
        OTP_TEST_CODE: '111111',
      }),
    ).toThrow(/too easy/);
    // Staging keeps its own test sign-in, which has no date.
    const staging = { OTP_TEST_NUMBERS: '9876543210', OTP_TEST_CODE: '482915' };
    expect(loadEnv({ ...base, ...staging }).OTP_TEST_CODE).toBe('482915');
  });

  it('expires the production test switch at the end of its UTC day (C-1)', () => {
    const now = Date.parse('2026-12-10T12:00:00Z');
    expect(productionTestSignInProblem('2026-12-10', now)).toBeNull();
    expect(productionTestSignInProblem('2026-12-09', now)).toMatch(/has passed/);
    expect(productionTestSignInProblem('2026-12-10', Date.parse('2026-12-11T00:00:00Z'))).toMatch(
      /has passed/,
    );
    expect(productionTestSignInProblem(undefined, now)).toMatch(/refused/);
  });

  it('caps the settings cache at 60 s (REQ-PLAT-004)', () => {
    expect(() => loadEnv({ ...base, SETTINGS_CACHE_MS: '120000' })).toThrow(EnvError);
  });

  it('checks storage by provider when deployed (D-RW-03)', () => {
    const deployed = {
      ...base,
      ...deployedKeys,
      APP_ENV: 'production',
      DATABASE_URL: 'postgres://u@db.example:5432/tatva?sslmode=require',
      SENTRY_DSN: 'https://key@o0.ingest.sentry.io/1',
      TRUST_PROXY_HOPS: '1',
      SMS_PROVIDER: 'msg91',
      MSG91_AUTH_KEY: 'm'.repeat(20),
      MSG91_OTP_TEMPLATE_ID: 'tmpl-1',
    };
    const railwayKeys = {
      S3_ENDPOINT: 'https://t3.storageapi.dev',
      S3_ACCESS_KEY_ID: 'tid_abc',
      S3_SECRET_ACCESS_KEY: 'x'.repeat(20),
    };
    // Railway Buckets (the default provider) need the https endpoint and both keys.
    expect(loadEnv({ ...deployed, ...railwayKeys }).S3_PROVIDER).toBe('railway');
    expect(() => loadEnv(deployed)).toThrow(/S3_ENDPOINT[\s\S]*S3_ACCESS_KEY_ID/);
    expect(() =>
      loadEnv({ ...deployed, ...railwayKeys, S3_ENDPOINT: 'http://s3.local:9000' }),
    ).toThrow(/S3_ENDPOINT/);
    // AWS uses the instance role: static keys or a custom endpoint are refused.
    expect(loadEnv({ ...deployed, S3_PROVIDER: 'aws' }).S3_PROVIDER).toBe('aws');
    expect(() => loadEnv({ ...deployed, ...railwayKeys, S3_PROVIDER: 'aws' })).toThrow(
      /S3_ACCESS_KEY_ID/,
    );
    expect(() => loadEnv({ ...base, S3_ACCESS_KEY_ID: 'abc' })).toThrow(/S3_SECRET_ACCESS_KEY/);
  });

  it('requires the verification keys when deployed, as a distinct pair (D-P7-02)', () => {
    const staging = {
      ...base,
      APP_ENV: 'staging',
      DATABASE_URL: 'postgres://u@db.example:5432/tatva?sslmode=require',
      TRUST_PROXY_HOPS: '2',
      SMS_PROVIDER: 'disabled',
      S3_ENDPOINT: 'https://t3.storageapi.dev',
      S3_ACCESS_KEY_ID: 'tid_abc',
      S3_SECRET_ACCESS_KEY: 'x'.repeat(20),
    };
    expect(() => loadEnv(staging)).toThrow(/VERIFICATION_ENC_KEY[\s\S]*VERIFICATION_HMAC_KEY/);
    expect(loadEnv({ ...staging, ...deployedKeys }).VERIFICATION_ENC_KEY_VERSION).toBe(1);
    // Locally the pair may be absent (or empty, as copied from .env.example), never half present.
    expect(loadEnv(base).VERIFICATION_ENC_KEY).toBeUndefined();
    expect(
      loadEnv({ ...base, VERIFICATION_ENC_KEY: '', VERIFICATION_HMAC_KEY: '' })
        .VERIFICATION_HMAC_KEY,
    ).toBeUndefined();
    expect(() =>
      loadEnv({ ...base, VERIFICATION_ENC_KEY: verificationKeys.VERIFICATION_ENC_KEY }),
    ).toThrow(/set both/);
    // Not base64 of 32 bytes; the same key for both jobs.
    expect(() => loadEnv({ ...base, ...deployedKeys, VERIFICATION_HMAC_KEY: 'short' })).toThrow(
      /VERIFICATION_HMAC_KEY: must be 32 bytes/,
    );
    expect(() =>
      loadEnv({
        ...base,
        ...deployedKeys,
        VERIFICATION_HMAC_KEY: verificationKeys.VERIFICATION_ENC_KEY,
      }),
    ).toThrow(/must differ/);
  });

  it('parses earlier encryption keys by version and names no value when they are wrong', () => {
    const old = Buffer.alloc(32, 5).toString('base64');
    const env = loadEnv({
      ...base,
      ...deployedKeys,
      VERIFICATION_ENC_KEY_VERSION: '2',
      VERIFICATION_ENC_KEY_PREVIOUS: `1:${old}`,
    });
    expect(parsePreviousKeys(env.VERIFICATION_ENC_KEY_PREVIOUS)).toEqual([
      { version: 1, key: Buffer.alloc(32, 5) },
    ]);
    expect(() =>
      loadEnv({ ...base, ...deployedKeys, VERIFICATION_ENC_KEY_PREVIOUS: `1:${old}` }),
    ).toThrow(/versions must differ/);
    try {
      loadEnv({ ...base, ...deployedKeys, VERIFICATION_ENC_KEY_PREVIOUS: 'oops-secret-ish' });
      expect.unreachable();
    } catch (err) {
      expect((err as Error).message).toMatch(/VERIFICATION_ENC_KEY_PREVIOUS: each entry/);
      expect((err as Error).message).not.toContain('oops-secret-ish');
    }
    expect(() => loadEnv({ ...base, VERIFICATION_ENC_KEY_PREVIOUS: `1:${old}` })).toThrow(
      /needs VERIFICATION_ENC_KEY/,
    );
  });

  it('requires the discovery keys when deployed, as a distinct pair (D-P8-08, D-P8-24)', () => {
    const staging = {
      ...base,
      ...verificationKeys,
      APP_ENV: 'staging',
      DATABASE_URL: 'postgres://u@db.example:5432/tatva?sslmode=require',
      TRUST_PROXY_HOPS: '2',
      SMS_PROVIDER: 'disabled',
      S3_ENDPOINT: 'https://t3.storageapi.dev',
      S3_ACCESS_KEY_ID: 'tid_abc',
      S3_SECRET_ACCESS_KEY: 'x'.repeat(20),
    };
    expect(() => loadEnv(staging)).toThrow(/DISCOVERY_CURSOR_KEY[\s\S]*WEB_FORWARD_SECRET/);
    expect(() =>
      loadEnv({
        ...staging,
        ...discoveryKeys,
        WEB_FORWARD_SECRET: discoveryKeys.DISCOVERY_CURSOR_KEY,
      }),
    ).toThrow(/WEB_FORWARD_SECRET/);
    expect(loadEnv({ ...staging, ...discoveryKeys }).WEBSITE_ORIGINS).toEqual([]);
    expect(loadEnv({ ...staging, ...discoveryKeys }).PUBLIC_WEB_URL).toBe(
      'https://edge-staging.example',
    );
    expect(
      loadEnv({ ...base, WEBSITE_ORIGINS: 'https://tatva.in, https://www.tatva.in' })
        .WEBSITE_ORIGINS,
    ).toEqual(['https://tatva.in', 'https://www.tatva.in']);
    expect(loadEnv(base).DISCOVERY_CURSOR_KEY).toBeUndefined();
  });
});

describe('DATABASE_POOL_MAX', () => {
  it('leaves room for the old and the new api together during a release', () => {
    const poolerConnectionsPerLogin = 15;
    expect(loadEnv(base).DATABASE_POOL_MAX * 2).toBeLessThanOrEqual(poolerConnectionsPerLogin);
  });

  it('can still be set by hand', () => {
    expect(loadEnv({ ...base, DATABASE_POOL_MAX: '4' }).DATABASE_POOL_MAX).toBe(4);
  });
});
