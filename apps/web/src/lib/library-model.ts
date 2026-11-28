import {
  COMMUNITY_SCREENS,
  type ContentChannel,
  type LibraryAssetStatus,
  type LibraryContentKind,
  type LicenceId,
} from '@tatva/contracts';
import { LIBRARY_EDGES } from '@tatva/core';

/**
 * Words and rules for the content library console (Track C Part 3, TC3.5; D-TC-55): ADM-30
 * Library list, ADM-31 Library asset and ADM-32 Sources and licences, lean pages in the TC-2
 * Studio console pattern. Staff never see enum spellings or error codes.
 */

export const LIBRARY_SCREENS = {
  list: { id: 'ADM-30', name: COMMUNITY_SCREENS['ADM-30'] },
  asset: { id: 'ADM-31', name: COMMUNITY_SCREENS['ADM-31'] },
  sources: { id: 'ADM-32', name: COMMUNITY_SCREENS['ADM-32'] },
} as const;

export const LIBRARY_PATH = '/studio/library';
export const assetHref = (id: string) => `${LIBRARY_PATH}/${id}`;
export const SOURCES_PATH = `${LIBRARY_PATH}/sources`;

/** The thirteen statuses in plain words, in the graph's order. */
export const STATUS_LABEL: Record<LibraryAssetStatus, string> = {
  research_reference: 'Research reference',
  awaiting_permission: 'Awaiting permission',
  permission_granted: 'Permission granted',
  licensed: 'Licensed',
  uploaded: 'Uploaded',
  metadata_pending: 'Needs details',
  under_review: 'Under review',
  approved: 'Approved',
  published: 'Published',
  rejected: 'Rejected',
  expired: 'Expired',
  takedown_requested: 'Takedown requested',
  removed: 'Removed',
};

const STATUSES = Object.keys(STATUS_LABEL) as LibraryAssetStatus[];

/** ADM-30 tabs: All, then every status. */
export const LIBRARY_TABS: { value: 'all' | LibraryAssetStatus; label: string }[] = [
  { value: 'all', label: 'All' },
  ...STATUSES.map((s) => ({ value: s, label: STATUS_LABEL[s] })),
];
export type LibraryTab = (typeof LIBRARY_TABS)[number]['value'];
export const libraryTab = (v: string | undefined): LibraryTab =>
  LIBRARY_TABS.some((t) => t.value === v) ? (v as LibraryTab) : 'all';

/** ADM-30 sections: the assets and the duplicates; sources and licences are their own page. */
export const LIBRARY_VIEWS = [
  { value: 'assets', label: 'Assets' },
  { value: 'duplicates', label: 'Duplicates' },
] as const;
export type LibraryView = (typeof LIBRARY_VIEWS)[number]['value'];
export const libraryView = (v: string | undefined): LibraryView =>
  v === 'duplicates' ? 'duplicates' : 'assets';

/** The per-tab empty line (ADM-30 states). */
export function emptyLine(tab: LibraryTab): { title: string; line?: string } {
  switch (tab) {
    case 'all':
      return {
        title: 'No library assets yet.',
        line: 'Add a research reference or a licensed asset.',
      };
    case 'published':
      return { title: 'Nothing is published from the library.' };
    case 'under_review':
      return { title: 'Nothing is waiting for review.' };
    case 'takedown_requested':
      return { title: 'No takedown is waiting.' };
    case 'expired':
      return { title: 'No asset has expired.' };
    default:
      return { title: `No assets are ${STATUS_LABEL[tab].toLowerCase()}.` };
  }
}

export const CHANNEL_LABEL: Record<ContentChannel, string> = {
  licensed_provider: 'Licensed provider',
  professional: 'Professional',
  manufacturer: 'Manufacturer',
  member: 'Member',
  ai_generated: 'AI generated',
  creator_direct: 'Creator',
  tatva_editorial: 'Tatva editorial',
};
/** Channels staff may create a source in (member and AI wait for later phases, D-TC-58). */
export const SOURCE_CHANNELS: ContentChannel[] = [
  'tatva_editorial',
  'creator_direct',
  'professional',
  'manufacturer',
  'licensed_provider',
];

export const KIND_LABEL: Record<LibraryContentKind, string> = {
  editorial: 'Editorial',
  product_photo: 'Product photo',
  designer_concept: 'Designer concept',
  ai_concept: 'Tatva AI concept',
};
/** Kinds staff may set (AI concepts are refused in this Part, D-TC-58). */
export const ASSET_KINDS: LibraryContentKind[] = ['editorial', 'product_photo', 'designer_concept'];

export const LICENCE_LABEL: Record<LicenceId, string> = {
  pixabay: 'Pixabay licence',
  pexels: 'Pexels licence',
  unsplash: 'Unsplash licence',
  'cc-by-4.0': 'CC BY 4.0',
  'cc-by-sa-4.0': 'CC BY-SA 4.0',
  cc0: 'CC0',
  pdm: 'Public domain mark',
  'tatva-commission': 'Tatva commission',
  'tatva-assignment': 'Tatva assignment',
  'written-licence': 'Written licence',
  'contributor-agreement': 'Contributor agreement',
  'manufacturer-agreement': 'Manufacturer agreement',
  'creator-agreement': 'Creator agreement',
};

