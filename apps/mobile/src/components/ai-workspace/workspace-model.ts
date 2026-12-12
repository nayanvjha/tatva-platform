import {
  AI_ACTIVE_STATUSES,
  PROVIDER_DOWN_TEXT,
  PROVIDER_DOWN_TITLE,
  READING_ROOM_LABELS,
  WORKSPACE_DEFAULT_CONCEPTS,
  WORKSPACE_SEED_MAX,
  type GenerateConceptsRequest,
  type PreservationMode,
  type RedesignVersion,
  type ReferenceAnalysis,
  type ReferenceRefusal,
  type WorkspaceConcept,
  type WorkspaceEdit,
  type WorkspacePreferences,
  type WorkspaceProject,
  type WorkspaceReading,
  type WorkspaceReference,
  type WorkspaceRun,
  type WorkspaceSettings,
  type WorkspaceUses,
  type WorkspaceBudgetBand,
} from '@tatva/contracts';
import { featureState, type Features } from '@/lib/features';
import { t, type WsKey } from './workspace-copy';

/**
 * Phone twin of `apps/web/src/components/ai-workspace/workspace-model.ts` (04A): the same rules and
 * the same words, kept in step by the shared case table in `workspace-model.test.ts` (04B task 13).
 * Only the feature reader differs (the phone's `Features` map from `lib/features`).
 *
 * AI Redesign workspace rules, kept free of React so they are tested directly: the stage line, the
 * Generate button's state and reason, the "N changed" count, the draft comparison, the request
 * body, the refusal reading and the poll delays. Every number on screen comes from the payload
 * (never invented), and no stage line is shown that the server did not send.
 */

// ---- runs -------------------------------------------------------------------------------------

export const isActiveRun = (run: WorkspaceRun) =>
  (AI_ACTIVE_STATUSES as readonly string[]).includes(run.status);

/** Runs newest first (the API sends them so; sorted again so a client never depends on it). */
export function runsNewestFirst(p: Pick<WorkspaceProject, 'runs'>): WorkspaceRun[] {
  return [...p.runs].sort((a, b) => b.created_at.localeCompare(a.created_at));
}

export const activeRunOf = (p: Pick<WorkspaceProject, 'runs'>) =>
  runsNewestFirst(p).find(isActiveRun) ?? null;
export const newestRunOf = (p: Pick<WorkspaceProject, 'runs'>) => runsNewestFirst(p)[0] ?? null;

/** Concepts that have a picture. */
export const madeConcepts = (run: WorkspaceRun): WorkspaceConcept[] =>
  run.concepts.filter((c) => c.file_id !== null);

/** How many concepts the run was asked for (from its progress), at least the ones it holds. */
export const askedConcepts = (run: WorkspaceRun) => Math.max(run.of ?? 0, run.concepts.length, 1);

export type RunView =
  | 'queued'
  | 'preparing_brief'
  | 'generating'
  | 'checking'
  | 'saving'
  | 'partial'
  | 'partial_final'
  | 'success'
  | 'failure';

/** What the run means for the screen, from its stage and status only (no timers). */
export function runView(run: WorkspaceRun): RunView {
  const made = madeConcepts(run).length;
  switch (run.stage) {
    case 'queued':
    case 'preparing_brief':
    case 'generating':
    case 'checking':
    case 'saving':
      return run.stage;
    case 'partial':
      return isActiveRun(run) ? 'partial' : 'partial_final';
    case 'done':
      if (made === 0) return 'failure';
      return made < askedConcepts(run) ? 'partial_final' : 'success';
    default:
      return made > 0 ? 'partial_final' : 'failure';
  }
}

/** The one stage line (`ws.state.*`); the concept counter comes from the run, never a timer. */
export function stageLine(run: WorkspaceRun): string {
  const made = madeConcepts(run).length;
  const of = askedConcepts(run);
  switch (runView(run)) {
    case 'queued':
      return t('ws.state.queued');
    case 'preparing_brief':
      return t('ws.state.preparing_brief');
    case 'generating':
      return run.of && run.of > 1 && run.concept
        ? t('ws.state.generating', { concept: run.concept, of: run.of })
        : t('ws.state.generating_one');
    case 'checking':
      return t('ws.state.checking');
    case 'saving':
      return t('ws.state.saving');
    case 'partial':
      return t('ws.state.partial', { n: made, of });
    case 'partial_final':
      return t('ws.state.partial_final', { n: made, of });
    case 'success':
      return made === 1 ? t('ws.state.success_one') : t('ws.state.success');
    default:
      return t('ws.state.failure');
  }
}

