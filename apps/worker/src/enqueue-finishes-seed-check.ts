import { MAINTENANCE_QUEUE } from '@tatva/storage';
import { Queue } from 'bullmq';
import { Redis } from 'ioredis';
import { FINISHES_SEED_CHECK_JOB } from './jobs/finishes-seed-check';

/**
 * Scenario 2 W0.06: queues the one-off finishes seed check by hand, inside the worker service:
 * `node dist/enqueue-finishes-seed-check.js`. Uses `VALKEY_URL` only; prints the job id. The
 * result (slugs missing or different) is the job's return value and the worker's log line.
 */
async function main(): Promise<void> {
  const url = process.env.VALKEY_URL;
  if (!url) throw new Error('VALKEY_URL is not set');
  const connection = new Redis(url, { maxRetriesPerRequest: null });
  const queue = new Queue(MAINTENANCE_QUEUE, { connection });
  const job = await queue.add(
    FINISHES_SEED_CHECK_JOB,
    {},
    { jobId: `${FINISHES_SEED_CHECK_JOB}-${Date.now()}`, removeOnComplete: 100, removeOnFail: 100 },
  );
  process.stdout.write(`queued ${job.id}\n`);
  await queue.close();
  connection.disconnect();
}

void main().catch((err: unknown) => {
  process.stderr.write(`${(err as Error).message}\n`);
  process.exit(1);
});
