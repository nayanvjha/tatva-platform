import {
  AI_ACTIVE_STATUSES,
  PROVIDER_DOWN_TEXT,
  PROVIDER_DOWN_TITLE,
  WORKSPACE_DEFAULT_CONCEPTS,
  WORKSPACE_SEED_MAX,
  type AppFeatures,
  type ExplanationLine,
  type GenerateConceptsRequest,
  type PreservationMode,
  type RedesignVersion,
  type WorkspaceConcept,
  type WorkspaceProject,
  type WorkspaceRun,
  type WorkspaceSettings,
  type WorkspacePreferences,
  type WorkspaceUses,
} from '@tatva/contracts';
import { featureState } from '@/components/ai-helpers/ai-model';
import { t, type WsKey } from './workspace-copy';

/**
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
      return t('ws.state.failure_concepts');
  }
}

// ---- concepts (ARD 06) ---------------------------------------------------------------------------

/** The longest concept name shown in the strip and on the canvas. */
export const CONCEPT_NAME_MAX = 32;

/** "Concept 2: Warm teak" from the run's label (cut to 32 characters), else "Concept 2". */
export function conceptName(label: string | null, n: number): string {
  const name = label?.trim();
  if (!name) return t('ws.concepts.item', { n });
  const cut =
    name.length > CONCEPT_NAME_MAX
      ? `${name.slice(0, CONCEPT_NAME_MAX - 1).trimEnd()}\u2026`
      : name;
  return t('ws.concepts.item_named', { n, name: cut });
}

/** "Why this design" for one concept: shown only when the run sent `why` lines (ARD 06 runs). */
export interface ConceptWhy {
  /** ARD 07: grounded lines; a cite `direction.palette[i]` shows `palette[i]` beside the line. */
  lines: ExplanationLine[];
  palette: string[];
  fromChoices: boolean;
  conceptual: boolean;
}

export function conceptWhy(run: WorkspaceRun, c: WorkspaceConcept): ConceptWhy | null {
  if (c.why.length === 0) return null;
  return {
    lines: c.why,
    palette: c.palette,
    fromChoices: run.brief_source === 'controls',
    conceptual: c.preservation === 'conceptual',
  };
}

/**
 * Whether a version is a kept concept: `RedesignVersion` carries no kept field, so it is read from
 * the concept the version was made for (its `version_id`, else the same picture). Null when the
 * version is not a concept (the original photo, a copy, or an older version with no concept).
 */
export function versionKept(
  p: Pick<WorkspaceProject, 'runs'>,
  v: Pick<RedesignVersion, 'id' | 'file_id' | 'kind'>,
): boolean | null {
  if (v.kind !== 'ai_redesign') return null;
  let byFile: boolean | null = null;
  for (const run of p.runs)
    for (const c of run.concepts) {
      if (c.version_id === v.id) return c.kept;
      if (byFile === null && c.file_id !== null && c.file_id === v.file_id) byFile = c.kept;
    }
  return byFile;
}

/** The newest run dropped part of the description (it looked like an instruction to the AI). */
export const descriptionDropped = (p: Pick<WorkspaceProject, 'runs'>) =>
  newestRunOf(p)?.description_dropped === true;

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
  features: AppFeatures | null,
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
  stableJson(a) === stableJson(b);

// ---- ARD 07: preferences, why cites and style words -------------------------------------------------

/**
 * The draft without `preferences`: what Tatva learned is server-owned, so routine saves and
 * generations leave it out (a PATCH without it keeps the stored value). Only an explicit edit sends it.
 */
export function withoutPreferences(s: WorkspaceSettings): WorkspaceSettings {
  if (!('preferences' in s)) return s;
  const rest: WorkspaceSettings = { ...s };
  delete rest.preferences;
  return rest;
}

/** A material or texture slug as words: `light-oak` reads "light oak". */
export const slugWords = (slug: string) => slug.replace(/-/g, ' ');

/** The palette index a cite points at (`direction.palette[1]` is 1), else null. */
export function paletteCite(cite: string): number | null {
  const m = /^direction\.palette\[(\d)\]$/.exec(cite);
  return m ? Number(m[1]) : null;
}

/** The colours one why line cites, in cite order, skipping a cite past the end of the palette. */
export function citedColours(line: ExplanationLine, palette: readonly string[]): string[] {
  const out: string[] = [];
  for (const c of line.cites) {
    const i = paletteCite(c);
    const hex = i === null ? undefined : palette[i];
    if (hex && !out.includes(hex)) out.push(hex);
  }
  return out;
}

