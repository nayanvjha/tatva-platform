import { Global, Inject, Injectable, Module, type OnApplicationShutdown } from '@nestjs/common';
import { createDb, type DbHandle } from '@tatva/db';
import {
  AI_QUEUE,
  CANVAS_EXPORT_QUEUE,
  EXPORT_QUEUE,
  MAINTENANCE_QUEUE,
  MEDIA_QUEUE,
  NOTIFICATIONS_QUEUE,
  Storage,
} from '@tatva/storage';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { FIELD_CRYPTO, FieldCrypto } from '../common/field-crypto';
import { ENV, loadEnv, type Env } from '../config/env';

export const DB = Symbol('DB');
export const VALKEY = Symbol('VALKEY');
export const STORAGE = Symbol('STORAGE');
export const MEDIA_JOBS = Symbol('MEDIA_JOBS');
export const MAINTENANCE_JOBS = Symbol('MAINTENANCE_JOBS');
export const AI_JOBS = Symbol('AI_JOBS');
export const EXPORT_JOBS = Symbol('EXPORT_JOBS');
export const CANVAS_EXPORT_JOBS = Symbol('CANVAS_EXPORT_JOBS');
/** W4.05: the worker's notifications queue; the API produces only the email verification mail. */
export const NOTIFICATION_JOBS = Symbol('NOTIFICATION_JOBS');

@Injectable()
class InfraShutdown implements OnApplicationShutdown {
  constructor(
    @Inject(DB) private readonly db: DbHandle,
    @Inject(VALKEY) private readonly valkey: Redis,
    @Inject(MEDIA_JOBS) private readonly media: Queue,
    @Inject(MAINTENANCE_JOBS) private readonly maintenance: Queue,
    @Inject(AI_JOBS) private readonly ai: Queue,
    @Inject(EXPORT_JOBS) private readonly exports: Queue,
    @Inject(CANVAS_EXPORT_JOBS) private readonly canvasExports: Queue,
    @Inject(NOTIFICATION_JOBS) private readonly notifications: Queue,
  ) {}

  async onApplicationShutdown(): Promise<void> {
    // A queue closed while its connection is still opening rejects that pending connect with
    // "Connection is closed" and nobody is listening (seen when an app starts and stops at once,
    // as in tests). Let each queue finish connecting first; a queue that cannot connect is
    // closed anyway.
    await Promise.allSettled([
      this.media.waitUntilReady(),
      this.maintenance.waitUntilReady(),
      this.ai.waitUntilReady(),
      this.exports.waitUntilReady(),
      this.canvasExports.waitUntilReady(),
      this.notifications.waitUntilReady(),
    ]);
    await Promise.allSettled([
      this.db.close(),
      this.valkey.quit(),
      this.media.close(),
      this.maintenance.close(),
      this.ai.close(),
      this.exports.close(),
      this.canvasExports.close(),
      this.notifications.close(),
    ]);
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
    {
      provide: STORAGE,
      inject: [ENV],
      useFactory: async (env: Env): Promise<Storage> => {
        const storage = new Storage(env);
        // The local S3 stand-in starts empty; AWS buckets come from Terraform.
        if (env.APP_ENV === 'local' || env.APP_ENV === 'test') await storage.ensureBuckets();
        return storage;
      },
    },
    {
      // J-12 producer (08 §2.7). Its own connection: BullMQ needs blocking-safe settings.
      provide: MEDIA_JOBS,
      inject: [ENV],
      useFactory: (env: Env): Queue =>
        new Queue(MEDIA_QUEUE, {
          connection: { url: env.VALKEY_URL, maxRetriesPerRequest: null },
          defaultJobOptions: {
            attempts: 5,
            backoff: { type: 'exponential', delay: 5_000 },
            removeOnComplete: 1_000,
            removeOnFail: 5_000,
          },
        }),
    },
    {
      // J-08 producer (D-P7-15): delayed SLA jobs on the worker's maintenance queue.
      provide: MAINTENANCE_JOBS,
      inject: [ENV],
      useFactory: (env: Env): Queue =>
        new Queue(MAINTENANCE_QUEUE, {
          connection: { url: env.VALKEY_URL, maxRetriesPerRequest: null },
          defaultJobOptions: {
            attempts: 5,
            backoff: { type: 'exponential', delay: 5_000 },
            removeOnComplete: 1_000,
            removeOnFail: 5_000,
          },
        }),
    },
    {
      // J-30 producer (MB-8). No BullMQ retries: J-30 runs its own retry ladder inside the run
      // (5 s, 20 s, 60 s on 429 and 5xx, 21/04 section 6.2) so a run is never started twice.
      provide: AI_JOBS,
      inject: [ENV],
      useFactory: (env: Env): Queue =>
        new Queue(AI_QUEUE, {
          connection: { url: env.VALKEY_URL, maxRetriesPerRequest: null },
          defaultJobOptions: { attempts: 1, removeOnComplete: 1_000, removeOnFail: 5_000 },
        }),
    },
    {
      // J-25 producer (A4, D-A4-30): board PDF exports on their own queue.
      provide: EXPORT_JOBS,
      inject: [ENV],
      useFactory: (env: Env): Queue =>
        new Queue(EXPORT_QUEUE, {
          connection: { url: env.VALKEY_URL, maxRetriesPerRequest: null },
          defaultJobOptions: { attempts: 2, removeOnComplete: 100, removeOnFail: 200 },
        }),
    },
    {
      // G-15: canvas exports on their own queue (concurrency 1 in the worker), so a long PDF never
      // holds board PDFs or plan sheets. Two attempts, as the exports queue.
      provide: CANVAS_EXPORT_JOBS,
      inject: [ENV],
      useFactory: (env: Env): Queue =>
        new Queue(CANVAS_EXPORT_QUEUE, {
          connection: { url: env.VALKEY_URL, maxRetriesPerRequest: null },
          defaultJobOptions: { attempts: 2, removeOnComplete: 100, removeOnFail: 200 },
        }),
    },
    {
      // W4.05 producer: the email verification mail (one job per person, id only; the worker
      // mints the code). Four attempts, as a notice email.
      provide: NOTIFICATION_JOBS,
      inject: [ENV],
      useFactory: (env: Env): Queue =>
        new Queue(NOTIFICATIONS_QUEUE, {
          connection: { url: env.VALKEY_URL, maxRetriesPerRequest: null },
          defaultJobOptions: {
            attempts: 4,
            backoff: { type: 'exponential', delay: 30_000 },
            removeOnComplete: { age: 3_600 },
            removeOnFail: { age: 14 * 86_400 },
          },
        }),
    },
    {
      // Verification field encryption and blind index (D-P7-02); keys from the environment.
      provide: FIELD_CRYPTO,
      inject: [ENV],
      useFactory: (env: Env): FieldCrypto => FieldCrypto.fromEnv(env),
    },
    InfraShutdown,
  ],
  exports: [
    ENV,
    DB,
    VALKEY,
    STORAGE,
    MEDIA_JOBS,
    MAINTENANCE_JOBS,
    AI_JOBS,
    EXPORT_JOBS,
    CANVAS_EXPORT_JOBS,
    NOTIFICATION_JOBS,
    FIELD_CRYPTO,
  ],
})
export class InfraModule {}
