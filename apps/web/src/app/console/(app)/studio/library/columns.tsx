import type {
  AdminStudioCategory,
  LibraryAsset,
  LibraryAssetEvent,
  LibraryAssetStatus,
  LibraryDuplicate,
  LibraryLicence,
  LibrarySource,
} from '@tatva/contracts';
import {
  CircleCheck,
  CircleDashed,
  CircleX,
  Clock,
  EyeOff,
  Flag,
  ShieldCheck,
  type LucideIcon,
} from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import type { Column } from '@/components/ui/DataTable';
import { StatusPill, type Tone } from '@/components/ui/Status';
import { shortDate } from '@/lib/admin-list';
import {
  assetHref,
  CHANNEL_LABEL,
  KIND_LABEL,
  LICENCE_LABEL,
  STATUS_LABEL,
} from '@/lib/library-model';

const PILL: Record<LibraryAssetStatus, [Tone, LucideIcon]> = {
  research_reference: ['neutral', CircleDashed],
  awaiting_permission: ['info', Clock],
  permission_granted: ['info', ShieldCheck],
  licensed: ['info', ShieldCheck],
  uploaded: ['info', Clock],
  metadata_pending: ['warning', Clock],
  under_review: ['warning', Clock],
  approved: ['info', CircleCheck],
  published: ['success', CircleCheck],
  rejected: ['danger', CircleX],
  expired: ['neutral', EyeOff],
  takedown_requested: ['danger', Flag],
  removed: ['danger', CircleX],
};

/** Library status as a pill: colour, icon and word together (06 §12.22). */
export function LibraryStatusPill({ status }: { status: LibraryAssetStatus }) {
  const [tone, icon] = PILL[status];
  return <StatusPill tone={tone} icon={icon} label={STATUS_LABEL[status]} />;
}

export const assetTitle = (a: Pick<LibraryAsset, 'title' | 'status'>) =>
  a.title ?? (a.status === 'research_reference' ? 'Research reference' : 'No title yet');

/**
 * ADM-30 assets: title (to ADM-31), status, source, kind, category and the last change. A research
 * reference's URL is never shown here; ADM-31 shows it as text.
 */
export function assetColumns(
  sources: Map<string, LibrarySource>,
  categories: Map<string, AdminStudioCategory>,
): Column<LibraryAsset>[] {
  return [
    { key: 'title', label: 'Title', wrap: true, render: (a) => assetTitle(a) },
    { key: 'status', label: 'Status', render: (a) => <LibraryStatusPill status={a.status} /> },
    {
      key: 'source',
      label: 'Source',
      wrap: true,
      render: (a) =>
        a.source_id ? (sources.get(a.source_id)?.name ?? 'Unknown source') : 'None yet',
    },
    { key: 'kind', label: 'Kind', wide: true, render: (a) => KIND_LABEL[a.content_kind] },
    {
      key: 'category',
      label: 'Category',
      wide: true,
      render: (a) =>
        a.category_id ? (categories.get(a.category_id)?.name ?? 'Unknown') : 'Not set',
    },
    {
      key: 'duplicate',
      label: 'Duplicate',
      wide: true,
      render: (a) => (a.quality && 'duplicate_of' in a.quality ? 'Marked' : 'No'),
    },
    { key: 'updated', label: 'Last change', render: (a) => shortDate(a.updated_at) },
  ];
}

const OTHER_LABEL: Record<LibraryDuplicate['other_kind'], string> = {
  library: 'Library photo',
  portfolio: 'Portfolio photo',
  removed: 'Removed content',
};

