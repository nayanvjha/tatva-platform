/**
 * What the console keeps between ADM-03 and ADM-24 in this tab:
 *
 * - The access reason for a case, in memory only, for 30 minutes (D-P7-26, VERIFY-010). A reload
 *   or a new tab asks again; each case asks for its own ("One reason per record").
 * - The decision notice handed to ADM-03 after a decision ("Decision saved. ... notified."),
 *   read once.
 * - A case draft (per-document selections and the open dialog's text) saved when the session
 *   ends mid-review, so ADM-24 restores it after ADM-01 (ADM-24 "Session ended during review").
 *
 * The storage is sessionStorage: this tab only, gone when it closes. Nothing here holds an ID
 * number or a phone: the reveal values live only in their control.
 */
export const REASON_TTL_MS = 30 * 60 * 1000;

const reasons = new Map<string, { reason: string; at: number }>();

export function rememberReason(caseId: string, reason: string, now = Date.now()) {
  reasons.set(caseId, { reason, at: now });
}

/** The reason given for this case in the last 30 minutes, or null. */
export function reasonFor(caseId: string, now = Date.now()): string | null {
  const r = reasons.get(caseId);
  if (!r) return null;
  if (now - r.at > REASON_TTL_MS) {
    reasons.delete(caseId);
    return null;
  }
  return r.reason;
}

export function forgetReasons() {
  reasons.clear();
}

const NOTICE_KEY = 'tatva.admin.verification.decided';
const DRAFT_KEY = (caseId: string) => `tatva.admin.verification.draft.${caseId}`;

function store(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.sessionStorage;
  } catch {
    return null;
  }
}

/** ADM-24 hands the queue its page-top success line. */
export function handDecisionNotice(text: string) {
  try {
    store()?.setItem(NOTICE_KEY, text);
  } catch {
    // Storage refused: the queue simply shows no notice.
  }
}

/** ADM-03 reads the notice once. */
export function takeDecisionNotice(): string | null {
  const s = store();
  if (!s) return null;
  try {
    const text = s.getItem(NOTICE_KEY);
    s.removeItem(NOTICE_KEY);
    return text;
  } catch {
    return null;
  }
}

export interface DocumentDraft {
  outcome: 'accepted' | 'needs_more' | 'rejected' | null;
  choice: string | null;
  note: string;
}

export interface DialogDraft {
  kind: 'verify' | 'more' | 'reject';
  code: string;
  note: string;
  reason: string;
}

export interface CaseDraft {
  documents: Record<string, DocumentDraft>;
  dialog: DialogDraft | null;
}

export function saveCaseDraft(caseId: string, draft: CaseDraft) {
  try {
    store()?.setItem(DRAFT_KEY(caseId), JSON.stringify(draft));
  } catch {
    // Storage refused: the draft cannot be kept (the dialog then says so).
  }
}

/** The draft saved for this case, once; null when there is none or it cannot be read. */
export function takeCaseDraft(caseId: string): CaseDraft | null {
  const s = store();
  if (!s) return null;
  try {
    const raw = s.getItem(DRAFT_KEY(caseId));
    s.removeItem(DRAFT_KEY(caseId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<CaseDraft>;
    return {
      documents: parsed.documents && typeof parsed.documents === 'object' ? parsed.documents : {},
      dialog: parsed.dialog ?? null,
    };
  } catch {
    return null;
  }
}
