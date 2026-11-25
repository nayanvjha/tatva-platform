import type { AdminReviewItem, PortfolioStatus } from '@tatva/contracts';
import { CircleCheck, Clock, Copy, EyeOff, Pencil, type LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import taxonomy from '@/components/admin/taxonomy.module.css';
import type { Column } from '@/components/ui/DataTable';
import { StatusPill, type Tone } from '@/components/ui/Status';
import { past24h, waitText } from '@/lib/admin-list';

const PURPOSE: Record<AdminReviewItem['purpose'], string> = {
  cover: 'Profile image',
  portfolio: 'Portfolio photo',
  ai_output: 'AI design image',
};

/** Project status pills, the app's `portfolio.*` StatusPill keys (tone, icon and label). */
export const PROJECT_STATUS: Record<
  PortfolioStatus,
  { tone: Tone; icon: LucideIcon; label: string }
> = {
  draft: { tone: 'neutral', icon: Pencil, label: 'Draft' },
  published: { tone: 'success', icon: CircleCheck, label: 'Published' },
  hidden: { tone: 'neutral', icon: EyeOff, label: 'Hidden' },
  held_for_review: { tone: 'warning', icon: Clock, label: 'Held for review' },
};

/**
 * Which project a portfolio photo belongs to (D-P6-26): the professional's own title and the
 * project's status pill. No link: the console has no project page until P14.
 */
export function ProjectLine({ project }: { project: NonNullable<AdminReviewItem['project']> }) {
  const pill = PROJECT_STATUS[project.status];
  return (
    <span className={taxonomy.reviewProject}>
      <span>{project.title}</span>
      <StatusPill tone={pill.tone} icon={pill.icon} label={pill.label} />
    </span>
  );
}

/** "Portfolio photo" with its project line, or "Profile image". */
export function ImageKind({ item }: { item: AdminReviewItem }) {
  if (!item.project) return <>{PURPOSE[item.purpose]}</>;
  return (
    <span className={taxonomy.reviewKind}>
      <span>{PURPOSE[item.purpose]}</span>
      <ProjectLine project={item.project} />
    </span>
  );
}

/**
 * The duplicate badge (MB-6, prompt 07 section 5.3): "Exact copy" when the bytes match another
 * owner's image, "Looks similar" for a near perceptual-hash match. A hint for the reviewer only.
 */
export function DuplicateBadge({ item }: { item: AdminReviewItem }) {
  const hints = item.duplicate_of;
  if (hints.length === 0) return null;
  const exact = hints.some((h) => h.kind === 'exact');
  return <StatusPill tone="info" icon={Copy} label={exact ? 'Exact copy' : 'Looks similar'} />;
}

/**
 * Image review columns, in the ADM-21 queue pattern (admin moderation sheet): what it is, whose,
 * why it waits, how long (tabular, right-aligned) and one pill, "Past 24 h", only when late.
 * No thumbnail in the list. A portfolio photo names its project and the project's status.
 */
export function imageColumns(
  actions: ((i: AdminReviewItem) => ReactNode) | null,
  now = Date.now(),
): Column<AdminReviewItem>[] {
  return [
    { key: 'kind', label: 'Image', render: (i) => <ImageKind item={i} /> },
    { key: 'person', label: 'Uploaded by', render: (i) => i.owner_name ?? 'No name yet' },
    {
      key: 'reason',
      label: 'Reason',
      render: (i) =>
        i.moderation_status === 'flagged' ? 'Flagged by the image check' : 'New upload',
    },
    {
      key: 'status',
      label: 'Status',
      render: (i) => {
        const late = past24h(i.created_at, now);
        if (!late && i.duplicate_of.length === 0) return null;
        return (
          <span className={taxonomy.reviewProject}>
            {late ? <StatusPill tone="warning" icon={Clock} label="Past 24 h" /> : null}
            <DuplicateBadge item={i} />
          </span>
        );
      },
    },
    {
      key: 'waiting',
      label: 'Waiting',
      align: 'end',
      render: (i) => waitText(i.created_at, now),
    },
    ...(actions ? [{ key: 'actions', label: 'Actions', render: actions }] : []),
  ];
}