const RUN_ERROR_KEYS: Record<string, WsKey> = {
  PROVIDER_UNAVAILABLE: 'ws.run.provider_unavailable',
  PROVIDER_RATE_LIMITED: 'ws.run.provider_rate_limited',
  TIMED_OUT: 'ws.run.timed_out',
  EMPTY_OUTPUT: 'ws.run.empty_output',
  VALIDATION_REMOVED_CONTENT: 'ws.run.validation_removed_content',
  POLICY_BLOCKED: 'ws.run.policy_blocked',
  UNCLEAR_PHOTO: 'ws.run.unclear_photo',
  CANCELLED: 'ws.run.cancelled',
  INPUT_UNAVAILABLE: 'ws.run.input_unavailable',
  NO_ADAPTER: 'ws.run.no_adapter',
  INTERNAL: 'ws.run.internal',
  PROVIDER_BAD_REQUEST: 'ws.run.provider_bad_request',
  INPUT_REJECTED: 'ws.run.input_rejected',
  STALE_RUN: 'ws.run.stale_run',
  CHECK_FAILED: 'ws.run.check_failed',
};

/** The failure line for a run's error code (status words when the run has no code). */
export function runErrorLine(run: WorkspaceRun): string {
  if (run.error_code && RUN_ERROR_KEYS[run.error_code]) return t(RUN_ERROR_KEYS[run.error_code]!);
  if (run.status === 'blocked_policy') return t('ws.run.policy_blocked');
  if (run.status === 'unclear_photo') return t('ws.run.unclear_photo');
  if (run.status === 'cancelled') return t('ws.run.cancelled');
  return t('ws.run.internal');
}

// ---- dates and uses ------------------------------------------------------------------------------

/** The member's local short date, for example "30 Nov" (04-COPY placeholder rule). */
export function shortDate(iso: string): string {
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
}

/** "Uses 1 of N left until <date>" only when the server sends both numbers; never invented. */
export function usesLine(uses: WorkspaceUses | null | undefined): string | null {
  if (!uses || uses.remaining === undefined) return null;
  if (uses.remaining === 0)
    return uses.reset_at
      ? t('ws.gen.uses_none', { date: shortDate(uses.reset_at) })
      : t('ws.err.ai_limit_reached_no_date');
  if (!uses.reset_at) return null;
  return t('ws.gen.uses', { n: uses.remaining, date: shortDate(uses.reset_at) });
}

// ---- refusals --------------------------------------------------------------------------------------

export type Refusal =
  | { kind: 'not_set_up'; text: string }
  | { kind: 'paused'; text: string }
  | { kind: 'limit'; resetAt: string | null; text: string }
  | { kind: 'consent'; text: string }
  | { kind: 'run_in_progress'; text: string }
  | { kind: 'message'; text: string };

const API_ERROR_KEYS: Record<string, WsKey> = {
  VALIDATION_FAILED: 'ws.err.validation_failed',
  DESIGN_VERSION_CONFLICT: 'ws.err.design_version_conflict',
  NOT_FOUND: 'ws.err.not_found',
  RATE_LIMITED: 'ws.err.rate_limited',
  NETWORK: 'ws.err.network',
};

/** Plain words for any error answer (`ws.err.*`). */
export function errorLine(r: { code: string; details: Record<string, unknown> }): string {
  return refusalOf(r).text;
}

/** What an error answer means for the Generate bar (03-FLOWS states 1.17 to 1.22). */
export function refusalOf(r: { code: string; details: Record<string, unknown> }): Refusal {
  const reason = typeof r.details.reason === 'string' ? r.details.reason : null;
  switch (r.code) {
    case 'AI_DISABLED':
      if (reason === 'not_set_up')
        return { kind: 'not_set_up', text: t('ws.err.ai_disabled_not_set_up') };
      if (reason === 'no_adapter')
        return { kind: 'not_set_up', text: t('ws.err.ai_disabled_no_adapter') };
      if (reason === 'capability_off')
        return { kind: 'not_set_up', text: t('ws.err.ai_disabled_capability_off') };
      if (reason === 'paused') return { kind: 'paused', text: t('ws.err.ai_disabled_paused') };
      if (reason === 'capability_paused')
        return { kind: 'paused', text: t('ws.err.ai_disabled_capability_paused') };
      // MVP-T46 follow-up: the outside service failed, not Tatva's own pause or switch; told apart
      // from the rest so Generate (and the chat) can say it is worth trying again soon.
      if (reason === 'provider_unavailable' || reason === 'unavailable')
        return { kind: 'message', text: `${PROVIDER_DOWN_TITLE}. ${PROVIDER_DOWN_TEXT}` };
      return { kind: 'message', text: t('ws.err.ai_disabled') };
    case 'AI_LIMIT_REACHED': {
      const at = typeof r.details.reset_at === 'string' ? r.details.reset_at : null;
      return {
        kind: 'limit',
        resetAt: at,
        text: at
          ? t('ws.err.ai_limit_reached', { date: shortDate(at) })
          : t('ws.err.ai_limit_reached_no_date'),
      };
    }
    case 'AI_CONSENT_REQUIRED':
      return { kind: 'consent', text: t('ws.err.ai_consent_required') };
    case 'AI_OUTPUT_UNDER_REVIEW':
      return {
        kind: 'message',
        text: t(r.details.state === 'held' ? 'ws.review.held' : 'ws.review.checking'),
      };
    case 'AI_RUN_IN_PROGRESS':
      return { kind: 'run_in_progress', text: t('ws.err.ai_run_in_progress') };
    default:
      return { kind: 'message', text: t(API_ERROR_KEYS[r.code] ?? 'ws.err.unknown') };
  }
}

