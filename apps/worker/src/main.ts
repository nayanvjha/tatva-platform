import * as Sentry from '@sentry/node';
import { createDb } from '@tatva/db';
import {
  CROP_RENDER_JOB,
  FIRST_REPLY_STATS_JOB,
  MEDIA_QUEUE,
  PROCESS_FILE_JOB,
  Storage,
  VERIFICATION_SLA_JOB,
  type CropRenderData,
  type FirstReplyStatsData,
  type ProcessFileData,
  type VerificationSlaData,
} from '@tatva/storage';
import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import pino from 'pino';
import { loadWorkerEnv, type WorkerEnv } from './env';
import { DELETION_JOB, runDeletion } from './jobs/deletion';
import { runFirstReplyStats } from './jobs/first-reply';
import { LEAD_ERASURE_JOB, runLeadErasure } from './jobs/lead-erasure';
import { PURGE_JOB, runPurge } from './jobs/purge';
import { runSitemapRefresh, SITEMAP_REFRESH_JOB } from './jobs/sitemap';
import { runSlaCheck, runSlaSweep, VERIFICATION_SLA_SWEEP_JOB } from './jobs/verification-sla';
import { renderCrop } from './media/crop-render';
import {
  DevApproveModerator,
  DevMarkerModerator,
  RekognitionModerator,
  StaffReviewModerator,
  type ImageModerator,
} from './media/moderation';
import { processFile } from './media/process-file';
import { FILE_PURGE_JOB, runFilePurge } from './media/purge-files';
import { PORTFOLIO_PURGE_JOB, runPortfolioPurge } from './media/purge-portfolio';
import { runSizesBackfill, SIZES_BACKFILL_JOB } from './media/sizes-backfill';
import { QUEUE, SCHEDULE } from './queues';

