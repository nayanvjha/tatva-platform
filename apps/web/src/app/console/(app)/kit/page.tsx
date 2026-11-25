import { CircleAlert, Clock, ShieldCheck } from 'lucide-react';
import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { FilterTabs } from '@/components/admin/FilterTabs';
import { OfflineBannerView } from '@/components/admin/OfflineBanner';
import { PageHeader } from '@/components/admin/PageHeader';
import { Avatar } from '@/components/ui/Avatar';
import { Button } from '@/components/ui/Button';
import { DataTable, loadFailed, noResults } from '@/components/ui/DataTable';
import { SearchField } from '@/components/ui/SearchField';
import { Skeleton } from '@/components/ui/Skeleton';
import { Banner, StatusPill } from '@/components/ui/Status';
import { ToastView } from '@/components/ui/Toast';
import { DialogDemo } from './DialogDemo';
import { KitDemos } from './KitDemos';
import { OperationsKit } from './OperationsKit';
import { PrimitivesKit } from './PrimitivesKit';
import { PublicKit } from './PublicKit';
import { VerificationKit } from './VerificationKit';
import styles from './kit.module.css';

export const metadata: Metadata = { title: { absolute: 'Component kit · Tatva operations' } };

interface SampleCase {
  id: string;
  name: string;
  category: string;
  waiting: number;
  status: 'pending' | 'needs_more';
}

// Sample rows for this local-only gallery. Never rendered in staging or production.
const SAMPLE: SampleCase[] = [
  {
    id: 's1',
    name: 'Sample studio one',
    category: 'Interior Designer',
    waiting: 3,
    status: 'pending',
  },
  {
    id: 's2',
    name: 'Sample contractor two',
    category: 'Contractor',
    waiting: 27,
    status: 'needs_more',
  },
  {
    id: 's3',
    name: 'Sample architect three',
    category: 'Architect',
    waiting: 51,
    status: 'pending',
  },
];

/** P2 web kit gallery for visual QA. Local and test only (404 when deployed). */
export default function KitPage() {
  if (process.env.APP_ENV !== 'local' && process.env.APP_ENV !== 'test') notFound();
  const columns = [
    { key: 'name', label: 'Professional', render: (r: SampleCase) => r.name },
    { key: 'category', label: 'Category', render: (r: SampleCase) => r.category },
    {
      key: 'waiting',
      label: 'Waiting (h)',
      align: 'end' as const,
      sortable: true,
      render: (r: SampleCase) => r.waiting,
    },
    {
      key: 'status',
      label: 'Status',
      render: (r: SampleCase) =>
        r.status === 'pending' ? (
          <StatusPill tone="info" icon={Clock} label="Pending" />
        ) : (
          <StatusPill tone="warning" icon={CircleAlert} label="Needs more" />
        ),
    },
  ];
  return (
    <>
      <PageHeader
        eyebrow="Development only"
        title="Component kit"
        description="Every console kit part and state, for visual QA. Sample data."
        actions={<Button size="sm">Add category</Button>}
      />
      <div className={styles.stack}>
        <OfflineBannerView />
        <PageHeader
          eyebrow="Waiting on us / Verifications"
          title="Case page header with its rule"
          ruled
        />
        <FilterTabs
          label="Verification status"
          current="pending"
          tabs={[
            { href: '/kit', label: 'All', value: undefined, count: 17 },
            { href: '/kit?s=pending', label: 'Pending', value: 'pending', count: 12 },
            { href: '/kit?s=more', label: 'Needs more', value: 'more', count: 5 },
          ]}
        />
        <KitDemos />
        <PrimitivesKit />
        <section className={styles.row} aria-label="Avatars">
          <Avatar name="Priya Nair" size={24} />
          <Avatar name="Priya Nair" size={32} />
          <Avatar name="Priya Nair" size={40} />
          <Avatar name="Priya Nair" size={56} />
          <Avatar name="Priya Nair" size={96} />
          <Avatar name="Priya Nair" size={56} loading />
        </section>
        <section className={styles.list} aria-label="Skeletons">
          <Skeleton variant="text" />
          <Skeleton variant="avatar" />
          <Skeleton variant="row" />
          <Skeleton variant="pill" />
          <div className={styles.narrow}>
            <Skeleton variant="card" />
          </div>
        </section>
        <section className={styles.list} aria-label="Toasts">
          <ToastView text="Category published" />
          <ToastView text="Locality turned off" action="Undo" />
        </section>
        <section className={styles.row}>
          <Button>Verify professional</Button>
          <Button variant="secondary">Ask for more</Button>
          <Button
            variant="tertiary"
            icon={
              <ShieldCheck size={20} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
            }
          >
            See documents
          </Button>
          <Button disabled>Verify professional</Button>
          <Button loading>Saving</Button>
          <DialogDemo />
        </section>
        <section className={styles.list}>
          <Banner
            tone="info"
            title="24 hour target"
            message="Cases older than a day are shown first."
          />
          <Banner
            tone="warning"
            title="Needs more from the professional"
            message="Waiting for a clearer ID photo."
          />
          <Banner tone="danger" title="Rejected" message="Registration number not found." />
          <Banner tone="success" title="Verified" message="The profile is public." />
          <Banner tone="neutral" title="Draft saved" />
        </section>
        <DataTable
          caption="Verification queue (sample)"
          columns={columns}
          rows={SAMPLE}
          rowKey={(r) => r.id}
          rowHref={() => '/kit'}
          sort={{ key: 'waiting', dir: 'desc' }}
          sortHref={() => '/kit'}
          toolbar={
            <SearchField label="Search by name" placeholder="Search by name" action="/kit" />
          }
          resultCount="3 cases"
          empty={{ kind: 'cleared', title: 'Nothing waiting' }}
          pager={{ range: '1 to 3 of 3', nextHref: '/kit' }}
        />
        <DataTable
          caption="Loading"
          columns={columns}
          rows={[]}
          rowKey={(r) => r.id}
          rowHref={() => '/kit'}
          state="loading"
          empty={{ kind: 'cleared', title: '' }}
        />
        <DataTable
          caption="Empty"
          columns={columns}
          rows={[]}
          rowKey={(r) => r.id}
          rowHref={() => '/kit'}
          empty={{
            kind: 'cleared',
            title: 'Nothing waiting',
            line: 'New verification cases appear here.',
          }}
        />
        <DataTable
          caption="Filtered empty"
          columns={columns}
          rows={[]}
          rowKey={(r) => r.id}
          empty={noResults('/kit')}
        />
        <DataTable
          caption="Load failed"
          columns={columns}
          rows={[]}
          rowKey={(r) => r.id}
          state="error"
          empty={{ kind: 'cleared', title: '' }}
          error={loadFailed("We couldn't load this list.", '/kit')}
        />
        <VerificationKit />
        <OperationsKit />
        <PublicKit />
      </div>
    </>
  );
}
