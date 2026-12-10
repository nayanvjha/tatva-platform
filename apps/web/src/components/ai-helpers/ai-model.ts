import {
  AI_TERMINAL_STATUSES,
  aiFailureOfError,
  aiFailureOfRun,
  type AiFailureKind,
  DesignBrief,
  DesignBriefVersion,
  Moodboard,
  RoomAnalysis,
  RoomAnalysisEdits,
  type AiCapabilityStatus,
  type AiRun,
  type AiRunStatus,
  type AiStatus,
  type AppFeatures,
  type BriefTimeline,
  type DesignBriefSections,
  type FeatureFlagId,
  type FeatureState,
  type Me,
  type RoomType,
} from '@tatva/contracts';
import { BRIEF, PHOTO, type AiStateName, type PhotoResult } from './copy';
import { AI_NEW_BRIEF_PATH, AI_ROOM_PATH } from './paths';

/**
 * Web AI helpers: the rules the pages share, kept free of React so they are tested directly. Each
 * helper follows the same switches as the phone app: the one flags route (`GET /app/features`,
 * EC-003) says on, off or "not set up" (on, but no real AI provider key), and `GET /ai/status` says
 * whether AI is paused, whether consent is needed and how many uses are left (only when limits
 * exist; never invented).
 */

export function featureState(features: AppFeatures | null, id: FeatureFlagId): FeatureState {
  return features?.flags[id]?.state ?? 'off';
}

export type AiRole = 'homeowner' | 'professional';
export const roleOf = (me: Me): AiRole =>
  me.active_role === 'professional' ? 'professional' : 'homeowner';
export const isSuspended = (me: Me): boolean => me.status === 'suspended' || me.suspension !== null;

/** Consent is needed while the notice asks for it or it was never given. */
export function needsConsent(status: AiStatus | null): boolean {
  return status !== null && (status.consent.required || !status.consent.given_at);
}

/** "Test answer" shows while every region is the fake adapter's `local` (D-TB-17). */
export function isTestAnswer(status: AiStatus | null): boolean {
  const r = status?.data_processing_regions ?? [];
  return r.length === 1 && r[0] === 'local';
}

export type HelperId = 'room' | 'brief' | 'moodboard' | 'redesign' | 'plan' | 'pro';
export type HelperState =
  | 'ready'
  | 'not_set_up'
  | 'paused'
  | 'limit_reached'
  /** The moodboard starts from a brief or a room reading, not on its own. */
  | 'from_result'
  | 'in_app'
  | 'in_plan_studio'
  | 'homeowners_only';

export interface HelperCard {
  id: HelperId;
  state: HelperState;
  /** Where the row leads when it can be used now; null otherwise. */
  href: string | null;
  /** The uses left, only when the API sends them. */
  usage: AiCapabilityStatus | null;
}

const LIVE: Record<'room' | 'brief' | 'moodboard' | 'redesign', keyof AiStatus['capabilities']> = {
  room: 'room_analysis',
  brief: 'design_brief',
  moodboard: 'moodboard',
  redesign: 'room_redesign',
};

/**
 * The hub's list. A helper whose flag is off is not shown at all; one that is on but has no AI
 * provider key shows as "Not set up yet", never as a working button. Room photos still open while
 * only reading is not set up, because the photos are saved in a room without AI (EC-008).
 */
