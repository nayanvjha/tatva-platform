import { AdminRateCardList, type AdminRateCard } from '@tatva/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { PageHeader } from '@/components/admin/PageHeader';
import { DataTable, loadFailed, type Column } from '@/components/ui/DataTable';
import { adminGet } from '@/lib/admin-api';
import { shortDate } from '@/lib/admin-list';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import {
  RATE_CARD_COPY,
  RATE_CARD_NEW_PATH,
  RATE_CARDS_PATH,
  rateCardPath,
  STATUS_LABEL,
} from '@/lib/rate-card-model';

export const metadata: Metadata = { title: 'Rate cards' };

type Row = AdminRateCardList['data'][number];

/**
 * DS-058 item 5 (BF-131): the rate cards, draft, published and withdrawn, with source, city,
 * edition, effective date, items and the review date. Every staff role reads; Operations and
 * Super admins enter, and a second staff member publishes (D-DS-329).
 */
export default async function RateCardsPage() {
  const me = await requireStaff();
  const res = await adminGet('/studio/rate-cards', AdminRateCardList);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  const rows: Row[] = res.ok ? res.data.data : [];
  const columns: Column<Row>[] = [
    {
      key: 'title',
      label: 'Card',
      wrap: true,
      render: (c) => <Link href={rateCardPath(c.id)}>{c.title}</Link>,
    },
    { key: 'source', label: 'Source', wrap: true, render: (c) => `${c.source_name}, ${c.edition}` },
    { key: 'city', label: 'City', render: (c) => c.city_name },
    { key: 'from', label: 'Rates from', render: (c) => shortDate(c.effective_date) },
    { key: 'items', label: 'Items', align: 'end', render: (c) => c.item_count },
    {
      key: 'status',
      label: 'Status',
      wrap: true,
      render: (c: Pick<AdminRateCard, 'status' | 'due_for_review'>) =>
        c.due_for_review && c.status === 'published'
          ? `${STATUS_LABEL[c.status]}. ${RATE_CARD_COPY.stale}`
          : STATUS_LABEL[c.status],
    },
  ];
  return (
    <>
      <PageHeader
        eyebrow="Platform / Studio"
        title={RATE_CARD_COPY.title}
        description={
          <>
            {me.role === 'support' ? null : (
              <>
                <Link href={RATE_CARD_NEW_PATH}>{RATE_CARD_COPY.enter}</Link>
                {'. '}
              </>
            )}
            {RATE_CARD_COPY.members}
          </>
        }
      />
      <DataTable
        caption="Rate cards"
        columns={columns}
        rows={rows}
        rowKey={(c) => c.id}
        state={res.ok ? 'ready' : 'error'}
        resultCount={res.ok ? `${rows.length} ${rows.length === 1 ? 'card' : 'cards'}` : null}
        empty={{
          kind: 'filtered',
          title: 'No rate cards yet.',
          line: 'Enter a card from the rate source the founder chose (SD-12).',
        }}
        error={loadFailed("We couldn't load the rate cards.", RATE_CARDS_PATH)}
      />
    </>
  );
}