/** ADM-30 duplicates: the asset, what it matched, how closely, and whether the mark holds it. */
export function duplicateColumns(): Column<LibraryDuplicate>[] {
  return [
    {
      key: 'asset',
      label: 'Asset',
      wrap: true,
      render: (d) => <Link href={assetHref(d.asset_id)}>{d.asset_title ?? 'No title yet'}</Link>,
    },
    {
      key: 'status',
      label: 'Status',
      render: (d) => <LibraryStatusPill status={d.asset_status} />,
    },
    {
      key: 'other',
      label: 'Matches',
      render: (d) =>
        d.other_asset_id ? (
          <Link href={assetHref(d.other_asset_id)}>{OTHER_LABEL[d.other_kind]}</Link>
        ) : (
          OTHER_LABEL[d.other_kind]
        ),
    },
    {
      key: 'match',
      label: 'How close',
      render: (d) => (d.match === 'exact' ? 'Same file' : `Near, ${d.distance} bits apart`),
    },
    { key: 'marked', label: 'Holds approval', render: (d) => (d.marked ? 'Yes' : 'No') },
  ];
}

/** ADM-32 sources. */
export function sourceColumns(
  actions: ((s: LibrarySource) => ReactNode) | null,
): Column<LibrarySource>[] {
  const status = { active: 'Active', paused: 'Paused', ended: 'Ended' } as const;
  return [
    { key: 'name', label: 'Name', wrap: true, render: (s) => s.name },
    { key: 'channel', label: 'Channel', render: (s) => CHANNEL_LABEL[s.channel] },
    { key: 'status', label: 'Status', render: (s) => status[s.status] },
    {
      key: 'agreement',
      label: 'Agreement',
      wide: true,
      wrap: true,
      render: (s) => s.agreement_ref ?? 'None recorded',
    },
    { key: 'created', label: 'Added', wide: true, render: (s) => shortDate(s.created_at) },
    ...(actions ? [{ key: 'actions', label: 'Actions', render: actions }] : []),
  ];
}

/** ADM-32 licences: the terms (fixed once written), then the dates staff may change. */
export function licenceColumns(
  sources: Map<string, LibrarySource>,
  actions: ((l: LibraryLicence) => ReactNode) | null,
): Column<LibraryLicence>[] {
  return [
    {
      key: 'source',
      label: 'Source',
      wrap: true,
      render: (l) => sources.get(l.source_id)?.name ?? 'Unknown source',
    },
    { key: 'type', label: 'Licence', render: (l) => LICENCE_LABEL[l.licence_type] },
    {
      key: 'holder',
      label: 'Rights holder',
      wide: true,
      wrap: true,
      render: (l) => l.rights_holder,
    },
    {
      key: 'attribution',
      label: 'Attribution',
      wide: true,
      wrap: true,
      render: (l) => l.attribution_text ?? 'None',
    },
    {
      key: 'use',
      label: 'Use',
      render: (l) =>
        l.hotlink_only
          ? 'Link only'
          : [l.allowed_display ? 'Display' : null, l.allowed_commercial ? 'Commercial' : null]
              .filter(Boolean)
              .join(', ') || 'None',
    },
    {
      key: 'expires',
      label: 'Ends',
      render: (l) => (l.expires_at ? shortDate(l.expires_at) : 'No end date'),
    },
    { key: 'review', label: 'Review due', wide: true, render: (l) => shortDate(l.review_due_at) },
    ...(actions ? [{ key: 'actions', label: 'Actions', render: actions }] : []),
  ];
}

/** ADM-31 history: when, the move, who and why. */
export function eventColumns(): Column<LibraryAssetEvent>[] {
  return [
    { key: 'when', label: 'When', render: (e) => shortDate(e.created_at) },
    {
      key: 'move',
      label: 'Move',
      wrap: true,
      render: (e) =>
        e.from_status === null
          ? `Created as ${STATUS_LABEL[e.to_status].toLowerCase()}`
          : `${STATUS_LABEL[e.from_status]} to ${STATUS_LABEL[e.to_status].toLowerCase()}`,
    },
    { key: 'who', label: 'By', render: (e) => (e.actor_type === 'staff' ? 'Staff' : 'System') },
    { key: 'reason', label: 'Reason', wrap: true, render: (e) => e.reason },
  ];
}
