import {
  chatSuggestions,
  type RedesignVersion,
  type WorkspaceEdit,
  type WorkspaceProject,
  type WorkspaceRun,
  type WorkspaceTurn,
} from '@tatva/contracts';
import { isActiveRun, refusalOf, runView, shortDate } from './workspace-model';
import { t } from './workspace-copy';

/**
 * ARD 10: the Chat tab's rules, free of React so they are tested directly. Every line comes from
 * the turn the server stored and the run or edit it started (never a timer, never invented).
 */

/** How many turns the project payload carries (the last 100); more come from GET turns. */
export const TURNS_IN_PAYLOAD = 100;

/** The empty chat's suggestion chips (words only; tapping one fills the box, it never sends). */
export function chipWords(p: Pick<WorkspaceProject, 'reading'>): string[] {
  return chatSuggestions(p.reading?.v3).map((s) =>
    s.kind === 'change'
      ? t('ws.chat.chip_change', { name: s.label ?? '' })
      : t('ws.chat.chip_warmer_light'),
  );
}

/** Turns in time order with no repeats (older pages first, then the payload's turns). */
export function orderedTurns(...lists: readonly (readonly WorkspaceTurn[])[]): WorkspaceTurn[] {
  const byId = new Map<string, WorkspaceTurn>();
  for (const list of lists) for (const x of list) byId.set(x.id, x);
  return [...byId.values()].sort((a, b) =>
    a.created_at === b.created_at
      ? a.role === b.role
        ? 0
        : a.role === 'member'
          ? -1
          : 1
      : a.created_at.localeCompare(b.created_at),
  );
}

export type ActionView =
  | { state: 'none' }
  | { state: 'settings'; line: string }
  | {
      state: 'queued';
      line: string;
      /** The generation run to show with `StageIndicator`, when the payload has it. */
      run: WorkspaceRun | null;
      /** The region edit whose stage line to show, when the payload has it. */
      edit: WorkspaceEdit | null;
    }
  | { state: 'done'; version: RedesignVersion | null; designs: boolean }
  | { state: 'failed'; useReturned: boolean };

const nextNumber = (p: Pick<WorkspaceProject, 'versions'>) =>
  p.versions.reduce((n, v) => Math.max(n, v.number), 0) + 1;

function editLine(
  turn: WorkspaceTurn,
  p: Pick<WorkspaceProject, 'versions'>,
  edit: WorkspaceEdit | null,
) {
  const number = nextNumber(p);
  const intent = turn.intent?.kind === 'edit' ? turn.intent : null;
  const target = intent?.target;
  if (target && 'region' in target) return t('ws.chat.action_edit_selection', { number });
  if (!target || intent?.edit_kind === 'lighting' || edit?.scope === 'whole')
    return t('ws.chat.action_edit_whole', { number });
  return t('ws.chat.action_edit', { number, name: target.label });
}

/**
 * What the reply's action line says. A reply still `queued` whose run or edit has ended reads as
 * done or failed from that run or edit, so the line does not wait on the turn row to catch up.
 */
export function actionView(
  turn: WorkspaceTurn,
  p: Pick<WorkspaceProject, 'versions' | 'runs' | 'edits'>,
): ActionView {
  const a = turn.action;
  if (turn.role !== 'assistant' || !a || a.kind === 'none' || a.kind === 'segments')
    return { state: 'none' };
  if (turn.status === 'blocked') return { state: 'none' };
  if (a.kind === 'settings')
    return turn.status === 'failed'
      ? { state: 'failed', useReturned: !!a.use_returned }
      : { state: 'settings', line: t('ws.chat.action_settings') };
  const versionOf = (id: string | null | undefined) =>
    id ? (p.versions.find((v) => v.id === id) ?? null) : null;

  if (a.kind === 'edit') {
    const edit =
      (p.edits ?? []).find((e) => (a.edit_id ? e.id === a.edit_id : e.run_id === a.run_id)) ?? null;
    let status = turn.status;
    if (status === 'queued' || status === 'planned') {
      if (edit?.status === 'done') status = 'done';
      else if (edit && ['failed', 'refused', 'cancelled'].includes(edit.status)) status = 'failed';
    }
    if (status === 'done')
      return {
        state: 'done',
        version: versionOf(a.version_id ?? edit?.result_version_id),
        designs: false,
      };
    if (status === 'failed')
      return { state: 'failed', useReturned: !!(a.use_returned ?? edit?.use_returned) };
    return { state: 'queued', line: editLine(turn, p, edit), run: null, edit };
  }

  // generation
  const run = a.run_id ? (p.runs.find((r) => r.run_id === a.run_id) ?? null) : null;
  let status = turn.status;
  if ((status === 'queued' || status === 'planned') && run && !isActiveRun(run))
    status = runView(run) === 'failure' ? 'failed' : 'done';
  if (status === 'done') return { state: 'done', version: null, designs: true };
  if (status === 'failed')
    return { state: 'failed', useReturned: !!(a.use_returned ?? run?.use_returned) };
  return { state: 'queued', line: t('ws.chat.action_generation'), run, edit: null };
}

/** The options of an `ask` reply, as buttons (only on the newest reply). */
export function askOptions(turn: WorkspaceTurn): string[] {
  return turn.intent?.kind === 'ask' ? (turn.intent.options ?? []) : [];
}

export type ChatRefusal =
  | { kind: 'not_set_up' }
  /** MVP-T46 follow-up: anything else behind `AI_DISABLED` (paused, a provider outage, an unknown
   * reason) reads as its own honest line instead of the chat's blanket "not set up," and the
   * composer stays usable, since it is worth trying again rather than permanently off. */
  | { kind: 'paused'; line: string }
  | { kind: 'consent' }
  | { kind: 'limit'; line: string }
  | { kind: 'send_failed'; network: boolean };

/** A refused send in the chat's own words. A network failure keeps the nonce for the retry. */
export function chatRefusalOf(r: {
  status: number;
  code: string;
  details: Record<string, unknown>;
}): ChatRefusal {
  if (r.code === 'AI_DISABLED') {
    const refusal = refusalOf(r);
    if (refusal.kind === 'not_set_up') return { kind: 'not_set_up' };
    return { kind: 'paused', line: refusal.text };
  }
  if (r.code === 'AI_CONSENT_REQUIRED') return { kind: 'consent' };
  if (r.code === 'AI_LIMIT_REACHED') {
    const at = typeof r.details.reset_at === 'string' ? r.details.reset_at : null;
    return {
      kind: 'limit',
      line: at ? t('ws.chat.limit', { date: shortDate(at) }) : t('ws.err.ai_limit_reached_no_date'),
    };
  }
  return { kind: 'send_failed', network: r.status === 0 };
}
