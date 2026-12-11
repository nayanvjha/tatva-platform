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
import type { Selection } from '@/lib/workspace';
import { t } from './workspace-copy';
import {
  isActiveRun,
  madeConcepts,
  refusalOf,
  shortDate,
  successShown,
  versionOrdinal,
} from './workspace-model';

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

/** RR-6: the highest number members see (the original photo is not a numbered version). */
export const highestVersionNumber = (p: Pick<WorkspaceProject, 'versions'>) =>
  p.versions.filter((v) => v.kind !== 'original').length;

/**
 * RR-5: the project has a result to refine (a stored AI picture: a concept with a file id, or a
 * version that is not the photo).
 */
export const hasResult = (p: Pick<WorkspaceProject, 'versions' | 'runs'>): boolean =>
  p.versions.some((v) => v.kind !== 'original') || p.runs.some((r) => successShown(r));

/**
 * RR-5: chat first. Once there is a result and chat is on, the sheet opens on Chat with the
 * composer at peek height. While chat is not on, today's layout stays (Settings first).
 */
export const chatFirst = (p: Pick<WorkspaceProject, 'versions' | 'runs' | 'chat_state'>): boolean =>
  p.chat_state === 'on' && hasResult(p);

/** RR-5: one picture in the thread: a stored version or concept a turn made. */
export interface ChatPicture {
  fileId: string;
  /** "Version 3", "Design 2". */
  label: string;
  /** What tapping it shows on the canvas. */
  select: Selection;
}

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
  /** RR-5: the pictures this turn made (a finished edit's version, a finished run's concepts). */
  pictures: ChatPicture[];
  /** RR-5: the turn's image step is still working (one progress bubble, from the real stage). */
  working: boolean;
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
    pictures: [],
    working: false,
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
    const pictures: ChatPicture[] =
      done && run
        ? madeConcepts(run)
            .filter((c) => c.file_id && c.review !== 'held')
            .slice(0, 4)
            .map((c, i) => {
              const version = c.version_id ? p.versions.find((v) => v.id === c.version_id) : null;
              return {
                fileId: c.file_id!,
                label: version
                  ? t('ws.chat.picture_version', {
                      number: versionOrdinal(version, p.versions) ?? version.number,
                    })
                  : t('ws.chat.picture_design', { number: i + 1 }),
                select: { kind: 'concept', runId: run.run_id, outputId: c.output_id },
              };
            })
        : [];
    const activeRun = run && isActiveRun(run) ? run : null;
    return {
      ...none,
      line: done ? t('ws.chat.action_done') : t('ws.chat.action_generation'),
      run: activeRun,
      seeDesigns: done,
      done,
      pictures,
      working: !done && (activeRun !== null || !run),
    };
  }

  // An edit: "Making version {next}" while it runs; "See version {its number}" when done.
  const made = a.version_id ? p.versions.find((v) => v.id === a.version_id) : undefined;
  if (done) {
    return {
      ...none,
      line: t('ws.chat.action_done'),
      seeVersion: made
        ? { id: made.id, number: versionOrdinal(made, p.versions) ?? made.number }
        : null,
      done: true,
      pictures: made
        ? [
            {
              fileId: made.file_id,
              label: t('ws.chat.picture_version', {
                number: versionOrdinal(made, p.versions) ?? made.number,
              }),
              select: { kind: 'version', versionId: made.id },
            },
          ]
        : [],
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
  return {
    ...none,
    line,
    edit: activeEdit,
    run: run && isActiveRun(run) ? run : null,
    working: activeEdit !== null || !edit,
  };
}

/**
 * RR-5: the one turn whose image step is working, newest first (the thread shows one progress
 * bubble, under that turn).
 */
export function workingTurnId(
  turns: readonly WorkspaceTurn[],
  p: Pick<WorkspaceProject, 'versions' | 'runs' | 'edits'>,
): string | null {
  for (let i = turns.length - 1; i >= 0; i -= 1) {
    const turn = turns[i]!;
    if (turn.role === 'assistant' && chatAction(turn, p).working) return turn.id;
  }
  return null;
}

/**
 * RR-5: the member words a failed turn answered, for Try again. Only when the failure gave its use
 * back (or used none), so a retry never charges twice; null otherwise.
 */
export function retryWords(
  turns: readonly WorkspaceTurn[],
  turnId: string,
  p: Pick<WorkspaceProject, 'versions' | 'runs' | 'edits'>,
): string | null {
  const at = turns.findIndex((x) => x.id === turnId);
  const turn = turns[at];
  if (!turn || turn.role !== 'assistant') return null;
  const action = chatAction(turn, p);
  if (!action.failed || !action.returned) return null;
  for (let i = at - 1; i >= 0; i -= 1) {
    const prev = turns[i]!;
    if (prev.role === 'member') return prev.text.trim() || null;
    if (prev.role === 'assistant') return null;
  }
  return null;
}

/** The ask options of a turn (buttons that send), or none. */
export const askOptions = (turn: WorkspaceTurn): string[] =>
  turn.role === 'assistant' && turn.intent?.kind === 'ask' ? (turn.intent.options ?? []) : [];

export type ChatRefusal =
  | { kind: 'not_set_up' }
  /** MVP-T46 follow-up: anything else behind `AI_DISABLED` (a pause, the kill switch, an unknown
   * reason, and now the same provider-outage words every other Tatva AI screen already shows)
   * reads as its own honest line instead of the chat's blanket "not set up," and the composer
   * stays usable, since it is worth trying again rather than permanently off. */
  | { kind: 'paused'; text: string }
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
  if (r.code === 'AI_CONSENT_REQUIRED') return { kind: 'consent' };
  if (r.code === 'AI_LIMIT_REACHED' || r.status === 429) {
    const at = r.details.reset_at;
    return { kind: 'limit', resetAt: typeof at === 'string' ? at : null };
  }
  if (r.code === 'AI_DISABLED') {
    const refusal = refusalOf(r);
    if (refusal.kind === 'not_set_up') return { kind: 'not_set_up' };
    return { kind: 'paused', text: refusal.text };
  }
  if (r.status === 0) return { kind: 'network' };
  return { kind: 'failed' };
}

/** The limit words with the date when the server sent one. */
export const chatLimitLine = (resetAt: string | null) =>
  resetAt ? t('ws.chat.limit', { date: shortDate(resetAt) }) : t('ws.err.ai_limit_reached_no_date');