export function helperCards(input: {
  features: AppFeatures | null;
  status: AiStatus | null;
  role: AiRole;
}): HelperCard[] {
  const { features, status, role } = input;
  const out: HelperCard[] = [];
  const paused = !!status && (status.paused || !status.enabled);
  const live = (
    id: 'room' | 'brief' | 'moodboard' | 'redesign',
    flag: FeatureFlagId,
    href: string | null,
  ) => {
    const state = featureState(features, flag);
    if (state === 'off') return;
    const usage = status?.capabilities[LIVE[id]] ?? null;
    if (role === 'professional') {
      out.push({ id, state: 'homeowners_only', href: null, usage: null });
      return;
    }
    if (state === 'not_set_up') {
      // EC-008 (spec 12.4 item 1): photos can still be saved while reading is not set up.
      const upload = id === 'room' && featureState(features, 'room_upload') === 'on';
      out.push({ id, state: 'not_set_up', href: upload ? href : null, usage: null });
      return;
    }
    if (paused) out.push({ id, state: 'paused', href: null, usage });
    else if (usage?.remaining === 0) out.push({ id, state: 'limit_reached', href: null, usage });
    else if (!href) out.push({ id, state: 'from_result', href: null, usage });
    else out.push({ id, state: 'ready', href, usage });
  };
  live('room', 'photo_analysis', AI_ROOM_PATH);
  live('brief', 'design_brief', AI_NEW_BRIEF_PATH);
  live('moodboard', 'moodboard', null);
  // Room redesign makes images; on the web it is shown only for its state (no image AI key here).
  const redesign = featureState(features, 'ai_redesign');
  if (redesign !== 'off')
    out.push({
      id: 'redesign',
      state: redesign === 'not_set_up' ? 'not_set_up' : 'in_app',
      href: null,
      usage: null,
    });
  const plan = featureState(features, 'plan_ai');
  if (plan !== 'off')
    out.push({
      id: 'plan',
      state: plan === 'not_set_up' ? 'not_set_up' : 'in_plan_studio',
      href: plan === 'on' ? '/studio/plan' : null,
      usage: null,
    });
  if (role === 'professional' && featureState(features, 'professional_workflows') !== 'off')
    out.push({ id: 'pro', state: 'in_app', href: null, usage: null });
  return out;
}

/** The one state panel the hub shows above the list, or none. */
export function hubPanel(input: {
  features: AppFeatures | null;
  status: AiStatus | null;
  role: AiRole;
  suspended: boolean;
  declined: boolean;
}): AiStateName | null {
  const { status } = input;
  if (input.suspended) return 'account_restricted';
  if (input.role === 'homeowner' && featureState(input.features, 'photo_analysis') === 'not_set_up')
    return 'not_set_up';
  if (status && (status.paused || !status.enabled)) return 'service_paused';
  if (needsConsent(status) && input.declined) return 'consent_declined';
  return null;
}

/** Uses left this period, only when the API sends a number (limits exist, OD-08). */
export function usageLevel(
  s: AiCapabilityStatus | null | undefined,
): { n: number; low: boolean; resetAt: string | null } | null {
  const n = s?.remaining;
  if (n === undefined || n === null || n <= 0) return null;
  return { n, low: s?.warn_at !== undefined && n <= s.warn_at, resetAt: s?.reset_at ?? null };
}

