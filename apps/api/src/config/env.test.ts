import { describe, expect, it } from 'vitest';
import { EnvError, loadEnv } from './env';

const base = {
  APP_ENV: 'local',
  DATABASE_URL: 'postgres://postgres@127.0.0.1:5433/tatva',
  VALKEY_URL: 'redis://127.0.0.1:6380',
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
      }).APP_ENV,
    ).toBe('production');
  });

  it('caps the settings cache at 60 s (REQ-PLAT-004)', () => {
    expect(() => loadEnv({ ...base, SETTINGS_CACHE_MS: '120000' })).toThrow(EnvError);
  });
});