export type PrefList = 'liked_styles' | 'disliked_styles' | 'liked_materials' | 'avoid_materials';

/** One removable chip in "What Tatva remembers for this room". */
export interface PrefChip {
  key: string;
  label: string;
  list: PrefList | 'colour_mood';
  value: string;
}

/**
 * The chips, in a fixed order: liked styles (by name), liked materials, materials to avoid, styles
 * marked not for this room, then the colour mood. `styleName` turns a slug into the card's name.
 */
export function preferenceChips(
  p: WorkspacePreferences | null | undefined,
  styleName: (slug: string) => string,
): PrefChip[] {
  if (!p) return [];
  const chips: PrefChip[] = [
    ...p.liked_styles.map((v) => ({
      list: 'liked_styles' as const,
      value: v,
      label: styleName(v),
    })),
    ...p.liked_materials.map((v) => ({
      list: 'liked_materials' as const,
      value: v,
      label: slugWords(v),
    })),
    ...p.avoid_materials.map((v) => ({
      list: 'avoid_materials' as const,
      value: v,
      label: t('ws.prefs.avoid', { material: slugWords(v) }),
    })),
    ...p.disliked_styles.map((v) => ({
      list: 'disliked_styles' as const,
      value: v,
      label: t('ws.prefs.disliked', { style: styleName(v) }),
    })),
  ].map((c) => ({ ...c, key: `${c.list}:${c.value}` }));
  if (p.colour_mood)
    chips.push({
      key: `colour_mood:${p.colour_mood}`,
      list: 'colour_mood',
      value: p.colour_mood,
      label: t(`ws.fine.mood.${p.colour_mood}` as WsKey),
    });
  return chips;
}

/** The ISO instant the API takes for `updated_at` (UTC, `Z`, no offset). */
const nowIso = () => new Date().toISOString();

/** The full preferences without one chip (sent whole, as the explicit edit). */
export function withoutChip(p: WorkspacePreferences, chip: PrefChip): WorkspacePreferences {
  if (chip.list === 'colour_mood') return { ...p, colour_mood: null, updated_at: nowIso() };
  const list = chip.list;
  return { ...p, [list]: p[list].filter((v) => v !== chip.value), updated_at: nowIso() };
}

