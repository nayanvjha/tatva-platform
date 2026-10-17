import {
  VERIFICATION_LIMITS,
  type AdminVerificationList,
  type AdminVerificationRow,
} from '@tatva/contracts';
import { hrefWith, param } from './admin-list';

/**
 * ADM-03 verification queue rules (tatva-admin-verification "Verification queue, every state"):
 * the URL holds the tab, Kind, the "Past 24 hours" chip, the search, the sort and the page, so a
 * session that ends returns to the same view (ADM-03 "Session ended"). Kept free of React so the
 * rules are unit tested.
 */
export type QueueTab = 'pending' | 'needs_more' | 'verified' | 'rejected';
export type QueueKind = 'initial' | 're_review';
export type QueueSort = 'waiting' | 'newest';

export interface QueueParams {
  tab: QueueTab;
  kind: QueueKind | undefined;
  late: boolean;
  /** At least two characters (the API's search minimum); shorter text is no search. */
  q: string | undefined;
  /** Open tabs only: oldest first (`waiting`, the default) or newest first. */
  sort: QueueSort;
  page: number;
}

export const QUEUE_PATH = '/verifications';

export const QUEUE_TABS: readonly { value: QueueTab; label: string }[] = [
  { value: 'pending', label: 'Pending' },
  { value: 'needs_more', label: 'Needs more' },
  { value: 'verified', label: 'Verified' },
  { value: 'rejected', label: 'Rejected' },
];

export const KIND_OPTIONS: readonly { value: QueueKind | ''; label: string }[] = [
  { value: '', label: 'All' },
  { value: 'initial', label: 'Initial' },
  { value: 're_review', label: 'Re-review' },
];

const TABS = new Set<string>(QUEUE_TABS.map((t) => t.value));
export const isOpenTab = (tab: QueueTab) => tab === 'pending' || tab === 'needs_more';

type Search = Record<string, string | string[] | undefined>;

/** Reads the queue view from the URL; anything unknown falls back to the default. */
export function parseQueue(sp: Search): QueueParams {
  const tab = param(sp.status);
  const kind = param(sp.kind);
  const q = param(sp.q)?.trim();
  const page = Math.floor(Number(param(sp.page) ?? 1));
  const t: QueueTab = tab && TABS.has(tab) ? (tab as QueueTab) : 'pending';
  return {
    tab: t,
    kind: kind === 'initial' || kind === 're_review' ? kind : undefined,
    late: param(sp.late) === '1',
    q: q && q.length >= VERIFICATION_LIMITS.search_min ? q.slice(0, 80) : undefined,
    sort: isOpenTab(t) && param(sp.sort) === 'newest' ? 'newest' : 'waiting',
    page: Number.isFinite(page) && page > 1 ? Math.min(page, 10_000) : 1,
  };
}

/** The route 6 query for this view. */
export function apiQuery(p: QueueParams): string {
  const q = new URLSearchParams({ status: p.tab });
  if (p.kind) q.set('kind', p.kind);
  if (p.late) q.set('past_24h', 'true');
  if (p.q) q.set('q', p.q);
  if (isOpenTab(p.tab)) q.set('sort', p.sort);
  if (p.page > 1) q.set('page', String(p.page));
  return `?${q.toString()}`;
}

/** The console address of a view; defaults are left out so the plain queue is `/verifications`. */
export function queueHref(p: QueueParams, change: Partial<QueueParams> = {}): string {
  const v = { ...p, ...change };
  return hrefWith(QUEUE_PATH, {
    status: v.tab === 'pending' ? undefined : v.tab,
    kind: v.kind,
    late: v.late ? 1 : undefined,
    q: v.q,
    sort: isOpenTab(v.tab) && v.sort === 'newest' ? 'newest' : undefined,
    page: v.page > 1 ? v.page : undefined,
  });
}

/** A tab keeps the search and filters; the page and sort start again. */
export const tabHref = (p: QueueParams, tab: QueueTab) =>
  queueHref(p, { tab, page: 1, sort: 'waiting' });

/** The view without search, Kind or the chip ("Clear filters"). */
export const clearHref = (p: QueueParams) =>
  queueHref(p, { kind: undefined, late: false, q: undefined, page: 1 });

export const isFiltered = (p: QueueParams) => Boolean(p.kind || p.late || p.q);

/** "1 case", "68 cases". */
export const casesText = (n: number) =>
  `${n.toLocaleString('en-IN')} ${n === 1 ? 'case' : 'cases'}`;

const ORDER: Record<QueueTab, Record<QueueSort, string>> = {
  pending: { waiting: 'oldest first', newest: 'newest first' },
  needs_more: { waiting: 'longest wait first', newest: 'newest first' },
  verified: { waiting: 'newest first', newest: 'newest first' },
  rejected: { waiting: 'newest first', newest: 'newest first' },
};
const TAB_WORDS: Record<QueueTab, string> = {
  pending: 'pending',
  needs_more: 'needs more',
  verified: 'verified',
  rejected: 'rejected',
};

/**
 * The table caption ("Verification cases, pending, oldest first"). The empty Needs more and
 * decided tabs drop the order, as the sheet captions them.
 */
