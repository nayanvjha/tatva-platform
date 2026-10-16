import type { AdminCategory } from '@tatva/contracts';
import Link from 'next/link';
import type { ReactNode } from 'react';
import { PageHeader } from '@/components/admin/PageHeader';
import { PageState } from '@/components/admin/PageState';
import { CategoryStatus } from '@/components/admin/taxonomy';
import { longDate } from '@/lib/admin-list';
import styles from './editor.module.css';

export const crumb: ReactNode = (
  <>
    Platform / <Link href="/categories">Categories</Link>
  </>
);

/** "Version 3 · published Sat 3 Oct 2026", or "Not published yet" for a draft. */
export function versionLine(c: Pick<AdminCategory, 'status' | 'version' | 'published_at'>) {
  if (c.status === 'draft' || !c.published_at) return 'Not published yet';
  return `Version ${c.version} · published ${longDate(c.published_at)}`;
}

/** Record header (admin shell 31.2, 31.7): the crumb, the name, the pill and the version line. */
export function EditorHeader({ category }: { category: AdminCategory | null }) {
  return (
    <PageHeader
      eyebrow={crumb}
      title={category?.name ?? 'New category'}
      description={
        <span className={styles.meta}>
          <CategoryStatus status={category?.status ?? 'draft'} />
          <span className={styles.metaText}>
            {category ? versionLine(category) : 'Not published yet'}
          </span>
        </span>
      }
    />
  );
}

/** ADM-14 not available: an unknown or removed category id. The shell stays. */
export function CategoryNotAvailable() {
  return (
    <PageState
      eyebrow="Not available"
      title="This category isn't available."
      action={{ href: '/categories', label: 'Back to Categories' }}
      code="NOT_FOUND"
    >
      It may have been removed, or the link may be wrong.
    </PageState>
  );
}
