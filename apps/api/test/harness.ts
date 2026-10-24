import 'reflect-metadata';
import { randomBytes } from 'node:crypto';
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
    LOG_LEVEL: process.env.TEST_LOG_LEVEL ?? 'silent',
    SETTINGS_CACHE_MS: '0',
    TRUST_PROXY_HOPS: '0',
    OTP_HMAC_KEY: 'k'.repeat(40),
    SMS_PROVIDER: 'dev_log',
    STAFF_SECRET_KEY: Buffer.alloc(32, 7).toString('base64'),
    // Fresh random verification keys per harness (D-P7-02); never a fixed or real key.
    VERIFICATION_ENC_KEY: randomBytes(32).toString('base64'),
    VERIFICATION_ENC_KEY_VERSION: '1',
    VERIFICATION_HMAC_KEY: randomBytes(32).toString('base64'),
    // Fresh random discovery keys per harness (D-P8-08, D-P8-24).
    DISCOVERY_CURSOR_KEY: randomBytes(32).toString('base64'),
    WEB_FORWARD_SECRET: randomBytes(32).toString('base64'),
    WEBSITE_ORIGINS: 'http://website.localhost:3001',
    PUBLIC_WEB_URL: 'http://public.localhost:3000',
    ADMIN_ORIGINS: 'http://admin.localhost:3000',
    // The SeaweedFS S3 stand-in (pnpm local:up; a container in CI).
    S3_ENDPOINT: process.env.TEST_S3_ENDPOINT ?? 'http://127.0.0.1:9002',
    S3_PUBLIC_ENDPOINT: process.env.TEST_S3_ENDPOINT ?? 'http://127.0.0.1:9002',
    S3_FORCE_PATH_STYLE: 'true',
    S3_PRIVATE_BUCKET: 'tatva-test-private',
    S3_MEDIA_BUCKET: 'tatva-test-media',
    S3_ACCESS_KEY_ID: 'tatva-local',
    S3_SECRET_ACCESS_KEY: 'test-only-s3-secret',
  });

  const moduleRef = await Test.createTestingModule({
    imports: [AppModule.register({ controllers: options.controllers })],
  }).compile();
  const app = moduleRef.createNestApplication<NestExpressApplication>({ bodyParser: false });
  configureApp(app);
  await app.init();
  // Listen once, on 127.0.0.1 exactly (D-P8-132). Left alone, supertest calls `listen(0)` on
  // every request on all interfaces and then connects to 127.0.0.1; on macOS another local
  // process listening on 127.0.0.1 at that port takes the request (a foreign 401 or 400, or a
  // hang-up). Owning the exact address makes such a bind fail and keeps one server per file.
  await app.listen(0, '127.0.0.1');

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
