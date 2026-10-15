import { describe, expect, it } from 'vitest';
import { EnvError, loadEnv } from './env';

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

describe('loadEnv', () => {
  it('parses a valid local environment with defaults', () => {
    const env = loadEnv(base);
    expect(env.PORT).toBe(4000);
    expect(env.SETTINGS_CACHE_MS).toBe(60_000);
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

  it('lets staging run without SMS or Sentry, never production (D-RW-08)', () => {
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

  it('caps the settings cache at 60 s (REQ-PLAT-004)', () => {
    expect(() => loadEnv({ ...base, SETTINGS_CACHE_MS: '120000' })).toThrow(EnvError);
  });

  it('checks storage by provider when deployed (D-RW-03)', () => {
    const deployed = {
      ...base,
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
});
