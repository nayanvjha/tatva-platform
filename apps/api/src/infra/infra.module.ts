import { Global, Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import { createDb, type DbHandle } from '@tatva/db';
import { Redis } from 'ioredis';
import { ENV, loadEnv, type Env } from '../config/env';

export const DB = Symbol('DB');
export const VALKEY = Symbol('VALKEY');

@Injectable()
class InfraShutdown implements OnApplicationShutdown {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(VALKEY) private readonly valkey: Redis,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    await Promise.allSettled([this.db.close(), this.valkey.quit()]);
  }
}

/** Environment, PostgreSQL and Valkey, shared by every module. */
@Global()
@Module({
  providers: [
    { provide: ENV, useFactory: (): Env => loadEnv() },
    {
      provide: DB,
      inject: [ENV],
      useFactory: (env: Env): DbHandle =>
        createDb({
          url: env.DATABASE_URL,
          max: env.DATABASE_POOL_MAX,
          applicationName: 'tatva-api',
        }),
    },
    {
      provide: VALKEY,
      inject: [ENV],
      useFactory: (env: Env): Redis =>
        new Redis(env.VALKEY_URL, {
          // Fail fast: a request must not hang on a dead Valkey. Rate limits fail open with an
          // error log (08 §1.13); OTP limits (P3) fail closed.
          maxRetriesPerRequest: 1,
          enableOfflineQueue: false,
          connectTimeout: 2_000,
          lazyConnect: false,
        }),
    },
    InfraShutdown,
  ],
  exports: [ENV, DB, VALKEY],
})
export class InfraModule {}
