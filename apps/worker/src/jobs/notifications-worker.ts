/**
 * The notifications queue's processor and failure handler (P11 push, W4.05 email, W4.06 SMS), used by main.ts
 * and by the tests, so a test that runs a real BullMQ worker exercises the same routing and the same
 * dead-letter path (AC-08).
 */
import { EMAIL_VERIFY_JOB, type EmailVerifyData } from '@tatva/storage';
import type { Job, Queue } from 'bullmq';
import type { Sql } from 'postgres';
import { type FailureDeps, onFinalFailure } from '../failures';
import type { EmailSender } from '../notify/email/email-sender';
import type { PushProvider } from '../push/provider';
import { DisabledNoticeSmsSender } from '../notify/sms/sms-sender';
import {
  dueChannelIds,
  EMAIL_JOB,
  EMAIL_SWEEP_JOB,
  enqueueDeliveries,
  runEmailDelivery,
  runEmailVerify,
} from './email';
import {
  duePushIds,
  enqueuePush,
  isDeadLetter,
  PUSH_JOB,
  PUSH_RECEIPTS_JOB,
  PUSH_SWEEP_JOB,
  runPushDelivery,
  runPushReceipts,
} from './push';
import { runSmsDelivery, SMS_JOB, SMS_JOB_OPTIONS, SMS_SWEEP_JOB, type SmsJobDeps } from './sms';

export interface NotificationJobDeps {
  sql: Sql;
  queue: Queue;
  pushProvider: PushProvider;
  emailSender: EmailSender;
  /** W4.06; left out (tests of other channels), SMS is disabled and queued rows end suppressed. */
  sms?: SmsJobDeps;
  log: { info: (o: object, m: string) => void };
}

/** Routes a job on the notifications queue by name; an unknown name throws. */
export function notificationProcessor(d: NotificationJobDeps) {
  const sms: SmsJobDeps = d.sms ?? {
    sender: new DisabledNoticeSmsSender(),
    templates: {},
    appLink: '',
  };
  return async (job: Pick<Job, 'name' | 'data'>): Promise<unknown> => {
    if (job.name === PUSH_JOB) {
      const { deliveryId } = job.data as { deliveryId: string };
      const r = await runPushDelivery(d.sql, d.pushProvider, deliveryId);
      d.log.info({ job: job.name, deliveryId, ...r }, 'push delivery');
      return r;
    }
    if (job.name === PUSH_SWEEP_JOB) {
      const added = await enqueuePush(d.queue, await duePushIds(d.sql, 120));
      if (added > 0) d.log.info({ job: job.name, added }, 'push sweep re-enqueued');
      return { added };
    }
    if (job.name === PUSH_RECEIPTS_JOB) {
      const result = await runPushReceipts(d.sql, d.pushProvider);
      d.log.info({ job: job.name, ...result }, 'push receipts read');
      return result;
    }
    if (job.name === EMAIL_JOB) {
      const { deliveryId } = job.data as { deliveryId: string };
      const r = await runEmailDelivery(d.sql, d.emailSender, deliveryId);
      d.log.info({ job: job.name, deliveryId, ...r }, 'email delivery');
      return r;
    }
    if (job.name === EMAIL_SWEEP_JOB) {
      // Runs with the provider disabled too: queued rows then end `suppressed` (the rollback path).
      const added = await enqueueDeliveries(
        d.queue,
        EMAIL_JOB,
        await dueChannelIds(d.sql, 'email'),
      );
      if (added > 0) d.log.info({ job: job.name, added }, 'email sweep enqueued');
      return { added };
    }
    if (job.name === SMS_JOB) {
      const { deliveryId } = job.data as { deliveryId: string };
      const r = await runSmsDelivery(d.sql, sms, deliveryId);
      d.log.info({ job: job.name, deliveryId, ...r }, 'sms delivery');
      return r;
    }
    if (job.name === SMS_SWEEP_JOB) {
      // Runs with the provider disabled too: queued rows then end `suppressed` (the rollback path).
      const added = await enqueueDeliveries(
        d.queue,
        SMS_JOB,
        await dueChannelIds(d.sql, 'sms'),
        SMS_JOB_OPTIONS,
      );
      if (added > 0) d.log.info({ job: job.name, added }, 'sms sweep enqueued');
      return { added };
    }
    if (job.name === EMAIL_VERIFY_JOB) {
      const data = job.data as EmailVerifyData;
      const r = await runEmailVerify(d.sql, d.emailSender, data);
      d.log.info({ job: job.name, userId: data.userId, ...r }, 'email verification');
      return r;
    }
    throw new Error(`unknown job ${job.name}`);
  };
}

/**
 * After a failed attempt: a retry only logs; the last attempt or an unrecoverable failure (a bounce,
 * a refused message, push's final provider error) writes one job_failures row with ids only and
 * raises the dead-letter alarm with the failed-set count (P11.9-3).
 */
export async function onNotificationJobFailed(
  d: FailureDeps & { queue: Queue },
  job: Job | undefined,
  err: Error,
): Promise<boolean> {
  const final = job ? isDeadLetter(job.attemptsMade, err.name) : false;
  if (!final) {
    d.log.warn(
      { job: job?.name, deliveryId: job?.id, attempt: job?.attemptsMade },
      'notification retry',
    );
    return false;
  }
  // `onFinalFailure` writes the row only on the last attempt; an unrecoverable failure is final at
  // once, so it is told so.
  await onFinalFailure(d, d.queue.name, job ? finalView(job) : job, err);
  const dead = await d.queue.getFailedCount().catch(() => null);
  d.log.error({ job: job?.name, deliveryId: job?.id, dead }, 'push dead letter');
  return true;
}

/** The job as `onFinalFailure` reads it, with its attempts counted as spent. */
function finalView(job: Job) {
  return {
    id: job.id,
    name: job.name,
    data: job.data as unknown,
    attemptsMade: Math.max(job.attemptsMade, job.opts.attempts ?? 1),
    opts: job.opts,
  };
}
