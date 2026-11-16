import type { Metadata } from 'next';
import Link from 'next/link';
import { PageHeader } from '@/components/admin/PageHeader';
import { requireStaff } from '@/lib/admin-session';
import { RATE_CARDS_PATH } from '@/lib/rate-card-model';
import { RateCardForm } from './RateCardForm';

export const metadata: Metadata = { title: 'Enter a rate card' };

/**
 * DS-058 item 5 (BF-131): enter a draft rate card from a dated public works schedule. The items
 * are a CSV pasted or chosen here (read in the browser, sent as text). Nothing a member sees
 * changes until a second staff member publishes the card and the display switch is on.
 */
export default async function NewRateCardPage() {
  const me = await requireStaff();
  return (
    <>
      <PageHeader
        eyebrow="Platform / Studio / Rate cards"
        title="Enter a rate card"
        description={<Link href={RATE_CARDS_PATH}>Back to rate cards</Link>}
      />
      <RateCardForm canAct={me.role !== 'support'} />
    </>
  );
}