export function queueCaption(p: QueueParams, rows: number): string {
  const base = `Verification cases, ${TAB_WORDS[p.tab]}`;
  if (rows === 0 && p.tab !== 'pending') return base;
  return `${base}, ${ORDER[p.tab][p.sort]}`;
}

/** The Kind column: a pending case whose new copy has arrived reads "Re-review" (D-P7-115). */
export function kindLabel(row: Pick<AdminVerificationRow, 'kind' | 'replaced_at'>): string {
  return row.kind === 're_review' || row.replaced_at ? 'Re-review' : 'Initial';
}

/** The Documents cell: "2", "2, 1 checking". */
export function documentsText(count: number, scanning: number): string {
  return scanning > 0 ? `${count}, ${scanning} checking` : String(count);
}

/** The same folded into the Professional cell at 1024: "2 documents, 1 checking". */
export function documentsLine(count: number, scanning: number): string {
  const docs = `${count} ${count === 1 ? 'document' : 'documents'}`;
  return scanning > 0 ? `${docs}, ${scanning} checking` : docs;
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const STAMP = new Intl.DateTimeFormat('en-US', {
  month: 'numeric',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  hour12: true,
  timeZone: 'Asia/Kolkata',
});

/** The 1280 short form in India time: "2 Oct, 5:00 am". */
export function shortStamp(iso: string): string {
  const parts = Object.fromEntries(
    STAMP.formatToParts(new Date(iso)).map((x) => [x.type, x.value]),
  ) as Record<string, string>;
  const month = MONTHS[Number(parts.month) - 1] ?? '';
  return `${Number(parts.day)} ${month}, ${parts.hour}:${parts.minute} ${(parts.dayPeriod ?? '').toLowerCase()}`;
}

/** "1 to 50 of 68" for page `page` of 50. */
export function rangeText(total: number, page: number, shown: number): string | null {
  if (total === 0 || shown === 0) return null;
  const start = (page - 1) * VERIFICATION_LIMITS.queue_page_size + 1;
  return `${start} to ${start + shown - 1} of ${total.toLocaleString('en-IN')}`;
}

/** Whether there is a later page. */
export const hasNextPage = (total: number, page: number) =>
  page * VERIFICATION_LIMITS.queue_page_size < total;

/**
 * "Open oldest" (pending tab only): the row in view that has waited longest, whatever the sort.
 * Hidden when no row is in view.
 */
export function oldestInView(p: QueueParams, rows: AdminVerificationRow[]): string | null {
  if (p.tab !== 'pending' || rows.length === 0) return null;
  const oldest = rows.reduce((a, b) => (b.waiting_s > a.waiting_s ? b : a));
  return `${QUEUE_PATH}/${oldest.id}`;
}

/** The seconds a case sent back has waited on the professional (from the send-back). */
export function waitingOnProfessional(
  row: Pick<AdminVerificationRow, 'decided_at' | 'submitted_at'>,
  now = Date.now(),
): number {
  const from = Date.parse(row.decided_at ?? row.submitted_at);
  return Math.max(0, Math.floor((now - from) / 1000));
}

/** What changed between two reads of the same view (ADM-03 "Stale on return"). */
export function queueSignature(list: Pick<AdminVerificationList, 'items' | 'total'>): string {
  return `${list.total}:${list.items.map((i) => `${i.id}.${i.status}`).join(',')}`;
}

/** The kind of empty table for the view (ADM-03 empty frames). */
export type QueueEmpty =
  | { kind: 'cleared' }
  | { kind: 'needs_more_empty' }
  | { kind: 'decided_empty' }
  | { kind: 'search'; q: string }
  | { kind: 'filtered' };

export function queueEmpty(p: QueueParams): QueueEmpty {
  if (p.q) return { kind: 'search', q: p.q };
  if (p.kind || p.late) return { kind: 'filtered' };
  if (p.tab === 'pending') return { kind: 'cleared' };
  if (p.tab === 'needs_more') return { kind: 'needs_more_empty' };
  return { kind: 'decided_empty' };
}

/** The ADM-03 copy (main sheet; PROPOSED lines as drawn). */
export const QUEUE_COPY = {
  search: 'Search by professional or business name',
  cleared: 'No verifications waiting.',
  clearedLine: 'New submissions appear here.',
  needsMoreEmpty: 'No cases are waiting on a professional.',
  decidedEmpty: 'No decided cases yet.',
  searchEmpty: (q: string) => `No case matches '${q}'`,
  searchLine: 'Check the spelling or clear the search.',
  loadFailed: "We couldn't load the queue.",
  loadFailedLine: 'Try again. Your tab and filters are kept.',
  refreshFailed: "We couldn't refresh the queue. These rows may be out of date.",
  stale: 'This list changed while you were away.',
  forbidden: 'Verifications require the Ops role.',
  forbiddenCase: 'Verification cases require the Ops role.',
  forbiddenLine: 'Your role does not include verification. No case data was requested.',
  sessionTitle: 'Sign in again to continue',
  sessionQueue: 'Your session ended. You will return to this tab with the same filters.',
  sessionCase:
    'Your session ended. Your selections, notes and reason text are kept. You will be asked for the access reason again.',
  decided: (name: string) => `Decision saved. ${name} has been notified.`,
} as const;