export function formatDay(iso: string): string {
  return new Date(iso).toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

/**
 * MVP-T46: what an error answer shows. A Tatva AI failure (cap reached, paused, refused, provider
 * down, not set up) becomes the same state panel the phone shows, from the one shared table in
 * contracts; anything else stays the screen's own line of words.
 */
export type AiErrorView = string | { state: AiStateName; resetDate?: string };

const FAILURE_STATE: Record<AiFailureKind, AiStateName> = {
  limit_reached: 'limit_reached',
  paused: 'service_paused',
  refused: 'content_policy',
  timed_out: 'timed_out',
  provider_down: 'provider_down',
  not_set_up: 'not_set_up',
};

export function aiErrorView(
  r: { status?: number; code: string; details?: Record<string, unknown> | null },
  fallback: string,
): AiErrorView {
  const f = aiFailureOfError(r);
  if (!f) return fallback;
  if (f.kind === 'limit_reached')
    return f.resetAt
      ? { state: 'limit_reached', resetDate: formatDay(f.resetAt) }
      : { state: 'limit_reached' };
  return { state: FAILURE_STATE[f.kind] };
}

// Runs -------------------------------------------------------------------------------------------

export const isTerminal = (status: AiRunStatus) =>
  (AI_TERMINAL_STATUSES as readonly AiRunStatus[]).includes(status);

export type RunOutcome = 'working' | 'done' | 'blocked' | 'unclear' | 'cancelled' | AiStateName;

/** What a finished (or still working) run means for the page. */
export function runOutcome(run: AiRun): RunOutcome {
  if (!isTerminal(run.status)) return 'working';
  if (run.status === 'done' || run.status === 'partial') {
    return run.error_code === 'VALIDATION_REMOVED_CONTENT' ? 'validation_removed' : 'done';
  }
  if (run.status === 'blocked_policy') return 'blocked';
  if (run.status === 'unclear_photo') return 'unclear';
  if (run.status === 'cancelled') return 'cancelled';
  // MVP-T46: the shared table (contracts) decides provider down, the same as the phone.
  if (aiFailureOfRun(run.error_code) === 'provider_down') return 'provider_down';
  switch (run.error_code) {
    case 'TIMED_OUT':
      return 'timed_out';
    case 'STALE_RUN':
      return 'stale_run';
    case 'EMPTY_OUTPUT':
      return 'empty_output';
    case 'POLICY_BLOCKED':
      return 'blocked';
    case 'NO_ADAPTER':
      return 'not_set_up';
    // ARD 03B (debt 6): a bad request or a rejected photo is not "not set up".
    case 'PROVIDER_BAD_REQUEST':
      return 'bad_request';
    case 'INPUT_REJECTED':
      return 'input_rejected';
    // ARD 06: an image came back but failed the output checks.
    case 'CHECK_FAILED':
      return 'check_failed';
    default:
      return 'failed';
  }
}

/** Named progress stages only; never a percentage (prompt 68.5). */
export function stageIndex(run: AiRun): number {
  switch (run.progress.stage) {
    case 'queued':
      return 0;
    case 'checking_photo':
      return 1;
    case 'generating':
    case 'concept':
      return 2;
    default:
      return 3;
  }
}

// Room reading -----------------------------------------------------------------------------------

export interface ReadingView {
  analysis: RoomAnalysis;
  /** The room after the person's own correction. */
  room: RoomType | null;
  roomEdited: boolean;
}

export function readAnalysis(run: AiRun): ReadingView | null {
  const out = run.output ?? {};
  const { user_edits: rawEdits, ...rest } = out;
  // The p2 answer adds `details`; the findings are read from their own route.
  const { details: _details, ...base } = rest as Record<string, unknown>;
  const parsed = RoomAnalysis.safeParse(base);
  if (!parsed.success) return null;
  const edits = RoomAnalysisEdits.safeParse(rawEdits);
  const editedRoom = edits.success ? edits.data.room_type : undefined;
  return {
    analysis: parsed.data,
    room: editedRoom ?? parsed.data.room_type,
    roomEdited: editedRoom !== undefined,
  };
}

/** What a photo check answer means for the person (D-TB-12). */
export function photoResultFrom(
  check: { result: 'ok' | 'warn'; reasons: string[] } | null,
  error: { code: string; details: Record<string, unknown> } | null,
): PhotoResult | 'still_checking' | 'not_set_up' | 'failed' {
  if (check) return check.result === 'ok' ? 'good' : ((check.reasons[0] as PhotoResult) ?? 'good');
  if (!error) return 'failed';
  if (error.code === 'AI_PHOTO_REFUSED') {
    const r = error.details.reason;
    return typeof r === 'string' && r in REFUSALS ? (r as PhotoResult) : 'wrong_file';
  }
  if (error.code === 'AI_PHOTO_UNCLEAR' && error.details.reason === 'still_checking')
    return 'still_checking';
  if (error.code === 'AI_DISABLED' && error.details.reason === 'not_set_up') return 'not_set_up';
  if (error.code === 'FILE_TOO_LARGE') return 'too_large';
  if (error.code === 'FILE_TYPE_NOT_ALLOWED') return 'wrong_file';
  return 'failed';
}
const REFUSALS = { person: 1, document: 1, not_a_room: 1, wrong_file: 1, too_large: 1 };

/** `ai.intake` (seed 014): 12,582,912 bytes; the browser can send these types. */
export const AI_INTAKE_MAX_BYTES = 12_582_912;
export const AI_INTAKE_MIME = ['image/jpeg', 'image/png', 'image/webp'] as const;

/** Wrong file and too large are refused in the browser before anything is sent. */
export function browserCheck(file: { type: string; size: number }): PhotoResult | null {
  if (!(AI_INTAKE_MIME as readonly string[]).includes(file.type.toLowerCase())) return 'wrong_file';
  if (file.size > AI_INTAKE_MAX_BYTES) return 'too_large';
  return null;
}

export const isRefusal = (r: PhotoResult) =>
  r === 'person' ||
  r === 'document' ||
  r === 'not_a_room' ||
  r === 'wrong_file' ||
  r === 'too_large';

export const photoSlotsLeft = (used: number, max: number) => Math.max(0, max - used);
export const photoChooseHelp = (used: number, max: number) =>
  PHOTO.chooseHelp(photoSlotsLeft(used, max));

// Design brief -----------------------------------------------------------------------------------

export interface BriefAnswers {
  room: RoomType | null;
  styleIds: string[];
  needs: string[];
  needOwn: string;
  keep: string[];
  keepOwn: string;
  timeline: BriefTimeline | null;
}

export const EMPTY_ANSWERS: BriefAnswers = {
  room: null,
  styleIds: [],
  needs: [],
  needOwn: '',
  keep: [],
  keepOwn: '',
  timeline: null,
};

/** The request body from the answers, as the phone app builds it (BriefBuilder `briefBody`). */
export function briefBody(a: BriefAnswers, analysisRunId?: string | null) {
  const needs = [...a.needs, a.needOwn.trim()].filter(Boolean).join(', ');
  const keep = a.keep.includes(BRIEF.nothing)
    ? ''
    : [...a.keep, a.keepOwn.trim()].filter(Boolean).join(', ');
  return {
    room_type: a.room ?? 'other',
    style_ids: a.styleIds.slice(0, 2),
    needs: needs.slice(0, 600),
    must_keep: keep.slice(0, 300),
    ...(a.timeline ? { timeline: a.timeline } : {}),
    ...(analysisRunId ? { analysis_run_id: analysisRunId } : {}),
  };
}

/** What is missing before "Write my brief" can run; null when ready. */
export function briefMissing(a: BriefAnswers): string | null {
  if (!a.room) return BRIEF.roomWhy;
  if (a.needs.length === 0 && !a.needOwn.trim()) return BRIEF.needsWhy;
  if (a.keep.length === 0 && !a.keepOwn.trim()) return BRIEF.keepWhy;
  return null;
}

/** The latest version of a done brief, or the AI draft as version 1 (BriefDocument). */
export function latestVersion(run: AiRun): DesignBriefVersion | null {
  const out = run.output;
  if (!out) return null;
  const stored = Array.isArray(out.versions) ? out.versions : [];
  const versions = stored.map((v) => DesignBriefVersion.safeParse(v)).filter((v) => v.success);
  if (versions.length > 0) return versions[versions.length - 1]!.data;
  const draft = DesignBrief.safeParse({ sections: out.sections, flags: out.flags });
  if (!draft.success) return null;
  return {
    version: 1,
    sections: draft.data.sections,
    edited_at: new Date(0).toISOString(),
    after_send: false,
    sent_at: null,
    conversation_id: null,
  };
}

export function aiDraft(run: AiRun): DesignBriefSections | null {
  const out = run.output;
  const draft = DesignBrief.safeParse({ sections: out?.sections, flags: out?.flags });
  return draft.success ? draft.data.sections : null;
}

/** An Indian mobile number typed into a section (they are refused in edits, D-TB-30). */
export const PHONE_RE = /(?:\+91[\s-]?)?[6-9]\d{4}[\s-]?\d{5}\b/;

export type EditableSection = Exclude<keyof DesignBriefSections, 'timeline'>;

/** A section's text for the edit box: questions one per line. */
export function sectionText(sections: DesignBriefSections, key: EditableSection): string {
  const v = sections[key];
  return Array.isArray(v) ? v.join('\n') : v;
}

/** The PATCH value for one section from the edit box. */
export function sectionValue(key: EditableSection, text: string): string | string[] {
  return key === 'questions_for_professional'
    ? text
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .slice(0, 6)
    : text;
}

export function readMoodboard(run: AiRun): Moodboard | null {
  const parsed = Moodboard.safeParse(run.output);
  return parsed.success ? parsed.data : null;
}