/** "Clear": every list empty and no colour mood. */
export function clearedPreferences(): WorkspacePreferences {
  return {
    liked_styles: [],
    disliked_styles: [],
    liked_materials: [],
    avoid_materials: [],
    colour_mood: null,
    updated_at: nowIso(),
  };
}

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
  input: { cap: number; seedSupported: boolean; regenerate: boolean },
): GenerateConceptsRequest {
  const concepts = effectiveConcepts(s, input.cap);
  // ARD 07: preferences are the server's; a generation never sends them (the stored value is used).
  const settings: WorkspaceSettings = { ...withoutPreferences(s), concepts };
  if (!input.seedSupported) delete settings.seed;
  return { settings, concepts, regenerate: input.regenerate };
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

/** ARD 10: a version's name: the member's `label`, else "Version N" (never the note). */
export function versionName(v: Pick<RedesignVersion, 'label' | 'number'>): string {
  const label = v.label?.trim();
  return label ? label : t('ws.versions.version_n', { number: v.number });
}

/** The kind chip: Photo, AI image, AI edit or Copy. */
export function versionKind(v: Pick<RedesignVersion, 'kind'>): string {
  if (v.kind === 'original') return t('ws.versions.kind_original');
  if (v.kind === 'copy') return t('ws.versions.kind_copy');
  if (v.kind === 'ai_edit') return t('ws.versions.kind_ai_edit');
  return t('ws.versions.kind_ai_redesign');
}

/** Versions newest first for the list. */
export const versionsNewestFirst = (vs: readonly RedesignVersion[]) =>
  [...vs].sort((a, b) => b.number - a.number);

export interface VersionNode {
  version: RedesignVersion;
  depth: number;
}

/**
 * ARD 10: the history as a tree, flattened in display order. A version sits under its
 * `source_version_id` parent (an edit or a branch); a version whose parent is not in the list is a
 * root. Siblings and roots are newest first. A cycle in bad data cannot loop: each version is
 * placed once.
 */
export function versionTree(vs: readonly RedesignVersion[]): VersionNode[] {
  const ids = new Set(vs.map((v) => v.id));
  const children = new Map<string, RedesignVersion[]>();
  const roots: RedesignVersion[] = [];
  for (const v of versionsNewestFirst(vs)) {
    const parent = v.source_version_id;
    if (parent && parent !== v.id && ids.has(parent)) {
      const list = children.get(parent) ?? [];
      list.push(v);
      children.set(parent, list);
    } else roots.push(v);
  }
  const out: VersionNode[] = [];
  const placed = new Set<string>();
  const walk = (v: RedesignVersion, depth: number) => {
    if (placed.has(v.id)) return;
    placed.add(v.id);
    out.push({ version: v, depth });
    for (const c of children.get(v.id) ?? []) walk(c, depth + 1);
  };
  for (const r of roots) walk(r, 0);
  // Anything left (only a parent cycle) is listed flat at the end.
  for (const v of versionsNewestFirst(vs)) walk(v, 0);
  return out;
}

/** ARD 06: the concept (and its output id) a version was made from, for Keep. */
export function conceptOfVersion(
  p: Pick<WorkspaceProject, 'runs'>,
  v: Pick<RedesignVersion, 'id'>,
): WorkspaceConcept | null {
  for (const run of p.runs) for (const c of run.concepts) if (c.version_id === v.id) return c;
  return null;
}

/** A version's time on its row ("25 Nov, 4:05 pm"). */
export function versionTime(iso: string): string {
  return new Date(iso).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
}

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

/** ARD 08: an inspiration picture is still waiting to be read, or being read. */
export const referencesActive = (p: Pick<WorkspaceProject, 'references'>) =>
  (p.references ?? []).some((r) => r.status === 'pending' || r.status === 'analysing');

/**
 * What the poller watches: the active run, the reading and the inspiration pictures being read,
 * so any change resets the backoff.
 */
/** ARD 09: a region edit that is still waiting or being made. */
export const editsActive = (p: Pick<WorkspaceProject, 'edits'>) =>
  (p.edits ?? []).some((e) => e.status === 'queued' || e.status === 'running');

/** ARD 09: tap-to-select objects being found for the current version. */
export const segmentsActive = (p: Pick<WorkspaceProject, 'segments'>) =>
  p.segments?.state === 'loading';

export function pollSignature(p: WorkspaceProject): string {
  const r = p.reading;
  const refs = (p.references ?? []).map((x) => `${x.id}:${x.status}`).join(',');
  const edits = (p.edits ?? [])
    .filter((e) => e.status === 'queued' || e.status === 'running')
    .map((e) => `${e.id}:${e.status}:${e.stage}`)
    .join(',');
  const seg = p.segments ? `${p.segments.state}:${p.segments.run_id ?? ''}` : '';
  const turns = (p.turns ?? [])
    .filter((x) => x.status === 'queued' || x.status === 'planned')
    .map((x) => `${x.id}:${x.status}`)
    .join(',');
  return `${runSignature(activeRunOf(p))}|${r ? `${r.run_id}|${r.status}` : ''}|${refs}|${edits}|${seg}|${turns}`;
}

/**
 * The poller runs while a design run, the room reading, a picture reading, a region edit (ARD 09)
 * or the tap-to-select search is active.
 */
export const pollBusy = (p: WorkspaceProject) =>
  !!activeRunOf(p) ||
  readingActive(p) ||
  referencesActive(p) ||
  editsActive(p) ||
  segmentsActive(p) ||
  turnsActive(p);

/**
 * ARD 10: a chat reply whose action is still planned or queued keeps the same poller reading (no
 * chat poller of its own), so its line moves to done or failed when the server says so.
 */
export const turnsActive = (p: Pick<WorkspaceProject, 'turns'>) =>
  (p.turns ?? []).some(
    (x) => x.role === 'assistant' && (x.status === 'queued' || x.status === 'planned'),
  );

/** ARD 08: references the newest run used as words only (the generate bar says so). */
export const referencesAsWords = (p: Pick<WorkspaceProject, 'runs'>) =>
  newestRunOf(p)?.references_as_words ?? 0;

// ---- image check (ARD 13) ------------------------------------------------------------------------

/**
 * The image check of a concept or a version made from one (D-ARD-20): `checking` until moderation
 * or staff approve it (share, send and download stay closed), `held` when it was held (no image).
 * Undefined when approved, or for a version not made in this project's runs.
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
