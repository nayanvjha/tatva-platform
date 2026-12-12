import type {
  ApplyPartCommandsResult,
  PartCheckReport,
  PartFinding,
  PartProposalResult,
  PlanScene,
} from '@tatva/contracts';
import {
  applyPlanCommands,
  partChangeSummary,
  partProposalCommand,
  type PartCommand,
} from '@tatva/design';
import type { IconName } from '@tatva/icons/web';
import type { Units } from '../format';

/**
 * AHS-P05.9: the Tatva AI panel of the web 3D editor, pure parts (no React). A person asks for a
 * change to one modelled piece in words; the API's AHS-P02.7 route (`POST /plans/{id}/parts/
 * proposals`, with the AHS-P02.8 checks and repairs) answers with a proposal, a question or a
 * placement route. The browser never takes a number from Tatva AI: the preview is the proposal's
 * command run on a copy of the plan by the same engine (`partProposalCommand` in `@tatva/design`,
 * the rule the API's approve uses), and the change lines are `partChangeSummary` on that copy.
 *
 * Accepting is a plan edit the member makes (D-AHS-13): one undo step, recorded on the run with
 * who and when (`POST .../approve`). It is never a professional's sign-off, so the words are
 * "Accept change", never "approve" or "sign off".
 */

export const ASSIST_COPY = {
  title: 'Tatva AI',
  intro:
    'Describe one change to the selected piece in your own words. Tatva AI shows the change and the checks first; nothing changes until you accept it.',
  label: 'Your change',
  placeholder: 'For example: make the table 1500 mm wide',
  send: 'Ask Tatva AI',
  sending: 'Tatva AI is working on your change. Nothing has changed yet.',
  off: 'Tatva AI suggestions for pieces are not switched on here yet. You can still change the piece yourself in Details.',
  offAction: 'Ask Tatva AI on the 2D plan',
  viewOnly: 'Only the plan owner and editors can ask Tatva AI to change this plan.',
  needAccount:
    'Tatva AI suggestions work on a plan saved to your account. Save this plan to your account first.',
  saveToAccount: 'Save to my account',
  needPiece: 'Select one piece in 3D, then describe the change.',
  needSave: 'Saving your latest change first. Ask again when it says it is saved.',
  pieceLine: 'For: {piece}',
  question: 'Tatva AI asks',
  questionFallback: 'Tatva AI needs a little more detail. Which size should change, and to what?',
  answer: 'Your answer',
  answerSend: 'Send answer',
  route: 'Moving or adding a piece is a plan change. Use the 2D plan or the 3D handles for that.',
  proposalTitle: 'Here is the change',
  previewNote: 'The 3D view shows this change as a preview. Nothing has changed yet.',
  noChange: 'This suggestion would not change the piece.',
  checks: 'Checks',
  checkPass: 'Checks passed.',
  checkFail: 'A check found a problem.',
  checkIncomplete:
    'Checked on the plan. The detailed check of the parts runs when the 3D preview is built.',
  repairs: 'Tatva AI corrected its suggestion {n} times to pass the checks.',
  showCommands: 'Show the commands',
  accept: 'Accept change',
  accepting: 'Accepting the change.',
  reject: 'Not this one',
  askDifferent: 'Ask for a different change',
  acceptedNote:
    'Change accepted and saved as a new version. Undo puts the piece back. This is your edit to the plan, not a professional check of the design.',
  rejected: 'Suggestion turned down. The plan is unchanged.',
  offline: 'Waiting for the network. Nothing has changed yet.',
  retry: 'Try again',
  unavailable: 'Tatva AI is not available right now. Nothing has changed.',
  limit: 'You have used all your Tatva AI changes for now. Nothing has changed.',
  conflict: 'Someone changed this. Review again.',
  reviewAgain: 'Review again',
  expired: 'This suggestion has expired. Nothing has changed. Ask again for a fresh one.',
  checksFailed: 'The checks found a problem with this change, so nothing changed.',
  failed: 'That did not work. Nothing has changed.',
  noLongerFits: 'This suggestion no longer fits the plan as it is now. Nothing has changed.',
} as const;

export const fill = (s: string, v: Record<string, string | number>) =>
  s.replace(/\{(\w+)\}/g, (_, k: string) => String(v[k] ?? `{${k}}`));

/** Why the panel cannot take a request now (null: it can). The first that applies wins. */
export type AssistBlock = 'off' | 'view_only' | 'account' | 'piece' | null;

export function assistBlock(input: {
  available: boolean;
  viewOnly: boolean;
  accountPlanId: string | null;
  pieceId: string | null;
}): AssistBlock {
  if (!input.available) return 'off';
  if (input.viewOnly) return 'view_only';
  if (!input.accountPlanId) return 'account';
  if (!input.pieceId) return 'piece';
  return null;
}

/** An answer from the API that is not a success, in the panel's words. */
export type AssistError =
  | 'offline'
  | 'unavailable'
  | 'limit'
  | 'conflict'
  | 'expired'
  | 'checks_failed'
  | 'failed'
  | 'no_longer_fits';

export const ERROR_COPY: Readonly<Record<AssistError, string>> = {
  offline: ASSIST_COPY.offline,
  unavailable: ASSIST_COPY.unavailable,
  limit: ASSIST_COPY.limit,
  conflict: ASSIST_COPY.conflict,
  expired: ASSIST_COPY.expired,
  checks_failed: ASSIST_COPY.checksFailed,
  failed: ASSIST_COPY.failed,
  no_longer_fits: ASSIST_COPY.noLongerFits,
};

