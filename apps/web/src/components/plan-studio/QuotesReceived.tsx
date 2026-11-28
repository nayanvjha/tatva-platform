'use client';

import type { PlanQuoteLink } from '@tatva/contracts';
import { rupees, shortDate, todayInIndia } from '@tatva/design';
import { useId } from 'react';
import type { QuotesState } from '@/lib/plan-quotes';
import styles from './studio.module.css';

/**
 * EC-016 (D-EC-1603, spec EC-C-04 on the web): "Quotations received", a section of its own under
 * the estimate view. A quotation is a professional's own document: its figures are shown as sent,
 * labelled "Supplier quotation" with who sent it and when it was linked, and are never added to,
 * mixed with or compared against the indicative estimate (spec 12.9 rule 2, label table 2.6).
 * Every state has its own words; this file writes no figure that is not in the quotation.
 */
export const QUOTES_COPY = Object.freeze({
  heading: 'Quotations received',
  label: 'Supplier quotation',
  apart:
    'Quotations are shown apart from the indicative estimate. Tatva never adds them to it or changes their figures.',
  local: 'Save this design to your account to see quotations professionals send you for it.',
  loading: 'Loading quotations.',
  off: 'Quotations on designs are not set up yet.',
  signed_out: 'Sign in to see quotations sent to you for this design.',
  error: 'Quotations could not be loaded.',
  retry: 'Try again',
  empty: 'No quotations linked to this design yet. Ask your architect or contractor for one.',
  made_with_ai: 'Made with Tatva AI',
  accepted: 'You accepted this quotation',
  superseded: 'A newer quotation replaced this one',
  removed: 'The professional removed this document',
  newer: 'A newer version of this quote was sent',
  figures_removed: 'The professional removed the figures from this copy',
  not_contract:
    'Accepting a quotation is your note of agreement. It is not a contract and moves no money.',
});

/** "Total as quoted: ₹a." from the quotation's own totals; null with no priced line or no figures. */
export function quotedTotalLine(
  q: Pick<PlanQuoteLink, 'totals' | 'figures_removed'>,
): string | null {
  if (q.figures_removed || q.totals.priced_lines === 0) return null;
  return `Total as quoted: ${rupees(q.totals.total_paise)}.`;
}

/** "{p} priced lines, {u} without a price, {t} to be confirmed." Zero parts are left out. */
export function quotedLinesLine(q: Pick<PlanQuoteLink, 'totals'>): string {
  const t = q.totals;
  const parts = [
    t.priced_lines ? `${t.priced_lines} priced ${t.priced_lines === 1 ? 'line' : 'lines'}` : null,
    t.unpriced_lines ? `${t.unpriced_lines} without a price` : null,
    t.to_be_confirmed_lines ? `${t.to_be_confirmed_lines} to be confirmed` : null,
  ].filter((p): p is string => p !== null);
  return parts.length ? `${parts.join(', ')}.` : 'No lines.';
}

function Quote({ q }: { q: PlanQuoteLink }) {
  const total = quotedTotalLine(q);
  const linked = shortDate(todayInIndia(new Date(q.linked_at)));
  return (
    <li className={styles.estimateItem} data-testid="quote-item">
      <span className={styles.estimateItemHead}>
        <span>{q.title}</span>
        <span className={styles.badge}>{QUOTES_COPY.label}</span>
      </span>
      <span className={styles.caption}>
        {`Quoted by ${q.professional_name}. For plan version ${q.plan_version}. Linked ${linked}.`}
      </span>
      {total ? <span data-testid="quote-total">{total}</span> : null}
      <span className={styles.caption}>{quotedLinesLine(q)}</span>
      {q.made_with_ai ? <span className={styles.badge}>{QUOTES_COPY.made_with_ai}</span> : null}
      {q.status === 'accepted' ? (
        <span className={styles.badgeOk}>{QUOTES_COPY.accepted}</span>
      ) : null}
      {q.status === 'superseded' ? (
        <span className={styles.caption}>{QUOTES_COPY.superseded}</span>
      ) : null}
      {q.figures_removed ? (
        <span className={styles.caption}>{QUOTES_COPY.figures_removed}</span>
      ) : null}
      {q.document_removed ? <span className={styles.caption}>{QUOTES_COPY.removed}</span> : null}
      {q.newer_document_id ? <span className={styles.caption}>{QUOTES_COPY.newer}</span> : null}
    </li>
  );
}

export function QuotesReceived({ quotes, onRetry }: { quotes: QuotesState; onRetry?: () => void }) {
  const id = useId();
  const status = (text: string) => (
    <p className={styles.muted} role="status" data-testid={`quotes-${quotes.state}`}>
      {text}
    </p>
  );
  let body;
  switch (quotes.state) {
    case 'local':
      body = status(QUOTES_COPY.local);
      break;
    case 'loading':
      body = status(QUOTES_COPY.loading);
      break;
    case 'off':
      body = status(QUOTES_COPY.off);
      break;
    case 'signed_out':
      body = status(QUOTES_COPY.signed_out);
      break;
    case 'error':
      body = (
        <div className={styles.row}>
          <p className={styles.muted} role="alert" data-testid="quotes-error">
            {QUOTES_COPY.error}
          </p>
          {onRetry ? (
            <button type="button" className={styles.btnGhost} onClick={onRetry}>
              {QUOTES_COPY.retry}
            </button>
          ) : null}
        </div>
      );
      break;
    case 'ready':
      body =
        quotes.quotes.length === 0 ? (
          status(QUOTES_COPY.empty)
        ) : (
          <>
            <ul className={styles.estimateList} aria-label={QUOTES_COPY.heading}>
              {quotes.quotes.map((q) => (
                <Quote key={q.id} q={q} />
              ))}
            </ul>
            <p className={styles.caption}>{QUOTES_COPY.not_contract}</p>
          </>
        );
      break;
  }
  return (
    <section
      className={styles.estimateSection}
      aria-labelledby={`${id}-quotes`}
      data-testid="quotes-received"
    >
      <h3 id={`${id}-quotes`} className={styles.h3}>
        {QUOTES_COPY.heading}
      </h3>
      <p className={styles.caption}>{QUOTES_COPY.apart}</p>
      {body}
    </section>
  );
}