// ---- settings ------------------------------------------------------------------------------------

/** The most concepts one run may ask for: 1 while `redesign_variations` is not on. */
export function conceptCap(
  project: Pick<WorkspaceProject, 'limits'> | null,
  features: Features,
): number {
  if (featureState(features, 'redesign_variations') !== 'on') return 1;
  return project?.limits.max_concepts ?? WORKSPACE_DEFAULT_CONCEPTS;
}

export const effectiveConcepts = (s: WorkspaceSettings, cap: number) =>
  Math.min(cap, Math.max(1, s.concepts ?? WORKSPACE_DEFAULT_CONCEPTS));

/** Fine-tune rows not at their default (`ws.settings.changed`). Seed counts only when shown. */
export function overrideCount(s: WorkspaceSettings, cap: number, seedShown: boolean): number {
  const changed = [
    (s.lighting?.time_of_day ?? 'auto') !== 'auto',
    (s.lighting?.fixtures ?? 'auto') !== 'auto',
    (s.furnishing ?? 'auto') !== 'auto',
    (s.plants ?? 'auto') !== 'auto',
    (s.accessories ?? 'auto') !== 'auto',
    (s.materials?.floor ?? null) !== null,
    (s.materials?.walls ?? null) !== null,
    (s.colour_mood ?? 'auto') !== 'auto',
    (s.camera?.mode ?? 'auto') !== 'auto',
    cap > 1 && effectiveConcepts(s, cap) !== Math.min(cap, WORKSPACE_DEFAULT_CONCEPTS),
    seedShown && s.seed !== undefined && s.seed !== null,
  ];
  return changed.filter(Boolean).length;
}

/** "Reset to Auto": every Fine-tune row back to its default; the visible rows are kept. */
export function resetFineTune(s: WorkspaceSettings): WorkspaceSettings {
  const keep: WorkspaceSettings = {};
  if (s.room_type !== undefined) keep.room_type = s.room_type;
  if (s.style_id !== undefined) keep.style_id = s.style_id;
  if (s.prompt !== undefined) keep.prompt = s.prompt;
  if (s.preservation !== undefined) keep.preservation = s.preservation;
  if (s.references !== undefined) keep.references = s.references;
  // ARD 07: the Vastu panel and the learned preferences are not image controls; Reset keeps them.
  if (s.vastu !== undefined) keep.vastu = s.vastu;
  if (s.preferences !== undefined) keep.preferences = s.preferences;
  return keep;
}

/** What stays: choosing Strict while the camera is manual puts the camera back to Auto. */
export function withPreservation(s: WorkspaceSettings, mode: PreservationMode): WorkspaceSettings {
  const next: WorkspaceSettings = { ...s, preservation: mode };
  if (mode === 'strict' && s.camera?.mode === 'manual') next.camera = { mode: 'auto' };
  return next;
}

/** Stable JSON: two drafts are the same when every key and value match, in any order. */
export function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(',')}]`;
  if (v && typeof v === 'object') {
    const entries = Object.entries(v as Record<string, unknown>)
      .filter(([, x]) => x !== undefined)
      .sort(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, x]) => `${JSON.stringify(k)}:${stableJson(x)}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

export const sameDraft = (a: WorkspaceSettings, b: WorkspaceSettings) =>
  stableJson(withoutPreferences(a)) === stableJson(withoutPreferences(b));

// ---- ARD 07: what Tatva remembers (server-owned preferences) -------------------------------------

/**
 * ARD 07: `settings.preferences` is server-owned. A routine save (`PATCH`) and a Generate leave it
 * out, so the server keeps what it stored (a keep may have changed it meanwhile); only an explicit
 * edit (remove a chip, Clear) sends it.
 */
export function withoutPreferences(s: WorkspaceSettings): WorkspaceSettings {
  if (!('preferences' in s) && !('references' in s)) return s;
  // ARD 08: `settings.references` is server-owned too (the reference rows are the truth), so the
  // phone never writes it back.
  const { preferences: _dropped, references: _rows, ...rest } = s;
  return rest;
}