async function main(): Promise<void> {
  const env = loadWorkerEnv();
  const log = pino({
    level: env.LOG_LEVEL,
    base: { service: 'tatva-worker', release: env.RELEASE },
  });
  if (env.SENTRY_DSN) {
    Sentry.init({
      dsn: env.SENTRY_DSN,
      environment: env.APP_ENV,
      release: env.RELEASE,
      sendDefaultPii: false,
    });
  }

  const db = createDb({ url: env.DATABASE_URL, max: 4, applicationName: 'tatva-worker' });
  // BullMQ workers need maxRetriesPerRequest: null (blocking commands must not time out).
  const connection = new Redis(env.VALKEY_URL, { maxRetriesPerRequest: null });

  const storage = new Storage(env);
  if (env.APP_ENV === 'local' || env.APP_ENV === 'test') await storage.ensureBuckets();
  const moderators: Record<WorkerEnv['MODERATION_PROVIDER'], () => ImageModerator> = {
    staff_review: () => new StaffReviewModerator(),
    rekognition: () => new RekognitionModerator(env.REKOGNITION_REGION),
    dev_approve: () => new DevApproveModerator(),
    dev_marker: () => new DevMarkerModerator(),
  };
  const moderator = moderators[env.MODERATION_PROVIDER]();

  const maintenance = new Queue(QUEUE.maintenance, { connection });
  await maintenance.upsertJobScheduler(
    FILE_PURGE_JOB,
    { pattern: SCHEDULE.hourly, tz: 'UTC' },
    { name: FILE_PURGE_JOB, opts: { removeOnComplete: 100, removeOnFail: 500 } },
  );
  await maintenance.upsertJobScheduler(
    PURGE_JOB,
    { pattern: SCHEDULE.hourly, tz: 'UTC' },
    {
      name: PURGE_JOB,
      opts: { removeOnComplete: 100, removeOnFail: 500 },
    },
  );
  await maintenance.upsertJobScheduler(
    PORTFOLIO_PURGE_JOB,
    { pattern: SCHEDULE.daily, tz: 'UTC' },
    { name: PORTFOLIO_PURGE_JOB, opts: { removeOnComplete: 100, removeOnFail: 500 } },
  );
  await maintenance.upsertJobScheduler(
    DELETION_JOB,
    { pattern: SCHEDULE.every15min, tz: 'UTC' },
    {
      name: DELETION_JOB,
      opts: { removeOnComplete: 100, removeOnFail: 500 },
    },
  );

  // J-08 sweeper (D-P7-15): catches any delayed SLA job that was lost.
  await maintenance.upsertJobScheduler(
    VERIFICATION_SLA_SWEEP_JOB,
    { pattern: SCHEDULE.every15min, tz: 'UTC' },
    { name: VERIFICATION_SLA_SWEEP_JOB, opts: { removeOnComplete: 100, removeOnFail: 500 } },
  );

  // P8: sitemap refresh and the derivative size backfill (hourly), J-18 lead erasure (daily).
  for (const [name, pattern] of [
    [SITEMAP_REFRESH_JOB, SCHEDULE.hourly],
    [SIZES_BACKFILL_JOB, SCHEDULE.hourly],
    [LEAD_ERASURE_JOB, SCHEDULE.daily],
  ] as const) {
    await maintenance.upsertJobScheduler(
      name,
      { pattern, tz: 'UTC' },
      { name, opts: { removeOnComplete: 100, removeOnFail: 500 } },
    );
  }
  // Fill the sitemap cache once at start, so the first crawl after a deploy needs no rebuild.
  await maintenance.add(SITEMAP_REFRESH_JOB, {}, { removeOnComplete: 100, removeOnFail: 500 });

  const worker = new Worker(
    QUEUE.maintenance,
    async (job) => {
      if (job.name === PURGE_JOB) {
        const result = await runPurge(db.sql);
        log.info({ job: job.name, ...result }, 'purge completed');
        return result;
      }
      if (job.name === FILE_PURGE_JOB) {
        const result = await runFilePurge(db.sql, storage);
        log.info({ job: job.name, ...result }, 'file purge completed');
        return result;
      }
      if (job.name === PORTFOLIO_PURGE_JOB) {
        const result = await runPortfolioPurge(db.sql);
        log.info({ job: job.name, ...result }, 'portfolio purge completed');
        return result;
      }
      if (job.name === DELETION_JOB) {
        const result = await runDeletion(db.sql);
        log.info({ job: job.name, ...result }, 'deletion completed');
        return result;
      }
      if (job.name === SITEMAP_REFRESH_JOB) {
        const result = await runSitemapRefresh(db.sql, connection);
        log.info({ job: job.name, ...result }, 'sitemap refreshed');
        return result;
      }
      if (job.name === SIZES_BACKFILL_JOB) {
        const result = await runSizesBackfill(db.sql, storage);
        log.info({ job: job.name, ...result }, 'derivative sizes backfilled');
        return result;
      }
      if (job.name === LEAD_ERASURE_JOB) {
        const result = await runLeadErasure(db.sql);
        log.info({ job: job.name, ...result }, 'lead contacts erased');
        return result;
      }
      if (job.name === VERIFICATION_SLA_JOB) {
        const result = await runSlaCheck(db.sql, job.data as VerificationSlaData);
        log.info({ job: job.name, ...result }, 'verification sla checked');
        return result;
      }
      if (job.name === FIRST_REPLY_STATS_JOB) {
        const { professionalId } = job.data as FirstReplyStatsData;
        const result = await runFirstReplyStats(db.sql, professionalId);
        log.info({ job: job.name, ...result }, 'first-reply statistics updated');
        return result;
      }
      if (job.name === VERIFICATION_SLA_SWEEP_JOB) {
        const result = await runSlaSweep(db.sql);
        log.info({ job: job.name, ...result }, 'verification sla sweep completed');
        return result;
      }
      throw new Error(`unknown job ${job.name}`);
    },
    { connection, concurrency: 1 },
  );
  // J-12: two files at a time keeps sharp's memory bounded on a small box.
  const media = new Worker<ProcessFileData | CropRenderData>(
    MEDIA_QUEUE,
    async (job) => {
      if (job.name === PROCESS_FILE_JOB) {
        const { fileId } = job.data as ProcessFileData;
        const outcome = await processFile({ sql: db.sql, storage, moderator, log }, fileId);
        log.info({ job: job.name, fileId, ...outcome }, 'file processed');
        return outcome;
      }
      if (job.name === CROP_RENDER_JOB) {
        const { imageId, version } = job.data as CropRenderData;
        const outcome = await renderCrop({ sql: db.sql, storage, log }, imageId, version);
        log.info({ job: job.name, imageId, ...outcome }, 'crop render done');
        return outcome;
      }
      throw new Error(`unknown job ${job.name}`);
    },
    { connection, concurrency: 2 },
  );
  media.on('failed', (job, err) => {
    log.error({ job: job?.name, err: { type: err.name, message: err.message } }, 'job failed');
    Sentry.captureException(err);
  });

  worker.on('failed', (job, err) => {
    log.error({ job: job?.name, err: { type: err.name, message: err.message } }, 'job failed');
    Sentry.captureException(err);
  });

  log.info({ queues: [...Object.values(QUEUE), MEDIA_QUEUE] }, 'worker started');

  const shutdown = async (signal: string) => {
    log.info({ signal }, 'worker stopping');
    await worker.close();
    await media.close();
    await maintenance.close();
    await connection.quit();
    await db.close();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err: unknown) => {
  process.stderr.write(
    `worker failed to start: ${err instanceof Error ? err.message : String(err)}\n`,
  );
  process.exit(1);
});
