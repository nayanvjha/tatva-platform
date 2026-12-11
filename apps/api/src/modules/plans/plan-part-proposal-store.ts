import { PartProposalResult, type PartSpecProposal } from '@tatva/contracts';
import { sql } from 'drizzle-orm';
import { ApiError } from '../../common/errors/api-error';
import type { Runner } from '../conversations/conversation-views';
import { PART_PROPOSAL_UNAVAILABLE } from './plan-part-ai';

/**
 * AHS-P02.7: the one reader of a stored Tatva AI part proposal (`ai_runs.output.part_proposal`,
 * the proposal id is the run id), shared by the proposal read (`PlanPartAiService`) and the
 * proposal preview (`PlanGeometryService`). Only the caller's own `part_model` run for this plan,
 * not deleted; anything else is 404 (another member's run, another plan's, another capability's).
 * A run that was refused or failed answers the fixed question.
 */
export async function storedPartProposal(
  runner: Runner,
  userId: string,
  planId: string,
  runId: string,
): Promise<PartProposalResult> {
  const [row] = (await runner.execute(sql`
    SELECT status::text AS status, output FROM ai_runs
     WHERE id = ${runId} AND user_id = ${userId} AND capability = 'part_model'
       AND params->>'plan_id' = ${planId} AND deleted_at IS NULL`)) as unknown as {
    status: string;
    output: Record<string, unknown> | null;
  }[];
  if (!row) throw new ApiError('NOT_FOUND');
  const parsed = PartProposalResult.safeParse(row.output?.part_proposal);
  if (parsed.success) return parsed.data;
  if (row.status === 'done') throw new ApiError('NOT_FOUND');
  return {
    kind: 'question',
    run_id: runId,
    reason: 'unavailable',
    question: PART_PROPOSAL_UNAVAILABLE,
    rule: null,
  };
}

/**
 * The proposal a preview may be built from: the caller's own, for this plan, of kind `proposal`
 * (a question or a placement route has no spec), for the named piece at the named version. A
 * question, another piece or another version is 404. Expiry is the caller's check
 * (`proposalExpired`): a new run refuses an expired proposal, a built preview stays readable.
 */
export async function previewableProposal(
  runner: Runner,
  userId: string,
  planId: string,
  runId: string,
  at: { version?: number; objectId: string },
): Promise<PartSpecProposal> {
  const stored = await storedPartProposal(runner, userId, planId, runId);
  if (stored.kind !== 'proposal') throw new ApiError('NOT_FOUND');
  const p = stored.proposal;
  if (
    p.proposal_id !== runId ||
    p.plan_id !== planId ||
    p.object_id !== at.objectId ||
    (at.version !== undefined && p.base_version !== at.version)
  )
    throw new ApiError('NOT_FOUND');
  return p;
}

/** Whether a proposal may still start a preview run (a built preview stays readable). */
export const proposalExpired = (p: PartSpecProposal, now = new Date()) =>
  Date.parse(p.expires_at) <= now.getTime();