export type PrefKind =
  'liked_style' | 'disliked_style' | 'liked_material' | 'avoid_material' | 'mood';

/** One removable "What Tatva remembers" chip. */
export interface PrefChip {
  key: string;
  kind: PrefKind;
  value: string;
  text: string;
}

/** A slug as plain words: `light-oak` reads "light oak". */
export const slugWords = (slug: string) => slug.replace(/[-_]+/g, ' ').trim();

/** The chips for a project's preferences, in a fixed order; names come from the style list. */
export function preferenceChips(
  p: WorkspacePreferences | null | undefined,
  styleName: (slug: string) => string = slugWords,
): PrefChip[] {
  if (!p) return [];
  const out: PrefChip[] = [];
  for (const v of p.liked_styles)
    out.push({ key: `ls:${v}`, kind: 'liked_style', value: v, text: styleName(v) });
  for (const v of p.liked_materials)
    out.push({ key: `lm:${v}`, kind: 'liked_material', value: v, text: slugWords(v) });
  if (p.colour_mood)
    out.push({
      key: `mood:${p.colour_mood}`,
      kind: 'mood',
      value: p.colour_mood,
      text: t(`ws.fine.mood.${p.colour_mood}` as WsKey),
    });
  for (const v of p.disliked_styles)
    out.push({
      key: `ds:${v}`,
      kind: 'disliked_style',
      value: v,
      text: t('ws.prefs.disliked', { style: styleName(v) }),
    });
  for (const v of p.avoid_materials)
    out.push({
      key: `am:${v}`,
      kind: 'avoid_material',
      value: v,
      text: t('ws.prefs.disliked', { style: slugWords(v) }),
    });
  return out;
}

/** The preferences without one chip (the full object is sent, with a new time stamp). */
export function withoutChip(
  p: WorkspacePreferences,
  chip: Pick<PrefChip, 'kind' | 'value'>,
  now: string,
): WorkspacePreferences {
  const drop = (list: string[]) => list.filter((v) => v !== chip.value);
  return {
    liked_styles: chip.kind === 'liked_style' ? drop(p.liked_styles) : p.liked_styles,
    disliked_styles: chip.kind === 'disliked_style' ? drop(p.disliked_styles) : p.disliked_styles,
    liked_materials: chip.kind === 'liked_material' ? drop(p.liked_materials) : p.liked_materials,
    avoid_materials: chip.kind === 'avoid_material' ? drop(p.avoid_materials) : p.avoid_materials,
    colour_mood: chip.kind === 'mood' ? null : p.colour_mood,
    updated_at: now,
  };
}

/** "Clear": every list empty and no colour mood. */
export const clearedPreferences = (now: string): WorkspacePreferences => ({
  liked_styles: [],
  disliked_styles: [],
  liked_materials: [],
  avoid_materials: [],
  colour_mood: null,
  updated_at: now,
});

/** The describe box: over the limit or holding markup (the API refuses `<` and `>`). */
export function promptProblem(text: string, max: number): 'over' | 'markup' | null {
  if (text.length > max) return 'over';
  if (/[<>]/.test(text)) return 'markup';
  return null;
}

/** A seed typed in the field: a whole number of up to 15 digits, or blank (null). */
export function parseSeed(raw: string): number | null | 'invalid' {
  const v = raw.trim();
  if (!v) return null;
  if (!/^\d{1,15}$/.test(v)) return 'invalid';
  const n = Number(v);
  return n <= WORKSPACE_SEED_MAX ? n : 'invalid';
}

/** `POST /workspace/projects/:id/generations` body from the draft. */
export function generateRequest(
  s: WorkspaceSettings,
  input: {
    cap: number;
    seedSupported: boolean;
    regenerate: boolean;
    /**
     * RR-8: the budget band chosen on this screen (null: "Not set"); undefined sends no key, so
     * the request is byte for byte what it was before and the server uses the saved band.
     */
    budgetBand?: WorkspaceBudgetBand | null;
  },
): GenerateConceptsRequest {
  const concepts = effectiveConcepts(s, input.cap);
  const settings: WorkspaceSettings = { ...withoutPreferences(s), concepts };
  if (!input.seedSupported) delete settings.seed;
  return {
    settings,
    concepts,
    regenerate: input.regenerate,
    ...(input.budgetBand !== undefined ? { budget_band: input.budgetBand } : {}),
  };
}

// ---- the Generate bar ------------------------------------------------------------------------------

export type GenAction = 'generate' | 'retry' | 'sign_in' | 'consent' | 'none';

export interface GenState {
  label: string;
  /** The one line under the button: the reason when it cannot run, else the uses line. */
  line: string | null;
  disabled: boolean;
  action: GenAction;
}

