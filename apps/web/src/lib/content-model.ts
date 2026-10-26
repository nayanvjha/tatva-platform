import type {
  AdminStyle,
  RemovalKind,
  RemovalRequest,
  RemovalResolution,
  RemovalTargetKind,
} from '@tatva/contracts';
import { shortDate, timeOfDay } from './admin-list';

/**
 * Labels and list rules for the MB-6 content screens (prompt 07 section 6): Styles, Ideas and
 * Removal requests. Plain words only; the staff never see enum spellings.
 */

export const STYLE_TABS = [
  { value: 'all', label: 'All' },
  { value: 'active', label: 'Active' },
  { value: 'draft', label: 'Draft' },
  { value: 'inactive', label: 'Inactive' },
] as const;
export type StyleTab = (typeof STYLE_TABS)[number]['value'];

export function styleTab(v: string | undefined): StyleTab {
  return STYLE_TABS.some((t) => t.value === v) ? (v as StyleTab) : 'all';
}

export function styleCounts(rows: AdminStyle[]): Record<StyleTab, number> {
  return {
    all: rows.length,
    active: rows.filter((r) => r.status === 'active').length,
    draft: rows.filter((r) => r.status === 'draft').length,
    inactive: rows.filter((r) => r.status === 'inactive').length,
  };
}

export const stylesText = (n: number) => `${n} ${n === 1 ? 'style' : 'styles'}`;

export const IDEAS_TABS = [
  { value: 'eligible', label: 'In Ideas' },
  { value: 'excluded', label: 'Excluded' },
] as const;
export type IdeasTab = (typeof IDEAS_TABS)[number]['value'];
export const ideasTab = (v: string | undefined): IdeasTab =>
  v === 'excluded' ? 'excluded' : 'eligible';

export const photosText = (n: number) => `${n} ${n === 1 ? 'photo' : 'photos'}`;

export const REMOVAL_TABS = [
  { value: 'open', label: 'Open' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'resolved', label: 'Resolved' },
] as const;
export type RemovalTab = (typeof REMOVAL_TABS)[number]['value'];
export const removalTab = (v: string | undefined): RemovalTab =>
  v === 'overdue' || v === 'resolved' ? v : 'open';

export const requestsText = (n: number) => `${n} ${n === 1 ? 'request' : 'requests'}`;

export const REMOVAL_KIND: Record<RemovalKind, string> = {
  government_order: 'Government order',
  ncii: 'Intimate image (NCII)',
  rights_holder: 'Rights holder notice',
  owner_withdrawal: 'Owner withdrawal',
  other: 'Other',
};

export const REMOVAL_TARGET: Record<RemovalTargetKind, string> = {
  file: 'Image',
  portfolio_project: 'Project',
  board: 'Board',
};

export const RESOLUTION: Record<RemovalResolution, string> = {
  removed: 'Removed',
  rejected_with_reason: 'Rejected with a reason',
  withdrawn: 'Withdrawn',
};

/** The clock each kind runs on, said once in the log dialog (21/07 section 9.3). */
export const CLOCK_LINE: Record<RemovalKind, string> = {
  government_order: 'Must be removed within 3 hours of receipt.',
  ncii: 'Must be removed within 2 hours of receipt.',
  rights_holder: 'Acknowledge within 24 hours, resolve within 72 hours (counsel to confirm).',
  owner_withdrawal: 'Resolve within 72 hours.',
  other: 'Resolve within 72 hours.',
};

/** "Due 26 Oct, 4:30 pm"; the date and time in India time. */
export const dueText = (iso: string) => `${shortDate(iso)}, ${timeOfDay(iso)}`;

/** Where a request stands, in one word for the status pill. */
export function removalState(r: RemovalRequest): 'overdue' | 'open' | 'acknowledged' | 'resolved' {
  if (r.status === 'resolved') return 'resolved';
  if (r.overdue) return 'overdue';
  return r.status;
}

/** The first block of an id, enough to tell rows apart and to search the audit log. */
export const shortId = (id: string) => id.slice(0, 8);
