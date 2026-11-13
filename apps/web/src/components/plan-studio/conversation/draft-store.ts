import {
  HomeRequirements,
  PLAN_CONVERSATION_MAX_TURNS,
  PlanConversation,
  type PlanConversationTurn,
  PlanId,
} from '@tatva/contracts';
import { RequirementFlowDraft } from './requirement-flow';

/**
 * BF-020 (D-BF-0201, REVIEW): the one store of conversation turns, on this device. Before a plan
 * exists there is one current draft under `tatva.plans.draft.v1`; when a plan is made from it,
 * the conversation moves to `tatva.plans.conversation.v1.<planId>` and the draft key is cleared.
 * Only this file reads or writes these keys; later prompts add turns through it and never keep a
 * second copy. Neither key holds the mode (D-BF-0115). Every read is parsed with the contracts and
 * a damaged entry (or one from a newer version) is dropped, never trusted. BF-080 moves both keys
 * into IndexedDB.
 */
export const DRAFT_KEY = 'tatva.plans.draft.v1';
export const conversationKey = (planId: string) => `tatva.plans.conversation.v1.${planId}`;

export interface ConversationDraft {
  id: string;
  conversation: PlanConversation;
  requirements: HomeRequirements | null;
  /**
   * BF-021: the requirement flow (asked, not sure, pending, questions asked, the open question),
   * so a reload resumes at the same question. Optional: a BF-020 draft has none.
   */
  flow?: RequirementFlowDraft;
}

const REQUIRED_KEYS = ['conversation', 'id', 'requirements'];
const OPTIONAL_KEYS = ['flow'];

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function readJson(key: string): unknown {
  try {
    const raw = storage()?.getItem(key);
    return raw ? (JSON.parse(raw) as unknown) : null;
  } catch {
    return null;
  }
}

/** False when storage is blocked or full: the conversation then lasts for this visit only. */
function writeJson(key: string, value: unknown): boolean {
  const s = storage();
  if (!s) return false;
  try {
    s.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

function remove(key: string): void {
  try {
    storage()?.removeItem(key);
  } catch {
    /* storage blocked: nothing to remove */
  }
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
  };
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

export function readPlanConversation(planId: string): PlanConversation | null {
  const parsed = PlanConversation.safeParse(readJson(conversationKey(planId)));
  return parsed.success ? parsed.data : null;
}

export function writePlanConversation(planId: string, conversation: PlanConversation): boolean {
  return writeJson(conversationKey(planId), conversation);
}

/**
 * A plan was made from the draft: its conversation moves to the plan's key and the draft key is
 * cleared. Returns false (and keeps the draft) when there is no draft or the write fails.
 */
export function moveDraftToPlan(planId: string): boolean {
  const draft = readDraft();
  if (!draft || !PlanId.safeParse(planId).success) return false;
  if (!writePlanConversation(planId, draft.conversation)) return false;
  clearDraft();
  return true;
}
