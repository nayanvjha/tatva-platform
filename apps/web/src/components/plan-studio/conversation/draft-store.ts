import {
  HomeRequirements,
  Lock,
  LOCKS_MAX,
  PLAN_CONVERSATION_MAX_TURNS,
  PlanConversation,
  type PlanConversationTurn,
  PlanId,
} from '@tatva/contracts';
import { type OptionsState, parseOptionsState } from '../options/options-state';
import { parseRegenerateDraft, type RegenerateDraft } from '../options/regenerate-state';
import { deviceRead, deviceRemove, deviceWrite } from '../store';
import { RequirementFlowDraft } from './requirement-flow';

/**
 * BF-020 (D-BF-0201, REVIEW): the one store of conversation turns, on this device. Before a plan
 * exists there is one current draft under `tatva.plans.draft.v1`; when a plan is made from it,
 * the conversation moves to `tatva.plans.conversation.v1.<planId>` and the draft key is cleared.
 * Only this file reads or writes these keys; later prompts add turns through it and never keep a
 * second copy. Neither key holds the mode (D-BF-0115). Every read is parsed with the contracts and
 * a damaged entry (or one from a newer version) is dropped, never trusted. BF-080 moved both keys
 * into IndexedDB (through `store.ts`'s device view; the key names stay as the names here).
 *
 * BF-070 (D-BF-0709, REVIEW): the locks ("Keep the Pooja room") live only here, in the same two
 * keys: a `locks` field beside `conversation` and `requirements` in the draft, and beside `turns`
 * under the plan's key. Each lock is parsed with the contract on read and a damaged one is dropped.
 * They move with the conversation when a plan is made. No other key or store holds locks.
 */
export const DRAFT_KEY = 'tatva.plans.draft.v1';
export const conversationKey = (planId: string) => `tatva.plans.conversation.v1.${planId}`;

export interface ConversationDraft {
  id: string;
  conversation: PlanConversation;
  requirements: HomeRequirements | null;
  /** BF-070: what the person asked Tatva to keep. Absent in drafts saved before BF-070. */
  locks?: Lock[];
  /**
   * BF-021: the requirement flow (asked, not sure, pending, questions asked, the open question),
   * so a reload resumes at the same question. Optional: a BF-020 draft has none.
   */
  flow?: RequirementFlowDraft;
  /**
   * BF-050 (D-BF-0503): the options made from these requirements (or the cannot-fit answer), kept
   * with the draft; cleared when the requirements change. Damaged options are dropped on read
   * (the rest of the draft is kept).
   */
  options?: OptionsState;
  /**
   * BF-051 (D-BF-0513): "Show me other designs": the last variation, the chosen preferences and
   * the last new designs; cleared when the requirements change. Damaged state is dropped on read.
   */
  regenerate?: RegenerateDraft;
}

const REQUIRED_KEYS = ['conversation', 'id', 'requirements'];
const OPTIONAL_KEYS = ['flow', 'locks', 'options', 'regenerate'];

// BF-080: the storage under these keys is `store.ts`'s device view: IndexedDB once the store has
// opened there (the draft in `drafts`, each plan's entry in `design`), localStorage otherwise. The
// keys, the shapes and every function here are unchanged.
function readJson(key: string): unknown {
  return deviceRead(key);
}

/** False when storage is blocked or full: the conversation then lasts for this visit only. */
function writeJson(key: string, value: unknown): boolean {
  return deviceWrite(key, value);
}

function remove(key: string): void {
  deviceRemove(key);
}

/** The locks in a stored value, each parsed with the contract; damaged ones are dropped. */
export function parseLocks(raw: unknown): Lock[] {
  if (!Array.isArray(raw)) return [];
  const out: Lock[] = [];
  for (const item of raw) {
    const lock = Lock.safeParse(item);
    if (lock.success && !out.some((l) => l.id === lock.data.id)) out.push(lock.data);
  }
  return out.slice(0, LOCKS_MAX);
}

/** A draft parsed with the contracts, or null. */
export function parseDraft(raw: unknown): ConversationDraft | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Record<string, unknown>;
  const keys = Object.keys(o);
  if (!REQUIRED_KEYS.every((k) => keys.includes(k))) return null;
  if (keys.some((k) => !REQUIRED_KEYS.includes(k) && !OPTIONAL_KEYS.includes(k))) return null;
  const id = PlanId.safeParse(o.id);
  const conversation = PlanConversation.safeParse(o.conversation);
  const requirements = HomeRequirements.nullable().safeParse(o.requirements);
  if (!id.success || !conversation.success || !requirements.success) return null;
  const draft: ConversationDraft = {
    id: id.data,
    conversation: conversation.data,
    requirements: requirements.data,
    ...('locks' in o ? { locks: parseLocks(o.locks) } : {}),
  };
  const options = 'options' in o ? parseOptionsState(o.options) : null;
  if (options) draft.options = options;
  const regenerate = 'regenerate' in o ? parseRegenerateDraft(o.regenerate) : null;
  if (regenerate) draft.regenerate = regenerate;
  if ('flow' in o) {
    const flow = RequirementFlowDraft.safeParse(o.flow);
    if (!flow.success) return null;
    draft.flow = flow.data;
  }
  return draft;
}

export function readDraft(): ConversationDraft | null {
  const raw = readJson(DRAFT_KEY);
  const draft = parseDraft(raw);
  if (raw !== null && !draft) remove(DRAFT_KEY);
  return draft;
}

export function hasDraft(): boolean {
  return readDraft() !== null;
}

