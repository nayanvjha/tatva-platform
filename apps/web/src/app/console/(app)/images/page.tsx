import { AdminReviewList } from '@tatva/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { AI_POLICY_HREF, AI_POLICY_LINK, queueAgeText } from '@/content/console/ai-policy';
import { FilterTabs } from '@/components/admin/FilterTabs';
import { PageHeader } from '@/components/admin/PageHeader';
import { DataTable, loadFailed } from '@/components/ui/DataTable';
import { adminGet } from '@/lib/admin-api';
import { hrefWith, pageOf, param, waitText } from '@/lib/admin-list';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import { imageColumns } from './columns';
import { ReviewActions } from './ReviewActions';

export const metadata: Metadata = { title: 'Image review' };

/**
 * Image review (D-RW-04, not a designed screen): every profile and portfolio image waits here
 * until Operations approve it, because launch runs without an automated moderator. Drawn in the
 * ADM-21 queue pattern: oldest first, the count in the toolbar, pages of 50, the four table
 * states. Support can look; Operations and Super admin decide. MB-6 adds the Duplicates tab:
 * images whose bytes or perceptual hash match another owner's image (prompt 07 section 5.3).
 */
export default async function ImageReviewPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requireStaff();
  const sp = await searchParams;
  const duplicates = param(sp.filter) === 'duplicates';
  const filter = duplicates ? 'duplicates' : undefined;
  const res = await adminGet(hrefWith('/files/review', { filter }), AdminReviewList);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  const canDecide = me.role === 'ops' || me.role === 'super_admin';
  const page = res.ok ? pageOf(res.data.data, Number(param(sp.page) ?? 1)) : null;
  const total = res.ok ? res.data.total : 0;
  return (
    <>
      <PageHeader eyebrow="Waiting on us" title="Image review" />
      {/* W1.03: how long the queue has waited, and the rules the review applies. */}
      <p>
        {res.ok ? queueAgeText(res.data.oldest_waiting_at, (iso) => waitText(iso)) : null}{' '}
        <Link href={AI_POLICY_HREF}>{AI_POLICY_LINK}</Link>
      </p>
      <FilterTabs
        label="Filter images"
        current={filter ?? 'all'}
        tabs={[
          { href: '/images', label: 'All', value: 'all' },
          { href: '/images?filter=duplicates', label: 'Duplicates', value: 'duplicates' },
        ]}
      />
      <DataTable
        caption="Images waiting for review, oldest first"
        columns={imageColumns((i) => (
          <ReviewActions item={i} canDecide={canDecide} />
        ))}
        rows={page?.rows ?? []}
        rowKey={(i) => i.file_id}
        state={page ? 'ready' : 'error'}
        resultCount={page ? `${total} waiting` : null}
        empty={
          duplicates
            ? {
                kind: 'cleared',
                title: 'No possible duplicates waiting.',
                line: 'Images that match another account\u2019s image appear here.',
              }
            : {
                kind: 'cleared',
                title: 'No images waiting.',
                line: 'New profile and portfolio images appear here until someone approves them.',
              }
        }
        error={loadFailed("We couldn't load images.", hrefWith('/images', { filter }))}
        pager={
          page
            ? {
                range: page.range,
                prevHref: page.hasPrev
                  ? hrefWith('/images', { filter, page: page.page - 1 })
                  : null,
                nextHref: page.hasNext
                  ? hrefWith('/images', { filter, page: page.page + 1 })
                  : null,
              }
            : undefined
        }
      />
    </>
  );
}