export interface GenInput {
  guest: boolean;
  hasPhoto: boolean;
  online: boolean;
  /** The project's own run is queued or working. */
  running: boolean;
  /** The press is waiting for the server's answer. */
  sending: boolean;
  notSetUp: boolean;
  paused: boolean;
  /** 409 from another run of the same kind. */
  runElsewhere: boolean;
  /** 429, or `uses.remaining` is 0. */
  limit: { resetAt: string | null } | null;
  consentNeeded: boolean;
  /** The newest run ended with nothing made: the button reads "Try again". */
  lastFailed: boolean;
  uses: WorkspaceUses | null;
}

/** The Generate button (screen spec 3.8): the first rule that applies wins. */
export function generateState(i: GenInput): GenState {
  const off = (line: string, label = t('ws.gen.button')): GenState => ({
    label,
    line,
    disabled: true,
    action: 'none',
  });
  if (i.guest)
    return {
      label: t('ws.gen.guest'),
      line: t('ws.state.guest_body'),
      disabled: false,
      action: 'sign_in',
    };
  if (i.sending) return off(t('ws.gen.disabled_running'), t('ws.gen.button_busy'));
  if (i.running) return off(t('ws.gen.disabled_running'), t('ws.gen.button_busy'));
  if (!i.hasPhoto) return off(t('ws.gen.need_photo'), t('ws.gen.need_photo'));
  if (!i.online) return off(t('ws.gen.disabled_offline'));
  if (i.notSetUp) return off(t('ws.gen.disabled_not_set_up'));
  if (i.paused) return off(t('ws.gen.disabled_paused'));
  if (i.runElsewhere) return off(t('ws.gen.disabled_running'));
  const limitAt = i.limit
    ? i.limit.resetAt
    : i.uses?.remaining === 0
      ? (i.uses.reset_at ?? null)
      : undefined;
  if (limitAt !== undefined)
    return off(
      limitAt
        ? t('ws.gen.uses_none', { date: shortDate(limitAt) })
        : t('ws.err.ai_limit_reached_no_date'),
    );
  if (i.consentNeeded)
    return {
      label: t('ws.gen.consent'),
      line: usesLine(i.uses),
      disabled: false,
      action: 'consent',
    };
  if (i.lastFailed)
    return {
      label: t('ws.gen.try_again'),
      line: usesLine(i.uses),
      disabled: false,
      action: 'retry',
    };
  return { label: t('ws.gen.button'), line: usesLine(i.uses), disabled: false, action: 'generate' };
}

// ---- versions --------------------------------------------------------------------------------------

/** A version's name: its note until P10 adds `label`, else "Original photo" or the AI kind. */
export function versionName(v: RedesignVersion): string {
  // ARD 10: the member's name (`label`) first; a note was the name before labels existed.
  if (v.label?.trim()) return v.label.trim();
  if (v.note) return v.note;
  if (v.kind === 'original') return t('ws.versions.original');
  return `${versionKind(v)} ${v.number}`;
}

export function versionKind(v: RedesignVersion): string {
  if (v.kind === 'original') return t('ws.versions.original');
  if (v.kind === 'copy') return t('ws.versions.kind_copy');
  if (v.kind === 'ai_edit') return t('ws.versions.kind_ai_edit');
  return t('ws.versions.kind_ai_redesign');
}

/**
 * ARD 06: whether a version is kept. A concept is stored as an unkept version and keep marks it
 * kept; `RedesignVersion` has no kept field, so it is read from the concept the version was made
 * for (its `version_id`, else the same picture). Null for a version no concept matches (the
 * original photo, a copy, or a version kept before ARD 06): no tag is shown.
 */
export function versionKept(
  v: Pick<RedesignVersion, 'id' | 'file_id'>,
  runs: readonly Pick<WorkspaceRun, 'concepts'>[],
): boolean | null {
  for (const run of runs)
    for (const cpt of run.concepts)
      if (cpt.version_id === v.id || (cpt.file_id !== null && cpt.file_id === v.file_id))
        return cpt.kept;
  return null;
}

/** Versions newest first for the list. */
/** RR-6: what a version name may draw on, all already in the project payload. */
export interface VersionNameContext {
  versions: readonly RedesignVersion[];
  runs?: readonly Pick<WorkspaceRun, 'concepts'>[];
  edits?: readonly Pick<WorkspaceEdit, 'result_version_id' | 'instruction'>[];
  /** A style slug's display name (from the style list); else the slug's words. */
  styleName?: (slug: string) => string | null | undefined;
}

/**
 * RR-6: the number members see. The original photo has none; the first design after it is
 * Version 1, then 2 and so on in the order they were made (the stored `number` counts the photo).
 */
