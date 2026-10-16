import type { Logger } from '@nestjs/common';
import {
  VERIFICATION_SLA_JOB,
  verificationSlaJobId,
  type VerificationSlaData,
} from '@tatva/storage';
import type { Queue } from 'bullmq';
import type { CaseRow } from './verification-reads';

/**
 * After commit: the J-08 delayed job at `sla_due_at` (D-P7-15). A lost enqueue is logged, not an
 * error: the 15-minute sweeper in the worker raises every case past its clock.
 */
export async function enqueueSlaJob(
  queue: Queue<VerificationSlaData>,
  c: Pick<CaseRow, 'id' | 'slaDueAt'>,
  logger: Pick<Logger, 'error'>,
): Promise<void> {
  try {
    await queue.add(
      VERIFICATION_SLA_JOB,
      { caseId: c.id, dueAt: c.slaDueAt.toISOString() },
      {
        jobId: verificationSlaJobId(c.id, c.slaDueAt),
        delay: Math.max(0, c.slaDueAt.getTime() - Date.now()),
        removeOnComplete: true,
        removeOnFail: 100,
      },
    );
  } catch (err) {
    logger.error(
      { case_id: c.id, err: err instanceof Error ? err.message : 'unknown' },
      'verification sla enqueue failed',
    );
  }
}
