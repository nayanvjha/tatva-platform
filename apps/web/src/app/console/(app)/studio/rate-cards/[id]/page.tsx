import { AdminRateCard, type RateCardItem } from '@tatva/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import styles from '../../catalogue/catalogue.module.css';
import { PageHeader } from '@/components/admin/PageHeader';
import { shortDate } from '@/lib/admin-list';
import { adminGet } from '@/lib/admin-api';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import {
  cardLine,
  itemBudget,
  itemRange,
  itemTrade,
  publishBlock,
  RATE_CARD_COPY,
  RATE_CARDS_PATH,
  STATUS_LABEL,
} from '@/lib/rate-card-model';
import { RateCardAction } from './RateCardActions';

export const metadata: Metadata = { title: 'Rate card' };

/**
 * DS-058 (BF-131): one rate card with its items (staff see the rates), who entered and who
 * published it, and Publish (a second staff member) or Withdraw, each with a reason.
 */
export default async function RateCardPage({ params }: { params: Promise<{ id: string }> }) {
  const me = await requireStaff();
  const { id } = await params;
  const res = await adminGet(`/studio/rate-cards/${encodeURIComponent(id)}`, AdminRateCard);
  if (!res.ok) {
    if (res.status === 401) await signInAgain(res.ended ?? null);
    notFound();
  }
  const c = res.data;
  const block = publishBlock(c, me);
  return (
    <>
      <PageHeader
        eyebrow="Platform / Studio / Rate cards"
        title={c.title}
        description={<Link href={RATE_CARDS_PATH}>Back to rate cards</Link>}
      />
      <dl className={styles.form}>
        {[
          ['Status', STATUS_LABEL[c.status]],
          ['Source', `${cardLine(c)} (${c.edition})`],
          ['Source link', c.source_url],
          ['Read by staff on', shortDate(c.retrieved_on)],
          ['Check again by', shortDate(c.review_by)],
          ['Band method', c.band_method],
          ['Licence and permission', c.licence_note],
          ['Entered by', c.entered_by],
          ['Published by', c.published_by ?? 'Not yet'],
        ].map(([k, v]) => (
          <div key={k}>
            <dt className={styles.help}>{k}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      {c.due_for_review ? <p role="note">{RATE_CARD_COPY.stale}</p> : null}
      <p className={styles.help}>{RATE_CARD_COPY.members}</p>
      <div className={styles.actions}>
        {c.status === 'draft' ? (
          block ? (
            <p>{block}</p>
          ) : (
            <RateCardAction id={c.id} title={c.title} action="publish" />
          )
        ) : null}
        {c.status === 'published' && me.role !== 'support' ? (
          <RateCardAction id={c.id} title={c.title} action="withdraw" />
        ) : null}
      </div>
      <table className={styles.table} aria-label="Items">
        <thead>
          <tr>
            <th scope="col">Code</th>
            <th scope="col">Trade</th>
            <th scope="col">Item</th>
            <th scope="col">Budget</th>
            <th scope="col">Rate range</th>
          </tr>
        </thead>
        <tbody>
          {c.items.map((i: RateCardItem) => (
            <tr key={i.item_code}>
              <td>{i.item_code}</td>
              <td>{itemTrade(i)}</td>
              <td>{i.description}</td>
              <td>{itemBudget(i)}</td>
              <td>{itemRange(i)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}