export function versionOrdinal(
  v: Pick<RedesignVersion, 'id' | 'kind' | 'number'>,
  versions: readonly Pick<RedesignVersion, 'id' | 'kind' | 'number'>[],
): number | null {
  if (v.kind === 'original') return null;
  const made = versions.filter((x) => x.kind !== 'original').sort((a, b) => a.number - b.number);
  const i = made.findIndex((x) => x.id === v.id);
  return i >= 0 ? i + 1 : v.number;
}

/** The concept a version was made for (its `version_id`, else the same picture). */
function conceptOfVersion(
  v: Pick<RedesignVersion, 'id' | 'file_id'>,
  runs: readonly Pick<WorkspaceRun, 'concepts'>[],
): WorkspaceConcept | null {
  for (const run of runs)
    for (const cpt of run.concepts)
      if (cpt.version_id === v.id || (cpt.file_id !== null && cpt.file_id === v.file_id))
        return cpt;
  return null;
}

const shortWords = (s: string, max: number) => {
  const one = s.replace(/\s+/g, ' ').trim();
  return one.length <= max ? one : `${one.slice(0, max - 3).trimEnd()}...`;
};

/** What a version is about, from labels the payload already carries, or null. */
function versionAbout(v: RedesignVersion, ctx: VersionNameContext): string | null {
  const cpt = conceptOfVersion(v, ctx.runs ?? []);
  if (cpt?.concept_label?.trim()) return cpt.concept_label.trim();
  if (cpt?.style_slug) return ctx.styleName?.(cpt.style_slug) || slugWords(cpt.style_slug);
  if (v.kind === 'ai_edit') {
    const e = (ctx.edits ?? []).find((x) => x.result_version_id === v.id);
    if (e?.instruction.trim())
      return t('ws.versions.edit_named', { words: shortWords(e.instruction, 32) });
  }
  if (v.kind === 'copy' && v.source_version_id) {
    const src = ctx.versions.find((x) => x.id === v.source_version_id);
    if (src) return t('ws.versions.copy_of', { name: versionTitle(src, ctx, false) });
  }
  if (v.note?.trim()) return v.note.trim();
  return null;
}

/**
 * RR-6: a version's name in the history, the strip and the chat: the member's own name when they
 * gave one; "Original room" for the photo; else "Version 1: <concept label or style>", or just
 * "Version 1" when nothing names it. `about` false gives "Version 1" alone (for "copy of").
 */
export function versionTitle(v: RedesignVersion, ctx: VersionNameContext, about = true): string {
  if (v.label?.trim()) return v.label.trim();
  if (v.kind === 'original') return t('ws.versions.original_room');
  const number = versionOrdinal(v, ctx.versions) ?? v.number;
  const name = about ? versionAbout(v, ctx) : null;
  return name
    ? t('ws.versions.version_named', { number, name })
    : t('ws.versions.version_n', { number });
}

export const versionsNewestFirst = (vs: readonly RedesignVersion[]) =>
  [...vs].sort((a, b) => b.number - a.number);

// ---- polling ---------------------------------------------------------------------------------------

export const POLL_FIRST_MS = 2_000;
export const POLL_CEILING_MS = 15_000;
/** After this many failed reads in a row the poller stops and offers Retry. */
export const POLL_MAX_FAILURES = 5;
/** One active run without a stage change for this long stops the poller (no fake completion). */
export const POLL_STALL_MS = 10 * 60 * 1000;

/** 2 s, then doubling to a ceiling of 15 s: 2, 4, 8, 15, 15. */
export const nextPollDelay = (prev: number | null) =>
  prev === null ? POLL_FIRST_MS : Math.min(POLL_CEILING_MS, prev * 2);

/** What has to change for the poller to start again from 2 s: the stage or the concepts made. */
export function runSignature(run: WorkspaceRun | null): string {
  if (!run) return '';
  return `${run.run_id}|${run.status}|${run.stage}|${run.concept ?? ''}|${madeConcepts(run).length}`;
}

/** ARD 05: the reading is still being read (the one poller keeps reading the project meanwhile). */
export const readingActive = (p: Pick<WorkspaceProject, 'reading'>) =>
  !!p.reading && ['queued', 'running', 'partial'].includes(p.reading.status);

/** ARD 08: a reference picture still being read (`pending` or `analysing`). */
export const referenceReading = (r: Pick<WorkspaceReference, 'status'>) =>
  r.status === 'pending' || r.status === 'analysing';

/** ARD 08: any reference picture of the project is still being read. */
// A payload shaped before ARD 08 (no `references`) reads as none being read.
export const referencesActive = (p: Partial<Pick<WorkspaceProject, 'references'>>) =>
  (p.references ?? []).some(referenceReading);

// ---- ARD 09: region edits and tap-to-select objects -------------------------------------------

export const editActive = (e: Pick<WorkspaceEdit, 'status'>) =>
  e.status === 'queued' || e.status === 'running';

