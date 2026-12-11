import { stripPii } from '@tatva/ai';
import {
  PartParamName,
  PartProposalResult,
  type PartModelStep,
  type PlanFurniture,
  type PlanScene,
} from '@tatva/contracts';
import { partProposalFromStep, specHash } from '@tatva/design';

/**
 * AHS-P02.7 part B: the pure half of a Tatva AI part proposal (no database, no provider), so the
 * cases run by file with planted steps through the real `part_model` hook. The service
 * (`plan-part-ai.service.ts`) checks access, calls the model and stores the result.
 */

/** How long a proposal may be approved after it was made (ESTIMATE, doc 25; not measured). */
export const PART_PROPOSAL_TTL_MS = 30 * 60_000;

/** The fixed question when Tatva AI's answer was refused by the checks or did not come back. */
export const PART_PROPOSAL_UNAVAILABLE =
  'Tatva AI could not suggest a change this time. Try saying it another way, with the size you want.';

/** A one-line field: no line breaks and no quote markers, so plan text cannot leave its line. */
const line = (s: string, max: number) =>
  s
    .replace(/<<<|>>>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);

/**
 * The person's words as Tatva AI reads them and as code checks quotes against them: PII removed
 * (phone numbers and email addresses) and the `<<<` `>>>` markers taken out, so the message cannot
 * close its own quote. Empty when nothing is left.
 */
export function partModelSaid(message: string): string {
  return stripPii(message)
    .text.replace(/<<<|>>>/g, ' ')
    .trim();
}

/**
 * The request text after the prompt row's template: the piece (id, name, family or none, part
 * ids), the params that may be named, then the member message between markers (the system text
 * says it is data, never instructions). The fake adapter reads the `Piece:` and `Parts:` lines.
 */
export function partModelUserText(piece: PlanFurniture, said: string): string {
  const spec = piece.part_spec;
  return [
    `Piece: ${piece.id}`,
    `Name: ${line(piece.item.label, 60)}`,
    `Parts: ${spec ? spec.family : 'none'}`,
    ...(spec ? [`Part ids: ${spec.parts.map((p) => p.id).join(', ')}`] : []),
    ...(spec
      ? [
          `Current params: ${Object.entries(spec.params)
            .map(([k, v]) => `${k} ${v}`)
            .join(', ')}`,
        ]
      : []),
    `Params you may name (lengths): ${PartParamName.options.join(', ')}`,
    'The member message is quoted between <<< and >>>.',
    '<<<',
    said,
    '>>>',
  ].join('\n');
}

export interface PartProposalInput {
  runId: string;
  planId: string;
  baseVersion: number;
  objectId: string;
  /** The checked step, or null when the run was refused or failed. */
  step: PartModelStep | null;
  plan: PlanScene;
  said: string;
  now: Date;
}

/**
 * One step to the answer the person gets. A refused or failed run is the fixed question; a tool
 * call for another piece than the one asked about is a question (`object_mismatch`), never a
 * proposal for that piece; everything else is `partProposalFromStep` (built on a copy, quotes
 * checked, out-of-range asked about, never clamped). A proposal carries the spec hash and expires
 * after `PART_PROPOSAL_TTL_MS`. The result is parsed against the contract before it is stored.
 */
export async function partProposalResult(input: PartProposalInput): Promise<PartProposalResult> {
  const { runId, step, plan, said } = input;
  const question = (
    reason: Extract<PartProposalResult, { kind: 'question' }>['reason'],
    text: string,
    rule: string | null = null,
  ): PartProposalResult =>
    PartProposalResult.parse({
      kind: 'question',
      run_id: runId,
      reason,
      question: text.slice(0, 200),
      rule: rule ? rule.slice(0, 40) : null,
    });
  if (!step) return question('unavailable', PART_PROPOSAL_UNAVAILABLE);

  const call = step.route === 'placement' ? undefined : step.tool_calls[0];
  if (
    call &&
    (call.name === 'propose_part_spec' || call.name === 'propose_part_edit') &&
    call.args.object_id !== input.objectId &&
    plan.furniture.some((f) => f.id === call.args.object_id)
  )
    return question(
      'object_mismatch',
      'Tatva AI suggested a change to another piece. Which piece do you mean?',
    );

  const out = partProposalFromStep(step, plan, said);
  if (out.kind === 'route')
    return PartProposalResult.parse({
      kind: 'route',
      run_id: runId,
      route: 'placement',
      text: out.text,
    });
  if (out.kind === 'question') return question(out.reason, out.question, out.rule);
  return PartProposalResult.parse({
    kind: 'proposal',
    proposal: {
      proposal_id: runId,
      plan_id: input.planId,
      base_version: input.baseVersion,
      object_id: out.object_id,
      spec: out.spec,
      spec_hash: await specHash(out.spec),
      diff: out.diff,
      missing: out.missing,
      expires_at: new Date(input.now.getTime() + PART_PROPOSAL_TTL_MS).toISOString(),
    },
    summary: out.summary,
  });
}
