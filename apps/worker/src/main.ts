import * as Sentry from '@sentry/node';
import { REDESIGN_EXPORT_SWEEP_AFTER_MINUTES } from '@tatva/contracts';
import {
  parseSmsTemplates,
  scrubReportBreadcrumb,
  scrubReportEvent,
  smsAppLink,
} from '@tatva/core';
import { createDb, runSpineIntegrityReport } from '@tatva/db';
import {
  CATALOGUE_INGEST_JOB,
  catalogueIngestJobId,
  type CatalogueIngestData,
  CROP_RENDER_JOB,
  FIRST_REPLY_STATS_JOB,
  LIBRARY_IMPORT_JOB,
  type LibraryImportData,
  MEDIA_QUEUE,
  PROCESS_FILE_JOB,
  DESIGN_ASSET_VALIDATE_JOB,
  type DesignAssetValidateData,
  REMOVAL_PURGE_JOB,
  type RemovalPurgeData,
  Storage,
  VERIFICATION_SLA_JOB,
  type CropRenderData,
  type FirstReplyStatsData,
  type ProcessFileData,
  type VerificationSlaData,
} from '@tatva/storage';
import { DelayedError, Queue, Worker } from 'bullmq';
import { type FailureDeps, onFinalFailure } from './failures';
import { startHealth } from './health';
import { Redis } from 'ioredis';
import pino from 'pino';
import { loadWorkerEnv, type WorkerEnv } from './env';
import { DELETION_JOB, runDeletion } from './jobs/deletion';
import { BOARD_EXPORT_SWEEP_JOB, runBoardExport, runBoardExportSweep } from './jobs/board-export';
import {
  markFailed as markCanvasExportFailed,
  runCanvasExport,
  runCanvasExportSweep,
} from './jobs/canvas-export';
import { runA3Set } from './jobs/a3-set';
import { runCabinetSchedule } from './jobs/cabinet-schedule';
import { PLAN_SHEETS_SWEEP_JOB, runPlanSheets, runPlanSheetsSweep } from './jobs/plan-sheets';
import { runProjectExport, runProjectExportSweep } from './jobs/project-export';
import { runSpatialSnapshot } from './jobs/spatial-snapshot';
import {
  REDESIGN_EXPORT_SWEEP_JOB,
  runRedesignExport,
  runRedesignExportSweep,
} from './jobs/redesign-export';
import { runFirstReplyStats } from './jobs/first-reply';
import { ANALYTICS_RETENTION_JOB, runAnalyticsRetention } from './jobs/analytics-retention';
import { JOB_FAILURES_PURGE_JOB, runJobFailuresPurge } from './jobs/job-failures-purge';
import { runStudioColourFamilies, STUDIO_COLOUR_FAMILIES_JOB } from './jobs/studio-colour-families';
import { runStudioSearchPopular, STUDIO_SEARCH_POPULAR_JOB } from './jobs/studio-search-popular';
import {
  IDEAS_FEED_ORDER_JOB,
  readFeedOrderSetting,
  requestFeedOrderRefresh,
  runIdeasFeedOrder,
} from './jobs/ideas-feed-order';
import { LEAD_ERASURE_JOB, runLeadErasure } from './jobs/lead-erasure';
import { PURGE_JOB, runPurge } from './jobs/purge';
import {
  duePushIds,
  enqueuePush,
  PUSH_CHANNEL,
  PUSH_RECEIPTS_JOB,
  PUSH_SWEEP_JOB,
} from './jobs/push';
import { EMAIL_SWEEP_JOB } from './jobs/email';
import { SMS_SWEEP_JOB } from './jobs/sms';
import {
  DisabledNoticeSmsSender,
  FakeNoticeSmsSender,
  Msg91NoticeSender,
  type NoticeSmsSender,
} from './notify/sms/sms-sender';
import { notificationProcessor, onNotificationJobFailed } from './jobs/notifications-worker';
import {
  DisabledEmailSender,
  type EmailSender,
  FakeEmailSender,
} from './notify/email/email-sender';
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
import { runDesignAssetValidate } from './media/design-asset-validate';
import { FINISHES_SEED_CHECK_JOB, runFinishesSeedCheck } from './jobs/finishes-seed-check';
import { runAiOutputModerationBackfill } from './media/ai-output-moderation';
import {
  DisabledPushProvider,
  ExpoPushProvider,
  FakePushProvider,
  type PushProvider,
} from './push/provider';
import { FILE_PURGE_JOB, runFilePurge } from './media/purge-files';
import { LICENCE_REVIEW_JOB, runLicenceReview } from './content/licence-review';
import { LIBRARY_EXPIRY_JOB, runLibraryExpirySweep } from './content/library-expiry';
import { COLLECTIONS_SCHEDULE_JOB, runCollectionsSchedule } from './content/collections-schedule';
import { COLLECTIONS_TRENDING_JOB, runCollectionsTrending } from './content/collections-trending';
import {
  PROJECT_SPINE_BACKFILL_JOB,
  runProjectSpineBackfill,
} from './content/project-spine-backfill';
import { PROJECT_JOB_BACKFILL_JOB, runProjectJobBackfill } from './content/project-job-backfill';
import { APPROVALS_BACKFILL_JOB, runApprovalsBackfill } from './content/approvals-backfill';
import { PLAN_LOCKS_BACKFILL_JOB, runPlanLocksBackfill } from './content/plan-locks-backfill';
import { runDrawingIssue } from './jobs/drawing-issue';
import {
  CANVAS_BOARD_MIGRATION_JOB,
  runCanvasBoardMigration,
} from './content/canvas-board-migration';
import { runLibraryImport, type ProviderRegistry } from './content/library-import';
import { runCatalogueIngest } from './catalogue/ingest';
import {
  CATALOGUE_HELD_SHEET_SWEEP_JOB,
  runCatalogueHeldSheetSweep,
} from './catalogue/held-sheet-sweep';
import { runRemovalPurge } from './content/removal-purge';
import { REMOVAL_SLA_SWEEP_JOB, runRemovalSlaSweep } from './content/removal-sla';
import { PORTFOLIO_PURGE_JOB, runPortfolioPurge } from './media/purge-portfolio';
import { FEATURES_BACKFILL_JOB, runFeaturesBackfill } from './media/backfill-features';
import { runSizesBackfill, SIZES_BACKFILL_JOB } from './media/sizes-backfill';
import { createAiRegistry } from '@tatva/ai';
import { runGeomExport } from './exports/geom-export';
import { createWorkerExecutors } from './geometry/executor/registry';
import { runGeomCacheSweep } from './geometry/cache-sweep';
import { runGeomEval } from './geometry/geom-eval';
import { GEOM_REAPER_PATTERN, runGeomReaper } from './geometry/reaper';
import {
  AI_QUALITY_CHECK_JOB,
  AI_OUTPUT_MODERATION_BACKFILL_JOB,
  type AiOutputModerationBackfillData,
  AI_QUEUE,
  AI_RETENTION_JOB,
  AI_RUN_JOB,
  AI_TAG_SUGGEST_JOB,
  AI_USAGE_RESET_JOB,
  BOARD_EXPORT_JOB,
  GEOM_CACHE_SWEEP_JOB,
  GEOM_EVAL_JOB,
  GEOM_REAPER_JOB,
  type GeomEvalData,
  CANVAS_EXPORT_JOB,
  CANVAS_EXPORT_QUEUE,
  CANVAS_EXPORT_SWEEP_JOB,
  type CanvasExportData,
  EXPORT_QUEUE,
  GEOM_EXPORT_JOB,
  PLAN_SHEETS_JOB,
  type PlanSheetsData,
  PROJECT_EXPORT_JOB,
  PROJECT_EXPORT_SWEEP_JOB,
  type ProjectExportData,
  A3_SET_JOB,
  CABINET_SCHEDULE_JOB,
  type CabinetScheduleData,
  type A3SetData,
  DRAWING_ISSUE_JOB,
  type DrawingIssueData,
  REDESIGN_EXPORT_JOB,
  type RedesignExportData,
  SPATIAL_SNAPSHOT_JOB,
  type SpatialSnapshotData,
  type AiRetentionData,
  type BoardExportData,
  type AiQualityCheckData,
  type AiRunData,
  type AiTagSuggestData,
} from '@tatva/storage';
import { AI_REAPER_JOB, AI_REAPER_PATTERN, runAiReaper } from './ai/reaper';
import { qualityCheckTargets, runQualityCheck } from './ai/quality-checks';
import { runAiJob } from './ai/run';
import { runAiRetention } from './ai/retention';
import { aiSettings } from './ai/settings';
import { runTagSuggest } from './ai/tag-suggest';
import { runAiUsageReset } from './ai/usage-reset';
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
      tracesSampleRate: 0,
      // MVP-T30: the same scrubbing as the API and the phone.
      beforeSend: (event) => scrubReportEvent(event),
      beforeBreadcrumb: (b) => scrubReportBreadcrumb(b),
    });
  }

  const db = createDb({ url: env.DATABASE_URL, max: 4, applicationName: 'tatva-worker' });
  // G-26 (TD-13, TD-14): every queue's final failures go to `job_failures` and Sentry.
  const failDeps: FailureDeps = {
    sql: db.sql,
    log,
    capture: (err, ctx) =>
      Sentry.withScope((scope) => {
        scope.setTags({ queue: ctx.queue, job: ctx.job, error_class: ctx.error_class });
        Sentry.captureException(err);
      }),
  };
  // BullMQ workers need maxRetriesPerRequest: null (blocking commands must not time out).
  const connection = new Redis(env.VALKEY_URL, { maxRetriesPerRequest: null });
  // G-26 (TD-12): heartbeat and the internal /healthz listener (only when a port is set).
  const health = env.WORKER_HEALTH_PORT
    ? startHealth({ redis: connection, sql: db.sql }, env.WORKER_HEALTH_PORT)
    : null;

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
    // MB-2 J-33: WebP rungs and image features for files processed before MB-2.
    [FEATURES_BACKFILL_JOB, SCHEDULE.hourly],
    // MB-6: removal clocks every 15 minutes; J-34 licence review daily (exits while disabled).
    [REMOVAL_SLA_SWEEP_JOB, SCHEDULE.every15min],
    [BOARD_EXPORT_SWEEP_JOB, SCHEDULE.every15min],
    // S2 W4.02: handover packs left queued or rendering for 30 minutes are marked stuck.
    [PROJECT_EXPORT_SWEEP_JOB, SCHEDULE.every15min],
    // G-15: canvas export files past `features.canvas_export.sweep_after_minutes` (not ones saved to a project).
    [CANVAS_EXPORT_SWEEP_JOB, SCHEDULE.every15min],
    // DS-063 J-39: drawing sheet PDFs older than `features.plan_sheets.sweep_after_minutes`.
    [PLAN_SHEETS_SWEEP_JOB, SCHEDULE.every15min],
    // EC-011a J-41: redesign PNGs older than the sweep age (D-EC-11A05).
    [REDESIGN_EXPORT_SWEEP_JOB, SCHEDULE.every15min],
    [LICENCE_REVIEW_JOB, SCHEDULE.daily],
    // TC3.4 J-35: library expiry hourly, whatever the external switch (D-TC-50).
    [LIBRARY_EXPIRY_JOB, SCHEDULE.hourly],
    // G-06 J-49: scheduled and seasonal collections publish and unpublish on time; a live collection
    // that fell below the thin-page rule comes down. Every 15 minutes is the nearest existing pattern.
    [COLLECTIONS_SCHEDULE_JOB, SCHEDULE.every15min],
    // G-07 J-54: the Trending ranking from real saves and views; nothing below the threshold.
    [COLLECTIONS_TRENDING_JOB, SCHEDULE.hourly],
    // G-10 J-55: links existing plans, room designs and boards into projects; idle while the switch is off.
    [PROJECT_SPINE_BACKFILL_JOB, SCHEDULE.hourly],
    // W0.03: jobs onto home projects (mode in ops.project_job_backfill: off, dry_run, live), with the
    // spine integrity report logged after each run.
    [PROJECT_JOB_BACKFILL_JOB, SCHEDULE.daily],
    // W0.04: approvals rows for decisions made before the record (mode in ops.approvals_backfill).
    [APPROVALS_BACKFILL_JOB, SCHEDULE.daily],
    // W1.07: project design locks onto their plans (dry_run until staff set live).
    [PLAN_LOCKS_BACKFILL_JOB, SCHEDULE.daily],
    // G-13 J-56: A4 boards become canvas documents (only while features.canvas_web is on).
    [CANVAS_BOARD_MIGRATION_JOB, SCHEDULE.hourly],
    [LEAD_ERASURE_JOB, SCHEDULE.daily],
    // P15: analytics retention (13 months; unlinked guest ids after 30 days).
    [ANALYTICS_RETENTION_JOB, SCHEDULE.daily],
    // G-26 gap: handled dead-letter rows older than ops.job_failures.retention_days; open rows stay.
    [JOB_FAILURES_PURGE_JOB, SCHEDULE.daily],
    // EC-020 (D-EC-2003): supplier sheets held by old failed, cancelled or trial imports.
    [CATALOGUE_HELD_SHEET_SWEEP_JOB, SCHEDULE.daily],
    // TC-4b J-37: popular Studio search chips and chip pairs (D-TC-66, D-TC-67).
    [STUDIO_SEARCH_POPULAR_JOB, SCHEDULE.daily],
    // TC-4b J-38: measured colour families for the colour facet (D-TC-69), whatever the switch.
    [STUDIO_COLOUR_FAMILIES_JOB, SCHEDULE.hourly],
    // AHS-P02.9: old failed geometry rows and unused preview files (doc 26 section 8).
    [GEOM_CACHE_SWEEP_JOB, SCHEDULE.daily],
    // AHS-P02.9: geometry rows a dead or stuck worker left running or queued (J-42's cadence).
    [GEOM_REAPER_JOB, GEOM_REAPER_PATTERN],
  ] as const) {
    await maintenance.upsertJobScheduler(
      name,
      { pattern, tz: 'UTC' },
      { name, opts: { removeOnComplete: 100, removeOnFail: 500 } },
    );
  }
  // TC14.3 J-23 (D-TC-106): the Ideas order keys every `ideas.feed_order.refresh_seconds` (read at
  // start; the job itself exits while the switch is off).
  const feedOrder = await readFeedOrderSetting(db.sql);
  await maintenance.upsertJobScheduler(
    IDEAS_FEED_ORDER_JOB,
    { every: feedOrder.refresh_seconds * 1000 },
    { name: IDEAS_FEED_ORDER_JOB, opts: { removeOnComplete: 100, removeOnFail: 500 } },
  );
  // ARD 03A J-42 (D-ARD-05): the stuck-run reaper every 5 minutes, on the maintenance queue so a
  // full AI queue (four stuck jobs) cannot hold it up. It reads the `ai` queue for each run's job.
  await maintenance.upsertJobScheduler(
    AI_REAPER_JOB,
    { pattern: AI_REAPER_PATTERN, tz: 'UTC' },
    { name: AI_REAPER_JOB, opts: { removeOnComplete: 100, removeOnFail: 500 } },
  );
  log.info({ job: AI_REAPER_JOB, pattern: AI_REAPER_PATTERN }, 'j42 ai reaper scheduled');
  const aiJobsForReaper = new Queue(AI_QUEUE, { connection });
  // An active job's lock key carries a TTL its worker keeps renewing; no TTL left means no worker.
  const aiLockFresh = async (jobId: string) => {
    const client = (await aiJobsForReaper.client) as unknown as {
      pttl(key: string): Promise<number>;
    };
    return (await client.pttl(aiJobsForReaper.toKey(`${jobId}:lock`))) > 0;
  };
  // Fill the sitemap cache once at start, so the first crawl after a deploy needs no rebuild.
  await maintenance.add(SITEMAP_REFRESH_JOB, {}, { removeOnComplete: 100, removeOnFail: 500 });

  // J-36 (D-TC-51): no provider adapter is wired in Track C Part 3 and no provider key is read, so
  // every run that passes the other gates ends `no_adapter`. Tests use the fixture adapter only.
  const libraryProviders: ProviderRegistry = new Map();
  const mediaJobs = new Queue(MEDIA_QUEUE, { connection });
  // J-23 after a sweep that can change eligibility or licences: one debounced refresh. A lost
  // enqueue is logged only; the schedule refreshes anyway and the feed re-checks every row live.
  const feedOrderAfterSweep = async () => {
    try {
      await requestFeedOrderRefresh(maintenance);
    } catch (err) {
      log.error({ err: err instanceof Error ? err.message : 'unknown' }, 'j23 enqueue failed');
    }
  };
  const worker = new Worker(
    QUEUE.maintenance,
    async (job) => {
      if (job.name === FINISHES_SEED_CHECK_JOB) {
        const result = await runFinishesSeedCheck(db.sql);
        log.info({ job: job.name, ...result }, 'finishes seed checked');
        return result;
      }
      if (job.name === PURGE_JOB) {
        const result = await runPurge(db.sql);
        log.info({ job: job.name, ...result }, 'purge completed');
        return result;
      }
      if (job.name === GEOM_REAPER_JOB) {
        const result = await runGeomReaper(db.sql, { queue: aiJobsForReaper, log });
        log.info({ job: job.name, ...result }, 'geom reaper completed');
        return result;
      }
      if (job.name === GEOM_CACHE_SWEEP_JOB) {
        const result = await runGeomCacheSweep({ sql: db.sql, storage });
        log.info({ job: job.name, ...result }, 'geom cache sweep completed');
        return result;
      }
      if (job.name === AI_REAPER_JOB) {
        const result = await runAiReaper(db.sql, aiJobsForReaper, {
          lockFresh: aiLockFresh,
          log,
        });
        log.info({ job: job.name, ...result }, 'ai reaper completed');
        return result;
      }
      if (job.name === FILE_PURGE_JOB) {
        const result = await runFilePurge(db.sql, storage, 200, log);
        log.info({ job: job.name, ...result }, 'file purge completed');
        return result;
      }
      if (job.name === PORTFOLIO_PURGE_JOB) {
        const result = await runPortfolioPurge(db.sql);
        log.info({ job: job.name, ...result }, 'portfolio purge completed');
        await feedOrderAfterSweep();
        return result;
      }
      if (job.name === DELETION_JOB) {
        const result = await runDeletion(db.sql);
        log.info({ job: job.name, ...result }, 'deletion completed');
        await feedOrderAfterSweep();
        return result;
      }
      if (job.name === IDEAS_FEED_ORDER_JOB) {
        const result = await runIdeasFeedOrder(db.sql);
        log.info({ job: job.name, ...result }, 'ideas feed order refreshed');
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
      if (job.name === FEATURES_BACKFILL_JOB) {
        const result = await runFeaturesBackfill({ sql: db.sql, storage, log });
        log.info({ job: job.name, ...result }, 'image features backfilled');
        return result;
      }
      if (job.name === REMOVAL_SLA_SWEEP_JOB) {
        const result = await runRemovalSlaSweep(db.sql);
        log.info({ job: job.name, ...result }, 'removal sla sweep completed');
        return result;
      }
      if (job.name === LICENCE_REVIEW_JOB) {
        const result = await runLicenceReview(db.sql);
        log.info({ job: job.name, ...result }, 'licence review sweep completed');
        await feedOrderAfterSweep();
        return result;
      }
      if (job.name === COLLECTIONS_TRENDING_JOB) {
        const result = await runCollectionsTrending(db.sql, connection);
        log.info({ job: job.name, ...result }, 'collections trending completed');
        return result;
      }
      if (job.name === CANVAS_BOARD_MIGRATION_JOB) {
        const result = await runCanvasBoardMigration(db.sql);
        log.info(
          {
            job: job.name,
            documents: result.documents,
            elements: result.elements,
            skipped: result.skipped_placements.length,
            skipped_off: result.skipped_off,
          },
          'canvas board migration completed',
        );
        return result;
      }
      if (job.name === PLAN_LOCKS_BACKFILL_JOB) {
        const result = await runPlanLocksBackfill(db.sql);
        log.info({ job: job.name, ...result }, 'plan locks backfill completed');
        return result;
      }
      if (job.name === APPROVALS_BACKFILL_JOB) {
        const result = await runApprovalsBackfill(db.sql);
        log.info({ job: job.name, ...result }, 'approvals backfill completed');
        return result;
      }
      if (job.name === PROJECT_JOB_BACKFILL_JOB) {
        const result = await runProjectJobBackfill(db.sql);
        const integrity = await runSpineIntegrityReport(db.sql);
        log.info(
          {
            job: job.name,
            mode: result.mode,
            linked: result.linked.length,
            ambiguous: result.ambiguous.length,
            unlinked: result.unlinked.length,
            erased: result.erased,
            integrity,
          },
          'project job backfill completed',
        );
        return { ...result, integrity };
      }
      if (job.name === PROJECT_SPINE_BACKFILL_JOB) {
        const result = await runProjectSpineBackfill(db.sql);
        log.info({ job: job.name, ...result }, 'project spine backfill completed');
        return result;
      }
      if (job.name === COLLECTIONS_SCHEDULE_JOB) {
        const result = await runCollectionsSchedule(db.sql);
        log.info({ job: job.name, ...result }, 'collections schedule completed');
        return result;
      }
      if (job.name === LIBRARY_EXPIRY_JOB) {
        const result = await runLibraryExpirySweep(db.sql);
        log.info({ job: job.name, ...result }, 'library expiry sweep completed');
        await feedOrderAfterSweep();
        return result;
      }
      if (job.name === LIBRARY_IMPORT_JOB) {
        const result = await runLibraryImport(
          {
            sql: db.sql,
            storage,
            providers: libraryProviders,
            env: {
              APP_ENV: env.APP_ENV,
              NODE_ENV: process.env.NODE_ENV,
              RAILWAY_ENVIRONMENT_NAME: process.env.RAILWAY_ENVIRONMENT_NAME,
            },
            enqueueProcess: async (fileId) => {
              await mediaJobs.add(PROCESS_FILE_JOB, { fileId }, { jobId: `j12-${fileId}` });
            },
            log,
          },
          job.data as LibraryImportData,
        );
        log.info({ job: job.name, ...result }, 'library import run finished');
        return result;
      }
      if (job.name === CATALOGUE_INGEST_JOB) {
        // J-40 (EC-005, D-EC-05): fetches only under the source's own address and permission.
        const data = job.data as CatalogueIngestData;
        const result = await runCatalogueIngest(
          {
            sql: db.sql,
            storage,
            enqueueProcess: async (fileId) => {
              await mediaJobs.add(PROCESS_FILE_JOB, { fileId }, { jobId: `j12-${fileId}` });
            },
            requeue: async (next, attempt, delayMs) => {
              await maintenance.add(CATALOGUE_INGEST_JOB, next, {
                jobId: catalogueIngestJobId(next.jobId, attempt, next.continuation ?? 0),
                delay: delayMs,
                attempts: 1,
                removeOnComplete: 100,
                removeOnFail: 500,
              });
            },
            log,
          },
          data,
        );
        log.info({ job: job.name, ...result }, 'catalogue import run finished');
        return result;
      }
      if (job.name === CATALOGUE_HELD_SHEET_SWEEP_JOB) {
        const result = await runCatalogueHeldSheetSweep(db.sql);
        log.info({ job: job.name, ...result }, 'held catalogue sheets cleared');
        return result;
      }
      if (job.name === JOB_FAILURES_PURGE_JOB) {
        const result = await runJobFailuresPurge(db.sql);
        log.info({ job: job.name, ...result }, 'handled job failures purged');
        return result;
      }
      if (job.name === ANALYTICS_RETENTION_JOB) {
        const result = await runAnalyticsRetention(db.sql);
        log.info({ job: job.name, ...result }, 'analytics retention applied');
        return result;
      }
      if (job.name === STUDIO_COLOUR_FAMILIES_JOB) {
        const result = await runStudioColourFamilies(db.sql);
        log.info({ job: job.name, ...result }, 'studio colour families measured');
        return result;
      }
      if (job.name === STUDIO_SEARCH_POPULAR_JOB) {
        const result = await runStudioSearchPopular(db.sql);
        log.info({ job: job.name, ...result }, 'studio search popular rebuilt');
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
      if (job.name === CANVAS_EXPORT_SWEEP_JOB) {
        const [row] = await db.sql<{ minutes: number }[]>`
          SELECT coalesce((value->>'sweep_after_minutes')::int, 30) AS minutes
            FROM settings WHERE key = 'features.canvas_export'`;
        const result = await runCanvasExportSweep({ sql: db.sql, storage }, row?.minutes ?? 30);
        log.info({ job: job.name, ...result }, 'canvas export sweep completed');
        return result;
      }
      if (job.name === BOARD_EXPORT_SWEEP_JOB) {
        const [row] = await db.sql<{ minutes: number }[]>`
          SELECT coalesce((value->>'sweep_after_minutes')::int, 30) AS minutes
            FROM settings WHERE key = 'features.board_export'`;
        const result = await runBoardExportSweep({ sql: db.sql, storage }, row?.minutes ?? 30);
        log.info({ job: job.name, ...result }, 'board export sweep completed');
        return result;
      }
      if (job.name === PROJECT_EXPORT_SWEEP_JOB) {
        const result = await runProjectExportSweep({ sql: db.sql }, 30);
        log.info({ job: job.name, ...result }, 'handover pack sweep completed');
        return result;
      }
      if (job.name === PLAN_SHEETS_SWEEP_JOB) {
        const [row] = await db.sql<{ minutes: number }[]>`
          SELECT coalesce((value->>'sweep_after_minutes')::int, 30) AS minutes
            FROM settings WHERE key = 'features.plan_sheets'`;
        const result = await runPlanSheetsSweep({ sql: db.sql, storage }, row?.minutes ?? 30);
        log.info({ job: job.name, ...result }, 'plan sheets sweep completed');
        return result;
      }
      if (job.name === REDESIGN_EXPORT_SWEEP_JOB) {
        const result = await runRedesignExportSweep(
          { sql: db.sql, storage },
          REDESIGN_EXPORT_SWEEP_AFTER_MINUTES,
        );
        log.info({ job: job.name, ...result }, 'redesign export sweep completed');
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
  // MB-8 AI platform (prompt 09 section 7): one queue `ai` for J-30, J-31, J-32 and tag suggestions.
  // Fake adapter only until OD-02 and OD-03 are recorded (D-MB8-01). AI jobs use the `tatva_ai`
  // login when DATABASE_URL_AI is set.
  const aiDb = env.DATABASE_URL_AI
    ? createDb({ url: env.DATABASE_URL_AI, max: 4, applicationName: 'tatva-worker-ai' })
    : db;
  // D-EC-02 (EC-003): no fake adapter on staging or production; a fake route is refused there.
  // ARD 03B: env carries ANTHROPIC_API_KEY, GEMINI_API_KEY, OPENAI_API_KEY and FAL_KEY; each adapter
  // registers only with its own key.
  const registry = createAiRegistry(env.APP_ENV, env);
  const aiQueue = new Queue(AI_QUEUE, { connection });
  for (const name of [AI_RETENTION_JOB, AI_USAGE_RESET_JOB]) {
    await aiQueue.upsertJobScheduler(
      `${name}-daily`,
      { pattern: SCHEDULE.daily, tz: 'UTC' },
      { name, opts: { removeOnComplete: 100, removeOnFail: 500 } },
    );
  }
  const enqueueTagSuggest = async (fileId: string) => {
    if (!(await aiSettings.tagging(db.sql)).enabled) return;
    await aiQueue.add(AI_TAG_SUGGEST_JOB, { fileId } satisfies AiTagSuggestData, {
      jobId: `tag-suggest-${fileId}`,
      priority: 10,
      removeOnComplete: 1_000,
      removeOnFail: 5_000,
    });
  };
  const allowTestHooks = env.APP_ENV === 'local' || env.APP_ENV === 'test';
  // ARD 12: J-43 after J-30 stores image outputs, only while `ai.checks.enabled` is true. A failure
  // to queue is logged and never touches the run.
  const enqueueQualityChecks = async (runId: string, requestId?: string) => {
    try {
      for (const outputId of await qualityCheckTargets(aiDb.sql, runId)) {
        const data: AiQualityCheckData = requestId ? { outputId, requestId } : { outputId };
        await aiQueue.add(AI_QUALITY_CHECK_JOB, data, {
          jobId: `j43-${outputId}`,
          priority: 20,
          removeOnComplete: 1_000,
          removeOnFail: 5_000,
        });
      }
    } catch (err) {
      log.warn({ run_id: runId, err: { type: (err as Error).name } }, 'j43 not queued');
    }
  };
  // AHS-P02.4: geometry executors (Manifold in a sandboxed child process; `fake` never outside
  // local and test). Nothing queues `geom-eval` while `features.part_model` is off.
  const geometryExecutors = createWorkerExecutors(env.APP_ENV);
  const ai = new Worker<
    | AiRunData
    | AiRetentionData
    | AiTagSuggestData
    | AiQualityCheckData
    | AiOutputModerationBackfillData
    | GeomEvalData
  >(
    AI_QUEUE,
    async (job, token) => {
      if (job.name === AI_RUN_JOB) {
        const { runId, requestId } = job.data as AiRunData;
        // ARD 13 (D-ARD-20): one request id from the API request through this job's log lines,
        // its Sentry scope and every `ai_run_events.detail`.
        const jobLog = requestId ? log.child({ request_id: requestId }) : log;
        // ARD 03A (debt 10): a full capability moves the job to delayed; the run stays queued.
        const delay = async (ms: number): Promise<never> => {
          await job.moveToDelayed(Date.now() + ms, token);
          throw new DelayedError();
        };
        return Sentry.withScope(async (scope) => {
          if (requestId) scope.setTag('request_id', requestId);
          scope.setTag('ai_run_id', runId);
          const outcome = await runAiJob(
            {
              sql: aiDb.sql,
              storage,
              registry,
              log: jobLog,
              allowTestHooks,
              delay,
              moderator,
              ...(requestId ? { requestId } : {}),
            },
            runId,
          );
          if (outcome.status === 'done' || outcome.status === 'partial')
            await enqueueQualityChecks(runId, requestId);
          return outcome;
        });
      }
      if (job.name === AI_QUALITY_CHECK_JOB) {
        const { outputId, requestId } = job.data as AiQualityCheckData;
        return runQualityCheck(
          {
            sql: aiDb.sql,
            storage,
            log: requestId ? log.child({ request_id: requestId }) : log,
            adapters: registry.names(),
          },
          outputId,
        );
      }
      if (job.name === AI_OUTPUT_MODERATION_BACKFILL_JOB) {
        const result = await runAiOutputModerationBackfill(
          { sql: aiDb.sql, storage, moderator, log },
          job.data as AiOutputModerationBackfillData,
        );
        log.info({ job: job.name, ...result }, 'ai output moderation backfill done');
        return result;
      }
      if (job.name === AI_RETENTION_JOB) {
        const result = await runAiRetention(db.sql, job.data as AiRetentionData, storage);
        log.info({ job: job.name, ...result }, 'ai retention done');
        return result;
      }
      if (job.name === AI_USAGE_RESET_JOB) {
        const result = await runAiUsageReset(db.sql);
        log.info({ job: job.name, ...result }, 'ai usage reset done');
        return result;
      }
      if (job.name === GEOM_EVAL_JOB) {
        return runGeomEval(
          {
            sql: db.sql,
            storage,
            executors: geometryExecutors,
            log,
            delay: async (ms: number): Promise<never> => {
              await job.moveToDelayed(Date.now() + ms, token);
              throw new DelayedError();
            },
          },
          job.data,
        );
      }
      if (job.name === AI_TAG_SUGGEST_JOB) {
        const { fileId } = job.data as AiTagSuggestData;
        return runTagSuggest({ sql: aiDb.sql, storage, registry }, fileId);
      }
      throw new Error(`unknown job ${job.name}`);
    },
    // Total AI jobs in flight on this worker. Per-capability limits (`ai.concurrency`, seed 014 and
    // 053) are enforced inside J-30 since ARD 03A: a full capability delays its job (D-MB8-12 closed).
    { connection, concurrency: 4 },
  );
  ai.on('failed', (job, err) => {
    void onFinalFailure(failDeps, AI_QUEUE, job, err);
  });

  // J-12: two files at a time keeps sharp's memory bounded on a small box.
  const media = new Worker<
    ProcessFileData | CropRenderData | RemovalPurgeData | DesignAssetValidateData
  >(
    MEDIA_QUEUE,
    async (job) => {
      if (job.name === PROCESS_FILE_JOB) {
        const { fileId } = job.data as ProcessFileData;
        const outcome = await processFile(
          { sql: db.sql, storage, moderator, log, enqueueTagSuggest },
          fileId,
        );
        log.info({ job: job.name, fileId, ...outcome }, 'file processed');
        return outcome;
      }
      if (job.name === DESIGN_ASSET_VALIDATE_JOB) {
        const { assetId } = job.data as DesignAssetValidateData;
        const outcome = await runDesignAssetValidate({ sql: db.sql, storage, log }, assetId);
        log.info({ job: job.name, assetId, ...outcome }, 'design asset checked');
        return outcome;
      }
      if (job.name === REMOVAL_PURGE_JOB) {
        const data = job.data as RemovalPurgeData;
        const outcome = await runRemovalPurge(db.sql, storage, data);
        log.info({ job: job.name, fileId: data.fileId, ...outcome }, 'removal purge done');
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
    void onFinalFailure(failDeps, MEDIA_QUEUE, job, err);
  });

  worker.on('failed', (job, err) => {
    void onFinalFailure(failDeps, QUEUE.maintenance, job, err);
  });

  // P11 push (P11-PLAN §6). The API writes delivery rows in the notice's transaction and NOTIFYs
  // on commit; this process enqueues them. The sweeper catches a wake-up missed while it was down.
  // W4.05 email rows and W4.06 SMS rows wait their delay, so only their sweepers pick them up.
  const providers: Record<WorkerEnv['PUSH_PROVIDER'], () => PushProvider> = {
    expo: () => new ExpoPushProvider(env.EXPO_ACCESS_TOKEN),
    fake: () => new FakePushProvider(),
    disabled: () => new DisabledPushProvider(),
  };
  const pushProvider = providers[env.PUSH_PROVIDER]();
  const emailSenders: Record<WorkerEnv['EMAIL_PROVIDER'], () => EmailSender> = {
    fake: () => new FakeEmailSender(),
    disabled: () => new DisabledEmailSender(),
  };
  const emailSender = emailSenders[env.EMAIL_PROVIDER]();
  // W4.06: env validation already refused msg91 without its key and templates, and fake outside
  // local and test. The key never leaves the sender.
  const smsSenders: Record<WorkerEnv['SMS_NOTICE_PROVIDER'], () => NoticeSmsSender> = {
    msg91: () => new Msg91NoticeSender(env.MSG91_AUTH_KEY!),
    fake: () => new FakeNoticeSmsSender(),
    disabled: () => new DisabledNoticeSmsSender(),
  };
  const smsTemplates = parseSmsTemplates(env.MSG91_NOTICE_TEMPLATES);
  const sms = {
    sender: smsSenders[env.SMS_NOTICE_PROVIDER](),
    templates: smsTemplates.ok ? smsTemplates.templates : {},
    appLink: smsAppLink(env.PUBLIC_WEB_URL) ?? '',
  };
  const notifications = new Queue(QUEUE.notifications, { connection });
  for (const [name, pattern] of [
    [PUSH_SWEEP_JOB, SCHEDULE.everyMinute],
    [PUSH_RECEIPTS_JOB, SCHEDULE.every15min],
    [EMAIL_SWEEP_JOB, SCHEDULE.everyMinute],
    [SMS_SWEEP_JOB, SCHEDULE.everyMinute],
  ] as const) {
    await notifications.upsertJobScheduler(
      name,
      { pattern, tz: 'UTC' },
      { name, opts: { removeOnComplete: 100, removeOnFail: 500 } },
    );
  }
  let waking = false;
  const wake = async () => {
    if (waking) return;
    waking = true;
    try {
      await enqueuePush(notifications, await duePushIds(db.sql, 0));
    } catch (err) {
      log.error({ err: { type: (err as Error).name } }, 'push wake-up failed');
    } finally {
      waking = false;
    }
  };
  await db.sql.listen(PUSH_CHANNEL, () => void wake());
  await wake();
  const push = new Worker(
    QUEUE.notifications,
    notificationProcessor({
      sql: db.sql,
      queue: notifications,
      pushProvider,
      emailSender,
      sms,
      log,
    }),
    { connection, concurrency: 5 },
  );
  push.on('failed', (job, err) => {
    void onNotificationJobFailed({ ...failDeps, queue: notifications }, job, err);
  });

  // J-25 board PDF exports (A4, D-A4-30), J-39 plan drawing sheets (DS-063) and J-41 redesign PNGs
  // (EC-011a): their own queue,
  // routed by job name; one at a time keeps memory flat. Any other name still throws.
  const exportsWorker = new Worker(
    EXPORT_QUEUE,
    async (job) => {
      if (job.name === BOARD_EXPORT_JOB) {
        const { export_id } = job.data as BoardExportData;
        const outcome = await runBoardExport(
          { sql: db.sql, storage, webOrigin: env.PUBLIC_WEB_URL, log },
          export_id,
        );
        log.info({ job: job.name, exportId: export_id, outcome }, 'board export');
        return { outcome };
      }
      if (job.name === PROJECT_EXPORT_JOB) {
        const { export_id } = job.data as ProjectExportData;
        const final = job.attemptsMade + 1 >= (job.opts.attempts ?? 1);
        const outcome = await runProjectExport(
          {
            sql: db.sql,
            storage,
            log,
            emailNotices: env.EMAIL_PROVIDER !== 'disabled',
            smsTemplates: env.SMS_NOTICE_PROVIDER !== 'disabled' ? sms.templates : null,
          },
          export_id,
          { final },
        );
        log.info({ job: job.name, exportId: export_id, outcome }, 'handover pack');
        return { outcome };
      }
      if (job.name === DRAWING_ISSUE_JOB) {
        const data = job.data as DrawingIssueData;
        const outcome = await runDrawingIssue({ sql: db.sql, storage }, data);
        log.info(
          { job: job.name, issueId: data.issue_id, stamped: Boolean(data.approval_id), outcome },
          'drawing issue',
        );
        return { outcome };
      }
      if (job.name === PLAN_SHEETS_JOB) {
        const { export_id } = job.data as PlanSheetsData;
        const outcome = await runPlanSheets({ sql: db.sql, storage, log }, export_id);
        log.info({ job: job.name, exportId: export_id, outcome }, 'plan sheets');
        return { outcome };
      }
      if (job.name === REDESIGN_EXPORT_JOB) {
        const { export_id, request_id } = job.data as RedesignExportData;
        const exportLog = request_id ? log.child({ request_id }) : log;
        const outcome = await runRedesignExport(
          { sql: db.sql, storage, log: exportLog },
          export_id,
        );
        exportLog.info({ job: job.name, exportId: export_id, outcome }, 'redesign export');
        return { outcome };
      }
      if (job.name === A3_SET_JOB) {
        const { export_id } = job.data as A3SetData;
        const outcome = await runA3Set({ sql: db.sql, storage, log }, export_id);
        log.info({ job: job.name, exportId: export_id, outcome }, 'plan a3 set');
        return { outcome };
      }
      if (job.name === CABINET_SCHEDULE_JOB) {
        const { export_id } = job.data as CabinetScheduleData;
        const outcome = await runCabinetSchedule({ sql: db.sql, storage, log }, export_id);
        log.info({ job: job.name, exportId: export_id, outcome }, 'plan cabinet schedule');
        return { outcome };
      }
      if (job.name === GEOM_EXPORT_JOB) {
        // AHS-P03.5: one piece export from its cached, checked preview (no executor run here).
        const outcome = await runGeomExport({ sql: db.sql, storage, log }, job.data);
        const exportId = (job.data as { export_id?: unknown } | null)?.export_id;
        log.info({ job: job.name, exportId, outcome }, 'piece export');
        return { outcome };
      }
      if (job.name === SPATIAL_SNAPSHOT_JOB) {
        const { export_id } = job.data as SpatialSnapshotData;
        const outcome = await runSpatialSnapshot({ sql: db.sql, storage, log }, export_id);
        log.info({ job: job.name, exportId: export_id, outcome }, 'spatial snapshot');
        return { outcome };
      }
      throw new Error(`unknown job ${job.name}`);
    },
    { connection, concurrency: 1 },
  );

  // G-26 (TD-13): the exports queue had no failed handler; its final failures are recorded too.
  exportsWorker.on('failed', (job, err) => {
    void onFinalFailure(failDeps, EXPORT_QUEUE, job, err);
  });

  // G-15: canvas exports on their own queue, one at a time (memory stays flat for large pages).
  const canvasExports = new Worker<CanvasExportData>(
    CANVAS_EXPORT_QUEUE,
    async (job) => {
      if (job.name !== CANVAS_EXPORT_JOB) throw new Error(`unknown job ${job.name}`);
      const [cfg] = await db.sql<{ max: number }[]>`
        SELECT coalesce((value->>'export_max_pixels')::int, 40000000) AS max FROM settings WHERE key = 'canvas.collab'`;
      const outcome = await runCanvasExport(
        { sql: db.sql, storage, log },
        job.data.export_id,
        cfg?.max ?? 40_000_000,
      );
      log.info({ job: job.name, exportId: job.data.export_id, outcome }, 'canvas export');
      return { outcome };
    },
    { connection, concurrency: 1 },
  );
  // A job that throws past its last attempt (a crash, not a render failure the job caught) still
  // ends with its row marked failed, and Sentry hears of it (TD-13 does not repeat here).
  canvasExports.on('failed', (job, err) => {
    void onFinalFailure(failDeps, CANVAS_EXPORT_QUEUE, job, err);
    if (job && job.attemptsMade >= (job.opts.attempts ?? 1))
      void markCanvasExportFailed(db.sql, job.data.export_id, 'crashed').catch(() => undefined);
  });

  log.info(
    {
      queues: [...Object.values(QUEUE), MEDIA_QUEUE, AI_QUEUE, EXPORT_QUEUE, CANVAS_EXPORT_QUEUE],
      push: pushProvider.name,
      email: emailSender.name,
      sms: sms.sender.name,
    },
    'worker started',
  );

  const shutdown = async (signal: string) => {
    log.info({ signal }, 'worker stopping');
    health?.stop();
    await worker.close();
    await exportsWorker.close();
    await canvasExports.close();
    await media.close();
    await push.close();
    await ai.close();
    await aiQueue.close();
    await notifications.close();
    await maintenance.close();
    await mediaJobs.close();
    await connection.quit();
    if (aiDb !== db) await aiDb.close();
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