/** Edits newest first (the API sends them so; sorted again so the screen never depends on it). */
export const editsNewestFirst = (p: Partial<Pick<WorkspaceProject, 'edits'>>) =>
  [...(p.edits ?? [])].sort((a, b) => b.created_at.localeCompare(a.created_at));

export const activeEditOf = (p: Partial<Pick<WorkspaceProject, 'edits'>>) =>
  editsNewestFirst(p).find(editActive) ?? null;

/** The poller keeps reading while an edit is queued or running, or objects are being found. */
export const editsBusy = (p: Partial<Pick<WorkspaceProject, 'edits' | 'segments'>>) =>
  !!activeEditOf(p) || p.segments?.state === 'loading';

/** ARD 09: what the poller watches for the edits: each edit's stage and the objects state. */
export function editsSignature(p: Partial<Pick<WorkspaceProject, 'edits' | 'segments'>>): string {
  const edits = (p.edits ?? [])
    .filter(editActive)
    .map((e) => `${e.id}:${e.status}:${e.stage}`)
    .join(',');
  const s = p.segments;
  return `${edits}|${s ? `${s.state}:${s.run_id ?? ''}` : ''}`;
}

/**
 * What the poller watches: the active run, the reading and (ARD 08) each reference's status, so any
 * change resets the backoff.
 */
export function pollSignature(p: WorkspaceProject): string {
  const r = p.reading;
  const refs = (p.references ?? []).map((x) => `${x.id}:${x.status}`).join(',');
  return `${runSignature(activeRunOf(p))}|${r ? `${r.run_id}|${r.status}` : ''}|${refs}|${editsSignature(p)}`;
}

/**
 * The poller runs while a design run, the room reading, (ARD 08) a reference reading or (ARD 09) a
 * region edit or an object search is active.
 */
export const pollBusy = (p: WorkspaceProject) =>
  !!activeRunOf(p) || readingActive(p) || referencesActive(p) || editsBusy(p);

// ---- ARD 08: inspiration pictures ------------------------------------------------------------------

/** The smallest short edge the server accepts for a reference picture (prompt 08 task 8). */
export const REFERENCE_MIN_EDGE = 640;

/** The plain reason a refused reference shows. */
export const REFUSAL_KEYS: Record<ReferenceRefusal, WsKey> = {
  person: 'ws.refs.refused_person',
  document: 'ws.refs.refused_document',
  not_an_interior: 'ws.refs.refused_not_interior',
};

/** Up to 3 words from what was read: the style words first, then the materials. */
export function referenceWords(a: ReferenceAnalysis | null): string[] {
  if (!a) return [];
  return [...a.style_words, ...a.materials].slice(0, 3).map((w) => w.replace(/-/g, ' '));
}

/** "1 reference was used as words only" under Generate, or null when none was. */
export function wordsOnlyLine(n: number | null | undefined): string | null {
  if (!n || n <= 0) return null;
  return n === 1 ? t('ws.refs.words_only_one') : t('ws.refs.words_only_many', { n });
}

const ruleOf = (details: Record<string, unknown>): string | null => {
  for (const k of ['issues', 'fields']) {
    const list = details[k];
    if (!Array.isArray(list)) continue;
    for (const item of list as unknown[]) {
      const rule = (item as { rule?: unknown } | null)?.rule;
      if (typeof rule === 'string') return rule;
    }
  }
  return null;
};

/** Plain words for a failed reference add, upload, role change, retry or remove. */
export function referenceErrorLine(
  r: { code: string; details: Record<string, unknown> },
  max: number,
): string {
  if (r.code === 'FILE_PURPOSE_NOT_ALLOWED') return t('ws.refs.not_set_up');
  if (r.code === 'AI_DISABLED' && r.details.reason === 'not_set_up') return t('ws.refs.not_set_up');
  if (r.code === 'VALIDATION_FAILED') {
    const rule = ruleOf(r.details);
    if (rule === 'reference_limit') return t('ws.refs.full', { max });
    if (rule === 'duplicate') return t('ws.refs.err_duplicate');
    if (rule === 'too_small') return t('ws.refs.err_too_small');
  }
  return refusalOf(r).text;
}

// ---- image check (ARD 13) ------------------------------------------------------------------------

/**
 * The image check of a concept or a version made from one (D-ARD-20, the web's `reviewOf`):
 * `checking` until moderation or staff approve it (share and download stay closed), `held` when it
 * was held (no image). Undefined when approved, or for a version not made in this project's runs.
 */
export function reviewOf(
  p: Pick<WorkspaceProject, 'runs'>,
  at: { outputId?: string | null; versionId?: string | null },
): 'checking' | 'held' | undefined {
  for (const run of p.runs) {
    for (const c of run.concepts) {
      if (
        (at.outputId && c.output_id === at.outputId) ||
        (at.versionId && c.version_id === at.versionId)
      )
        return c.review;
    }
  }
  return undefined;
}

