/*
 * ARD 10 (prompt 10 G): the rules of the phone Chat tab, kept free of React so they are tested
 * directly: the suggestion chips, the action line of an assistant turn, the ask options and the
 * refusal of a send. The words are the `ws.chat.*` keys, identical on web and phone.
 */

import {
  chatSuggestions,
  type RoomReadingV3,
  type WorkspaceEdit,
  type WorkspaceProject,
  type WorkspaceRun,
  type WorkspaceTurn,
} from '@tatva/contracts';
import { t } from './workspace-copy';
import { isActiveRun, shortDate } from './workspace-model';

/** The project payload carries the latest 100 turns; older ones come from `GET .../turns`. */
export const PAYLOAD_TURNS = 100;

/** The chips of an empty chat: up to three "Change the <thing>" and "Warmer evening light". */
export function chatChips(reading: RoomReadingV3 | null | undefined): string[] {
  return chatSuggestions(reading).map((c) =>
    c.kind === 'change'
      ? t('ws.chat.chip_change', { name: c.label ?? '' })
      : t('ws.chat.chip_warmer_light'),
  );
}

export const highestVersionNumber = (p: Pick<WorkspaceProject, 'versions'>) =>
  p.versions.reduce((n, v) => Math.max(n, v.number), 0);

export interface ChatAction {
  /** "Making version 8: about the floor only", "Making new designs", "Saved to your settings...". */
  line: string | null;
  /** The run to show with the existing StageIndicator while it is active. */
  run: WorkspaceRun | null;
  /** The edit in progress (its stage line), when the action is an edit. */
  edit: WorkspaceEdit | null;
  /** "See version N" for a finished edit. */
  seeVersion: { id: string; number: number } | null;
  /** "See the new designs" for a finished generation. */
  seeDesigns: boolean;
  done: boolean;
  failed: boolean;
  /** "Nothing was used up." */
  returned: boolean;
}

/** What the action line under one assistant reply says, from the turn and the live payload. */
export function chatAction(
  turn: WorkspaceTurn,
  p: Pick<WorkspaceProject, 'versions' | 'runs' | 'edits'>,
): ChatAction {
  const none: ChatAction = {
    line: null,
    run: null,
    edit: null,
    seeVersion: null,
    seeDesigns: false,
    done: false,
    failed: false,
    returned: false,
  };
  if (turn.role !== 'assistant') return none;
  const a = turn.action ?? null;
  if (turn.status === 'failed') return { ...none, failed: true, returned: !!a?.use_returned };
  if (turn.status === 'blocked' || !a || a.kind === 'none' || a.kind === 'segments') return none;
  if (a.kind === 'settings') return { ...none, line: t('ws.chat.action_settings') };

  const run = a.run_id ? (p.runs.find((r) => r.run_id === a.run_id) ?? null) : null;
  const edit = a.edit_id ? ((p.edits ?? []).find((e) => e.id === a.edit_id) ?? null) : null;
  const done = turn.status === 'done';

  if (a.kind === 'generation') {
    return {
      ...none,
      line: done ? t('ws.chat.action_done') : t('ws.chat.action_generation'),
      run: run && isActiveRun(run) ? run : null,
      seeDesigns: done,
      done,
    };
  }

  // An edit: "Making version {next}" while it runs; "See version {its number}" when done.
  const made = a.version_id ? p.versions.find((v) => v.id === a.version_id) : undefined;
  if (done) {
    return {
      ...none,
      line: t('ws.chat.action_done'),
      seeVersion: made ? { id: made.id, number: made.number } : null,
      done: true,
    };
  }
  const number = highestVersionNumber(p) + 1;
  const intent = turn.intent?.kind === 'edit' ? turn.intent : null;
  let line: string;
  if (intent && 'label' in intent.target)
    line = t('ws.chat.action_edit', { number, name: intent.target.label });
  else if (intent && 'region' in intent.target)
    line = t('ws.chat.action_edit_selection', { number });
  else line = t('ws.chat.action_edit_whole', { number });
  const activeEdit = edit && (edit.status === 'queued' || edit.status === 'running') ? edit : null;
  return { ...none, line, edit: activeEdit, run: run && isActiveRun(run) ? run : null };
}

/** The ask options of a turn (buttons that send), or none. */
export const askOptions = (turn: WorkspaceTurn): string[] =>
  turn.role === 'assistant' && turn.intent?.kind === 'ask' ? (turn.intent.options ?? []) : [];

export type ChatRefusal =
  | { kind: 'not_set_up' }
  | { kind: 'consent' }
  | { kind: 'limit'; resetAt: string | null }
  | { kind: 'network' }
  | { kind: 'failed' };

/** What a refused send shows (the API error table of prompt 10 E). */
export function chatRefusalOf(r: {
  status: number;
  code: string;
  details: Record<string, unknown>;
}): ChatRefusal {
  if (r.code === 'AI_DISABLED' || r.status === 503) return { kind: 'not_set_up' };
  if (r.code === 'AI_CONSENT_REQUIRED') return { kind: 'consent' };
  if (r.code === 'AI_LIMIT_REACHED' || r.status === 429) {
    const at = r.details.reset_at;
    return { kind: 'limit', resetAt: typeof at === 'string' ? at : null };
  }
  if (r.status === 0) return { kind: 'network' };
  return { kind: 'failed' };
}

/** The limit words with the date when the server sent one. */
export const chatLimitLine = (resetAt: string | null) =>
  resetAt ? t('ws.chat.limit', { date: shortDate(resetAt) }) : t('ws.err.ai_limit_reached_no_date');
