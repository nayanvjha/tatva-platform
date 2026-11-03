import type {
  AdminStudioCandidate,
  AdminStudioCategory,
  AdminStudioDesign,
} from '@tatva/contracts';
import { CircleCheck, EyeOff, PencilLine } from 'lucide-react';
import type { ReactNode } from 'react';
import { CategoryStatus } from '@/components/admin/taxonomy';
import type { Column } from '@/components/ui/DataTable';
import { StatusPill } from '@/components/ui/Status';
import { shortDate } from '@/lib/admin-list';
import { roomsText, roomText } from '@/lib/studio-model';

/** Design status as a pill: colour, icon and word together (06 §12.22). */
export function DesignStatus({ status }: { status: AdminStudioDesign['status'] }) {
  if (status === 'published') {
    return <StatusPill tone="success" icon={CircleCheck} label="Published" />;
  }
  if (status === 'draft') return <StatusPill tone="info" icon={PencilLine} label="Draft" />;
  return <StatusPill tone="neutral" icon={EyeOff} label="Hidden" />;
}

/**
 * Designs: the card title, its category, who made the photo, the room, the status, whether the
 * photo is still in Ideas (members see nothing otherwise) and when it was first published.
 */
export function designColumns(
  actions: ((d: AdminStudioDesign) => ReactNode) | null,
): Column<AdminStudioDesign>[] {
  return [
    { key: 'title', label: 'Title', wrap: true, render: (d) => d.title },
    { key: 'category', label: 'Category', render: (d) => d.category.name },
    {
      key: 'professional',
      label: 'Professional',
      wide: true,
      render: (d) => d.professional_name ?? 'No name yet',
    },
    { key: 'room', label: 'Room', wide: true, render: (d) => roomText(d.room_type) },
    { key: 'status', label: 'Status', render: (d) => <DesignStatus status={d.status} /> },
    { key: 'eligible', label: 'In Ideas', render: (d) => (d.eligible ? 'Yes' : 'Left Ideas') },
    {
      key: 'published',
      label: 'First published',
      wide: true,
      render: (d) => (d.published_at ? shortDate(d.published_at) : 'Not yet'),
    },
    ...(actions ? [{ key: 'actions', label: 'Actions', render: actions }] : []),
  ];
}

/** Add from Ideas: photos in Ideas with no design yet, newest project first. */
export function candidateColumns(
  actions: ((c: AdminStudioCandidate) => ReactNode) | null,
): Column<AdminStudioCandidate>[] {
  return [
    { key: 'project', label: 'Project', wrap: true, render: (c) => c.project_title },
    {
      key: 'professional',
      label: 'Professional',
      render: (c) => c.professional_name ?? 'No name yet',
    },
    { key: 'room', label: 'Room', render: (c) => roomText(c.room_type) },
    {
      key: 'caption',
      label: 'Caption',
      wide: true,
      wrap: true,
      render: (c) => c.caption ?? 'No caption',
    },
    ...(actions ? [{ key: 'actions', label: 'Actions', render: actions }] : []),
  ];
}

/** Categories: name, slug, the rooms it gathers, status, how many designs use it and its order. */
export function categoryColumns(
  actions: ((c: AdminStudioCategory) => ReactNode) | null,
): Column<AdminStudioCategory>[] {
  return [
    { key: 'name', label: 'Name', wrap: true, render: (c) => c.name },
    { key: 'slug', label: 'Slug', wide: true, render: (c) => c.slug },
    {
      key: 'rooms',
      label: 'Rooms',
      wide: true,
      wrap: true,
      render: (c) => roomsText(c.room_types),
    },
    { key: 'status', label: 'Status', render: (c) => <CategoryStatus status={c.status} /> },
    { key: 'designs', label: 'Designs', align: 'end', render: (c) => c.designs_count },
    { key: 'published', label: 'Published', align: 'end', render: (c) => c.published_count },
    { key: 'order', label: 'Order', align: 'end', wide: true, render: (c) => c.sort_order },
    ...(actions ? [{ key: 'actions', label: 'Actions', render: actions }] : []),
  ];
}
