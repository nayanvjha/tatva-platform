'use client';

import {
  type CreditBalance,
  type CreditLedgerEntry,
  INSUFFICIENT_CREDITS_WORDS,
  PAYMENTS_NOT_SET_UP,
} from '@tatva/contracts';
import { useCallback, useEffect, useState } from 'react';
import styles from '../plan-studio/studio.module.css';
import { readCredits, readLedger } from './credits-client';

/**
 * G-24: the member's credits: balance, what running designs hold, and the history (kind, amount,
 * date and the run). Credits are shown as credits, never as rupees (D-EC-0601). There is no way to
 * buy credits: payments are not set up (MVP-D-002).
 */
export const KIND_WORDS: Record<CreditLedgerEntry['kind'], string> = {
  grant: 'Given by Tatva',
  revoke: 'Taken back by Tatva',
  starter: 'Starter credits',
  charge: 'Used for a design',
  refund: 'Given back',
};

const when = (iso: string) =>
  new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

export function CreditsPage() {
  const [b, setB] = useState<CreditBalance | null | 'failed'>(null);
  const [rows, setRows] = useState<CreditLedgerEntry[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const more = useCallback(async (cursor?: string) => {
    const r = await readLedger(cursor);
    if (!r.ok) return;
    setRows((x) => (cursor ? [...x, ...r.data.data] : r.data.data));
    setNext(r.data.next_cursor);
  }, []);
  useEffect(() => {
    void readCredits().then((r) => setB(r.ok ? r.data : 'failed'));
    // more() changes state only after its first await, never synchronously.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void more();
  }, [more]);

  if (b === null)
    return (
      <main className={styles.accountPage}>
        <p className={styles.muted}>Loading</p>
      </main>
    );
  if (b === 'failed')
    return (
      <main className={styles.accountPage}>
        <h1 className={styles.display}>Credits</h1>
        <p>Your credits could not be loaded. Sign in and try again.</p>
        <a href="/sign-in?next=/account/credits">Sign in</a>
      </main>
    );
  return (
    <main className={styles.accountPage} data-testid="credits-page">
      <h1 className={styles.display}>Credits</h1>
      {!b.enabled ? (
        <p className={styles.muted}>Designs do not use credits at the moment.</p>
      ) : null}
      <p data-testid="credits-balance">
        {`You have ${b.available} ${b.available === 1 ? 'credit' : 'credits'} to use.`}
        {b.held > 0 ? ` ${b.held} more are held for designs still being made.` : ''}
      </p>
      {b.enabled && b.available <= 0 ? <p>{INSUFFICIENT_CREDITS_WORDS}</p> : null}
      <p className={styles.muted}>{PAYMENTS_NOT_SET_UP}</p>
      <h2>History</h2>
      {rows.length === 0 ? <p className={styles.muted}>Nothing yet.</p> : null}
      <ul className={styles.list} aria-label="Credit history">
        {rows.map((r) => (
          <li key={r.id} className={styles.row}>
            <span>{KIND_WORDS[r.kind]}</span>
            <strong>{r.amount > 0 ? `+${r.amount}` : String(r.amount)}</strong>
            <span className={styles.muted}>{when(r.created_at)}</span>
          </li>
        ))}
      </ul>
      {next ? (
        <button type="button" className={styles.btn} onClick={() => void more(next)}>
          Show more
        </button>
      ) : null}
    </main>
  );
}