/**
 * The API's error (status and code) in the panel's words. 404 is the route while `part_model` is
 * off on the server; 503 `AI_DISABLED` is the capability switched off (or no model key).
 */
export function assistError(status: number, code: string): AssistError {
  if (status === 0) return 'offline';
  if (code === 'DESIGN_VERSION_CONFLICT' || code === 'PLAN_VERSION_NOT_FOUND') return 'conflict';
  if (code === 'PART_PROPOSAL_EXPIRED') return 'expired';
  if (code === 'PART_CHECKS_FAILED') return 'checks_failed';
  if (code === 'AI_LIMIT_REACHED' || code === 'RATE_LIMITED' || status === 429) return 'limit';
  if (
    code === 'AI_DISABLED' ||
    code === 'AI_PAUSED' ||
    code === 'AI_CONSENT_REQUIRED' ||
    status === 404 ||
    status === 503
  )
    return 'unavailable';
  return 'failed';
}

/**
 * A question is written by code on the server, and a Tatva AI question has its measurements
 * stripped there. The panel checks again: a question with any digit in it is not shown; a fixed
 * question is, so no number from Tatva AI ever reaches the screen uncited.
 */
export function safeQuestion(text: string): string {
  return /\d/.test(text) ? ASSIST_COPY.questionFallback : text;
}

export interface Finding {
  id: string;
  icon: IconName;
  word: string;
  text: string;
}

const SEVERITY: Readonly<Record<PartFinding['severity'], { icon: IconName; word: string }>> = {
  error: { icon: 'status-danger', word: 'Problem' },
  warning: { icon: 'status-warning', word: 'Check' },
  info: { icon: 'status-info', word: 'Note' },
};

/** Findings with an icon and a word each (never colour alone), errors first. */
export function findingRows(findings: readonly PartFinding[] | undefined): Finding[] {
  const order = { error: 0, warning: 1, info: 2 } as const;
  return [...(findings ?? [])]
    .sort((a, b) => order[a.severity] - order[b.severity])
    .slice(0, 8)
    .map((f) => ({
      id: f.id,
      icon: SEVERITY[f.severity].icon,
      word: SEVERITY[f.severity].word,
      text: f.message,
    }));
}

export function checkLine(report: PartCheckReport | undefined): {
  icon: IconName;
  text: string;
} {
  if (!report || report.status === 'incomplete')
    return { icon: 'status-info', text: ASSIST_COPY.checkIncomplete };
  if (report.status === 'pass') return { icon: 'status-success', text: ASSIST_COPY.checkPass };
  return { icon: 'status-danger', text: ASSIST_COPY.checkFail };
}

/** A proposal ready to show: its command, the plan with it applied, and the change in words. */
export interface ShownProposal {
  result: Extract<PartProposalResult, { kind: 'proposal' }>;
  command: PartCommand;
  preview: PlanScene;
  /** Code-written change lines ("Table length 1,200 mm to 1,500 mm"); empty when nothing moves. */
  lines: string[];
}

/**
 * The proposal on a copy of the plan as it is now. Null when it no longer applies (the piece is
 * gone, its family changed, or the engine refuses it): the plan is never changed here.
 */
export function showProposal(
  doc: PlanScene,
  result: Extract<PartProposalResult, { kind: 'proposal' }>,
  units: Units = 'metric',
): ShownProposal | null {
  const r = partProposalCommand(doc, result.proposal);
  if (!r.ok) return null;
  let preview: PlanScene;
  try {
    preview = applyPlanCommands(doc, [r.command]);
  } catch {
    return null;
  }
  // The lines in the person's units (the editor's), not the plan file's.
  const said = partChangeSummary(
    { ...doc, display_units: units },
    { ...preview, display_units: units },
  );
  return {
    result,
    command: r.command,
    preview,
    lines: said ? said.split('; ') : [],
  };
}

/** What the panel shows now. One proposal at a time. */
export type AssistState =
  | { kind: 'idle' }
  | { kind: 'sending'; message: string }
  | { kind: 'question'; message: string; text: string; findings: Finding[] }
  | { kind: 'route' }
  | { kind: 'proposal'; message: string; shown: ShownProposal; busy: boolean }
  | { kind: 'accepted'; summary: string; version: number }
  | { kind: 'rejected' }
  | { kind: 'error'; error: AssistError; message: string };

/** The answer of the propose route as the next state (the doc is the plan on screen now). */
export function stateFromResult(
  doc: PlanScene,
  message: string,
  result: PartProposalResult,
  units: Units = 'metric',
): AssistState {
  if (result.kind === 'route') return { kind: 'route' };
  if (result.kind === 'question') {
    if (result.reason === 'unavailable') return { kind: 'error', error: 'unavailable', message };
    if (result.reason === 'checks_failed')
      return {
        kind: 'question',
        message,
        text: ASSIST_COPY.checksFailed,
        findings: findingRows(result.findings),
      };
    return { kind: 'question', message, text: safeQuestion(result.question), findings: [] };
  }
  const shown = showProposal(doc, result, units);
  if (!shown) return { kind: 'error', error: 'no_longer_fits', message };
  return { kind: 'proposal', message, shown, busy: false };
}

/** The undo toast's words after an accept: the code's change lines, else the piece's name. */
export function acceptedSummary(shown: ShownProposal, label: string): string {
  return shown.lines.length ? shown.lines.join('; ') : `${label} changed by Tatva AI`;
}

export type { ApplyPartCommandsResult };
