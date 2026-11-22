import {
  RedesignKeep,
  type AiRun,
  type CreateRoomRedesign,
  type RedesignBudget,
  type ReviseRoomRedesign,
  type RoomRedesign,
} from '@tatva/contracts';
import { aiError } from '@/components/ai-helpers/ai-client';
import type { MemberResult } from '@/lib/member-api';
import { WALL_ERRORS } from './copy';

/** Wall Studio rules, kept free of React so they are tested directly. */

/** The free-text box holds at most this many characters (the redesign contract allows more). */
export const WALL_TEXT_MAX = 200;
export const WALL_DESIGNS_MAX = 3;
export const WALL_DESIGNS_DEFAULT = 3;
export const WALL_BUDGET_DEFAULT: RedesignBudget = 'moderate';
export const WALL_BUDGETS: readonly RedesignBudget[] = ['refresh', 'moderate', 'makeover'];
export const WALL_KEEPS: readonly RedesignKeep[] = RedesignKeep.options;
/** How often the result page re-reads a run that is still working. */
export const WALL_POLL_MS = 3_000;
/** A photo shorter than this on its short side gets the "clearer photo" note (never a block). */
export const WALL_MIN_SHORT_SIDE = 800;
export const WALL_MAX_BYTES = 12_582_912;
export const WALL_MIME = ['image/jpeg', 'image/png', 'image/webp'] as const;

/** Wrong type or too large stops a photo in the browser before anything is sent. */
export function wallFileProblem(file: { type: string; size: number }): 'type' | 'size' | null {
  if (!(WALL_MIME as readonly string[]).includes(file.type.toLowerCase())) return 'type';
  if (file.size > WALL_MAX_BYTES) return 'size';
  return null;
}

export const isSmallPhoto = (width: number, height: number) =>
  Math.min(width, height) < WALL_MIN_SHORT_SIDE;

/**
 * A suggestion added to the text: joined with a comma, never twice, never past the limit (then the
 * text is left as it is).
 */
export function appendWords(text: string, words: string, max = WALL_TEXT_MAX): string {
  const now = text.trim();
  if (hasWords(now, words)) return text;
  const next = now ? `${now.replace(/[,\s]+$/, '')}, ${words}` : words;
  return next.length > max ? text : next;
}

export const hasWords = (text: string, words: string) =>
  text.toLowerCase().includes(words.toLowerCase());

export interface WallAnswers {
  text: string;
  budget: RedesignBudget;
  keep: RedesignKeep[];
  count: number;
}

export const EMPTY_WALL_ANSWERS: WallAnswers = {
  text: '',
  budget: WALL_BUDGET_DEFAULT,
  keep: [],
  count: WALL_DESIGNS_DEFAULT,
};

/** `POST /rooms/redesigns` body from the form (CreateRoomRedesign). */
export function createBody(setId: string, a: WallAnswers): CreateRoomRedesign {
  const keep = WALL_KEEPS.filter((k) => a.keep.includes(k));
  return {
    set_id: setId,
    description: a.text.trim().slice(0, WALL_TEXT_MAX),
    budget: a.budget,
    keep,
    variations: Math.min(WALL_DESIGNS_MAX, Math.max(1, Math.round(a.count))),
  };
}

/** `POST /rooms/redesigns/{runId}/revise` body (ReviseRoomRedesign): one design from one variation. */
export function reviseBody(fromFileId: string, text: string): ReviseRoomRedesign {
  return {
    from_file_id: fromFileId,
    description: text.trim().slice(0, WALL_TEXT_MAX),
    variations: 1,
  };
}

/** The designs of a run, in order, only those with an image. */
export function variationFiles(redesign: RoomRedesign): string[] {
  return [...redesign.run.outputs]
    .sort((a, b) => a.variant_index - b.variant_index)
    .map((o) => o.file_id)
    .filter((f): f is string => f !== null);
}

/** Which of the three named stages the run is in, from its real progress. */
export function wallStage(run: AiRun): number {
  switch (run.progress.stage) {
    case 'queued':
    case 'checking_photo':
      return 0;
    case 'generating':
    case 'concept':
      return 1;
    default:
      return 2;
  }
}

export type WallOutcome = 'working' | 'done' | 'blocked' | 'failed' | 'empty';

export function wallOutcome(r: RoomRedesign): WallOutcome {
  const s = r.run.status;
  if (s === 'queued' || s === 'running' || s === 'partial') return 'working';
  if (s === 'done') return variationFiles(r).length ? 'done' : 'empty';
  if (s === 'blocked_policy' || s === 'unclear_photo') return 'blocked';
  return 'failed';
}

/** What a failed start means for the form. */
export type StartProblem =
  { kind: 'not_set_up' } | { kind: 'consent' } | { kind: 'message'; text: string };

export function startProblem(r: Extract<MemberResult<unknown>, { ok: false }>): StartProblem {
  if (r.code === 'AI_DISABLED' && r.details.reason === 'not_set_up') return { kind: 'not_set_up' };
  if (r.code === 'AI_CONSENT_REQUIRED') return { kind: 'consent' };
  return { kind: 'message', text: wallError(r) };
}

export function wallError(r: { code: string; details: Record<string, unknown> }): string {
  return WALL_ERRORS[r.code] ?? aiError({ ok: false, status: 0, ...r });
}

/** Reads a local image's size; null when the browser cannot tell (the note is then skipped). */
export function imageSize(src: string): Promise<{ width: number; height: number } | null> {
  if (typeof Image === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    const img = new Image();
    const timer = setTimeout(() => resolve(null), 5_000);
    img.onload = () => {
      clearTimeout(timer);
      resolve(img.naturalWidth ? { width: img.naturalWidth, height: img.naturalHeight } : null);
    };
    img.onerror = () => {
      clearTimeout(timer);
      resolve(null);
    };
    img.src = src;
  });
}