export function writeDraft(draft: ConversationDraft): boolean {
  return writeJson(DRAFT_KEY, draft);
}

export function clearDraft(): void {
  remove(DRAFT_KEY);
}

export function newDraft(id: string): ConversationDraft {
  return { id, conversation: { turns: [] }, requirements: null };
}

/** The turns with new ones added; the oldest are dropped past the contract's 200. */
export function appendTurns(
  conversation: PlanConversation,
  turns: PlanConversationTurn[],
): PlanConversation {
  return { turns: [...conversation.turns, ...turns].slice(-PLAN_CONVERSATION_MAX_TURNS) };
}

/** The stored value under the plan's key: its turns, its locks, (BF-050) its options and
 * (BF-051) the requirements it was made from and its regenerate state. */
interface PlanEntry {
  conversation: PlanConversation | null;
  locks: Lock[];
  options: OptionsState | null;
  requirements: HomeRequirements | null;
  regenerate: RegenerateDraft | null;
}

function readPlanEntry(planId: string): PlanEntry {
  const raw = readJson(conversationKey(planId));
  if (!raw || typeof raw !== 'object' || Array.isArray(raw))
    return { conversation: null, locks: [], options: null, requirements: null, regenerate: null };
  const { locks, options, requirements, regenerate, ...rest } = raw as Record<string, unknown>;
  const parsed = PlanConversation.safeParse(rest);
  const req = requirements === undefined ? null : HomeRequirements.safeParse(requirements);
  return {
    conversation: parsed.success ? parsed.data : null,
    locks: parseLocks(locks),
    options: options === undefined ? null : parseOptionsState(options),
    requirements: req && req.success ? req.data : null,
    regenerate: regenerate === undefined ? null : parseRegenerateDraft(regenerate),
  };
}

function writePlanEntry(
  planId: string,
  conversation: PlanConversation,
  locks: Lock[],
  options: OptionsState | null = null,
  extra: Pick<PlanEntry, 'requirements' | 'regenerate'> = { requirements: null, regenerate: null },
): boolean {
  return writeJson(conversationKey(planId), {
    ...conversation,
    ...(locks.length ? { locks } : {}),
    ...(options ? { options } : {}),
    ...(extra.requirements ? { requirements: extra.requirements } : {}),
    ...(extra.regenerate ? { regenerate: extra.regenerate } : {}),
  });
}

const extraOf = (e: PlanEntry) => ({ requirements: e.requirements, regenerate: e.regenerate });

export function readPlanConversation(planId: string): PlanConversation | null {
  return readPlanEntry(planId).conversation;
}

/** Writes the turns; the plan's locks are kept as they are. */
export function writePlanConversation(planId: string, conversation: PlanConversation): boolean {
  const e = readPlanEntry(planId);
  return writePlanEntry(planId, conversation, e.locks, e.options, extraOf(e));
}

/** BF-050: the options kept with the plan after "Choose" (null when none or damaged). */
export function readPlanOptions(planId: string): OptionsState | null {
  return readPlanEntry(planId).options;
}

/**
 * BF-060 (D-BF-0603): the requirements the plan was made from, moved with the conversation, so the
 * simple workspace shows sizes in the person's units. Null for plans made before BF-060, or
 * without a conversation; a damaged value is dropped.
 */
export function readPlanRequirements(planId: string): HomeRequirements | null {
  return readPlanEntry(planId).requirements;
}

/** BF-070: the plan's locks (an empty list when there are none or the entry is damaged). */
export function readPlanLocks(planId: string): Lock[] {
  return readPlanEntry(planId).locks;
}

/** BF-070: replaces the plan's locks; the turns are kept as they are. */
export function writePlanLocks(planId: string, locks: Lock[]): boolean {
  const e = readPlanEntry(planId);
  return writePlanEntry(
    planId,
    e.conversation ?? { turns: [] },
    parseLocks(locks),
    e.options,
    extraOf(e),
  );
}

/** BF-051: the plan's regenerate state (null when none or damaged). */
export function readPlanRegenerate(planId: string): RegenerateDraft | null {
  return readPlanEntry(planId).regenerate;
}

/** BF-051: replaces the plan's regenerate state; everything else is kept. */
export function writePlanRegenerate(planId: string, regenerate: RegenerateDraft | null): boolean {
  const e = readPlanEntry(planId);
  return writePlanEntry(planId, e.conversation ?? { turns: [] }, e.locks, e.options, {
    requirements: e.requirements,
    regenerate,
  });
}

/** BF-130: replaces the plan's requirements (the budget choice); everything else is kept. */
export function writePlanRequirements(planId: string, requirements: HomeRequirements): boolean {
  const e = readPlanEntry(planId);
  return writePlanEntry(planId, e.conversation ?? { turns: [] }, e.locks, e.options, {
    requirements,
    regenerate: e.regenerate,
  });
}

/**
 * A plan was made from the draft: its conversation and its locks move to the plan's key and the
 * draft key is cleared. Returns false (and keeps the draft) when there is no draft or the write
 * fails.
 */
export function moveDraftToPlan(planId: string): boolean {
  const draft = readDraft();
  if (!draft || !PlanId.safeParse(planId).success) return false;
  if (
    !writePlanEntry(planId, draft.conversation, draft.locks ?? [], draft.options ?? null, {
      // BF-051: the requirements and the regenerate state move too ("Show me other designs").
      requirements: draft.requirements,
      regenerate: draft.regenerate ?? null,
    })
  )
    return false;
  clearDraft();
  return true;
}