// ---- RR-4: the result row (phone only for now) ---------------------------------------------------

/**
 * Success words ("Your design is ready") only for a finished run that holds at least one concept
 * whose picture is stored (it has a file id). A run that says `done` with no stored picture is a
 * failure, never a success (00-RR-ROADMAP section 4).
 */
export function successShown(run: WorkspaceRun | null | undefined): boolean {
  if (!run || isActiveRun(run)) return false;
  const v = runView(run);
  return (v === 'success' || v === 'partial_final') && madeConcepts(run).length > 0;
}

/** The design the result row acts on: a stored concept, or a version that is not the photo. */
export interface ResultTarget {
  /** The concept's output id (what Keep takes); null for a version not made from a concept here. */
  outputId: string | null;
  /** Kept (saved as a version). A version with no concept in this project's runs counts as saved. */
  saved: boolean;
  /** The version to share or download once saved (null until the list holds it). */
  version: RedesignVersion | null;
}

export function resultTarget(
  p: Pick<WorkspaceProject, 'runs' | 'versions'>,
  at: { concept?: WorkspaceConcept | null; version?: RedesignVersion | null },
): ResultTarget | null {
  if (at.concept) {
    // A concept without a stored picture is never a result (no Save, no success words).
    if (!at.concept.file_id) return null;
    const vid = at.concept.version_id;
    return {
      outputId: at.concept.output_id,
      saved: at.concept.kept,
      version: vid ? (p.versions.find((v) => v.id === vid) ?? null) : null,
    };
  }
  const v = at.version;
  if (!v || v.kind === 'original') return null;
  const cpt = p.runs.flatMap((r) => r.concepts).find((c) => c.version_id === v.id);
  return { outputId: cpt?.output_id ?? null, saved: cpt ? cpt.kept : true, version: v };
}

export interface ResultActions {
  /** The first place: Save design (keeps the concept), or Saved (then Share and Download). */
  save: 'save' | 'saved' | null;
  share: boolean;
  download: boolean;
  refine: boolean;
  moreLike: boolean;
}

/**
 * Which result actions show (RR-4). Share and Download only once saved and only while their
 * switches are on; Refine only while chat is on; More like this only on an AI picture.
 */
export function resultActions(i: {
  target: ResultTarget | null;
  aiImage: boolean;
  sharingOn: boolean;
  exportsOn: boolean;
  chatOn: boolean;
}): ResultActions {
  const t0 = i.target;
  const saved = !!t0 && (t0.saved || t0.outputId === null);
  const v = saved ? (t0?.version ?? null) : null;
  return {
    save: !t0 ? null : saved ? 'saved' : 'save',
    share: !!v && i.sharingOn && v.kind !== 'original',
    download: !!v && i.exportsOn && v.made_with_ai,
    refine: i.chatOn && i.aiImage,
    moreLike: i.aiImage && !!t0,
  };
}

// ---- RR-3: the plain room and style line (phone only for now) ------------------------------------

/** The eight ideas under the describe box, in the order the founder gave (RR-3). */
export const ASK_IDEAS: readonly WsKey[] = [
  'ws.ask.idea_1',
  'ws.ask.idea_2',
  'ws.ask.idea_3',
  'ws.ask.idea_4',
  'ws.ask.idea_5',
  'ws.ask.idea_6',
  'ws.ask.idea_7',
  'ws.ask.idea_8',
];

/** The room type the finished reading saw (the member's edit wins), as words; null when none. */
export function readingRoomWords(reading: WorkspaceReading | null | undefined): string | null {
  if (!reading || reading.status !== 'done') return null;
  const edited = reading.edits?.room_type;
  const room = edited !== undefined ? edited : (reading.v3?.room_type_guess ?? null);
  if (!room || room === 'other') return null;
  const words = READING_ROOM_LABELS[room];
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * The one assumption line over "Change" (RR-3): the room type the member chose, else what the
 * reading saw, else that the photo decides; the style the member chose, else that the words
 * decide. It only describes the settings: it never fills them, so the request body is unchanged.
 */
export function assumptionLine(
  s: WorkspaceSettings,
  names: {
    room: (value: string) => string | null;
    style: (id: string) => string | null;
    reading: WorkspaceReading | null | undefined;
  },
): string {
  const chosenRoom = s.room_type && s.room_type !== 'auto' ? names.room(s.room_type) : null;
  const room = chosenRoom ?? readingRoomWords(names.reading) ?? t('ws.assume.room_auto');
  const styleName = s.style_id ? names.style(s.style_id) : null;
  const style = styleName
    ? t('ws.assume.style_set', { style: styleName })
    : t('ws.assume.style_auto');
  return t('ws.assume.line', { room, style });
}