/**
 * The moves staff may ask for from a status: the graph's edges (`LIBRARY_EDGES`, one source of
 * truth with the API), minus creates and system-only moves. A re-link is its own action.
 */
export function staffMoves(status: LibraryAssetStatus): LibraryAssetStatus[] {
  return LIBRARY_EDGES.filter(
    (e) =>
      e.from === status &&
      !e.system_only &&
      !(e.to === 'under_review' && status !== 'metadata_pending'),
  ).map((e) => e.to);
}

/** The button word for a move. */
export const MOVE_LABEL: Partial<Record<LibraryAssetStatus, string>> = {
  awaiting_permission: 'Ask for permission',
  permission_granted: 'Record permission',
  licensed: 'Mark licensed',
  under_review: 'Send to review',
  approved: 'Approve',
  rejected: 'Reject',
  published: 'Publish',
  removed: 'Remove',
};
export const moveLabel = (to: LibraryAssetStatus) =>
  MOVE_LABEL[to] ?? `Move to ${STATUS_LABEL[to]}`;

/** Moves that take an asset off member surfaces or end it: destructive, reason C2. */
export const DESTRUCTIVE_MOVES: ReadonlySet<LibraryAssetStatus> = new Set(['rejected', 'removed']);

const MISSING_WORDS: Record<string, string> = {
  final: 'This asset is removed or rejected; it cannot move again.',
  edge_not_allowed: 'This move is not allowed from the current status.',
  system_only: 'Only the system makes this move.',
  source: 'Choose a source.',
  licence: 'Link a licence.',
  licence_evidence: 'Record the signed agreement or the licence evidence.',
  licence_hotlink_only: 'The licence allows linking only, never a stored copy.',
  licence_display_not_allowed: 'The licence does not allow display.',
  licence_commercial_not_allowed: 'The licence does not allow commercial use.',
  licence_expired: 'The licence has expired.',
  licence_not_started: 'The licence has not started yet.',
  licence_change: 'This needs a new licence. Use Re-link on the asset page.',
  relink_or_review_due: 'This needs a new licence or a licence review that is due.',
  file: 'Upload the photo first.',
  rights_snapshot: 'The photo carries no rights record for this licence.',
  file_not_clean: 'The photo has not passed the safety scan.',
  file_not_approved: 'The photo is not approved yet.',
  file_removed: 'The photo was removed.',
  file_too_small: 'The photo is smaller than the minimum size.',
  title: 'Add a title.',
  category: 'Choose a Studio category.',
  category_not_active: 'The Studio category is not published.',
  content_kind_refused: 'Tatva AI concepts are not accepted yet.',
  checklist: 'Answer every checklist question.',
  model_release: 'People are shown and no model release is on file.',
  watermark: 'The photo has a watermark or logo.',
  not_interior: 'The photo is not an interior.',
  ai_stock: 'The photo looks like AI stock.',
  duplicate: 'The photo is marked as a duplicate. Check it, then clear the mark.',
  attribution_text: 'The licence has no attribution text.',
  licensed_content_off: 'Licensed content is switched off, so outside photos cannot be published.',
  two_person: 'Another staff member must do this (two-person rule).',
  removal_not_rejected: 'A takedown is still open.',
  licence_source_mismatch: 'That licence belongs to another source.',
  licence_kind_mismatch: 'That licence does not fit this photo (Tatva-owned or outside).',
};

/** One refusal item in words; `rights_incomplete:<field>` names the field. */
export function missingText(item: string): string {
  if (item.startsWith('rights_incomplete:')) {
    return `The rights record is missing ${item.slice('rights_incomplete:'.length).replace(/_/g, ' ')}.`;
  }
  return MISSING_WORDS[item] ?? 'Something this move needs is missing.';
}

/** Import refusals (`LIBRARY_IMPORT_REFUSED.details.reason`) in words. */
export function importRefusalText(reason: unknown): string {
  switch (reason) {
    case 'production':
      return 'Imports never run in production.';
    case 'licensed_content_off':
      return 'Licensed content is switched off, so no import can run.';
    case 'source_not_provider':
      return 'Imports run from a licensed provider source only.';
    case 'source_not_active':
      return 'The source is paused or ended.';
    case 'never_list':
      return 'This provider is never used.';
    case 'licence_type_not_allowed':
      return 'This licence type cannot be imported.';
    case 'licence_source_mismatch':
      return 'That licence belongs to another source.';
    case 'pace':
      return 'An import ran within the hour. Try again later.';
    default:
      return typeof reason === 'string' && MISSING_WORDS[reason]
        ? MISSING_WORDS[reason]
        : 'The import was refused.';
  }
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
export const assetsText = (n: number) => plural(n, 'asset', 'assets');
export const pairsText = (n: number) => plural(n, 'pair', 'pairs');
export const sourcesText = (n: number) => plural(n, 'source', 'sources');
export const licencesText = (n: number) => plural(n, 'licence', 'licences');

export const OPS_LINE = 'Requires Ops role';
