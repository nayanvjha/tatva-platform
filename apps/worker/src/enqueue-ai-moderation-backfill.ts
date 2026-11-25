import {
  AI_OUTPUT_MODERATION_BACKFILL_JOB,
  AI_QUEUE,
  type AiOutputModerationBackfillData,
} from '@tatva/storage';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';

/**
 * ARD 13 (D-ARD-20): queues the one-off AI output moderation backfill by hand, inside the worker
 * service: `node dist/enqueue-ai-moderation-backfill.js [limit]`. Uses `VALKEY_URL` only; prints the
 * job id, never a variable.
 */
async function main(): Promise<void> {
  const url = process.env.VALKEY_URL;
  if (!url) throw new Error('VALKEY_URL is not set');
  const limit = process.argv[2] ? Number(process.argv[2]) : undefined;
  const connection = new Redis(url, { maxRetriesPerRequest: null });
  const queue = new Queue(AI_QUEUE, { connection });
  const data: AiOutputModerationBackfillData = limit ? { limit } : {};
  const job = await queue.add(AI_OUTPUT_MODERATION_BACKFILL_JOB, data, {
    jobId: `${AI_OUTPUT_MODERATION_BACKFILL_JOB}-${Date.now()}`,
    removeOnComplete: 100,
    removeOnFail: 100,
  });
  process.stdout.write(`queued ${job.id}\n`);
  await queue.close();
  connection.disconnect();
}

void main().catch((err: unknown) => {
  process.stderr.write(`${(err as Error).message}\n`);
  process.exit(1);
});
