import 'reflect-metadata';
import type { Type } from '@nestjs/common';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import { createTempDatabase } from '@tatva/db/testing';
import { Redis } from 'ioredis';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.factory';
import { SettingsService } from '../src/modules/settings/settings.service';

export type TempDb = Awaited<ReturnType<typeof createTempDatabase>>;

export interface Harness {
  app: NestExpressApplication;
  db: TempDb;
  valkey: Redis;
  settings: SettingsService;
  close(): Promise<void>;
}

const VALKEY_BASE = process.env.TEST_VALKEY_URL ?? 'redis://127.0.0.1:6380';

/**
 * Boots the real AppModule (plus optional test-only controllers) against a fresh migrated
 * and seeded PostgreSQL database and a dedicated Valkey logical database.
 */
export async function createHarness(
  options: { controllers?: Type[]; valkeyDb?: number } = {},
): Promise<Harness> {
  const db = await createTempDatabase();
  const valkeyUrl = `${VALKEY_BASE}/${options.valkeyDb ?? 9}`;
  const valkey = new Redis(valkeyUrl);
  await valkey.flushdb();

  Object.assign(process.env, {
    APP_ENV: 'test',
    DATABASE_URL: db.url,
    VALKEY_URL: valkeyUrl,
    LOG_LEVEL: 'silent',
    SETTINGS_CACHE_MS: '0',
    TRUST_PROXY_HOPS: '0',
    OTP_HMAC_KEY: 'test-only-otp-hmac-key-0123456789abcdef',
    SMS_PROVIDER: 'dev_log',
  });

  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.register({ controllers: options.controllers })],
  }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false });
  configureApp(app);
  await app.init();

  return {
    app,
    db,
    valkey,
    settings: app.get(SettingsService),
    async close() {
      await app.close();
      await valkey.quit();
      await db.drop();
    },
  };
}
