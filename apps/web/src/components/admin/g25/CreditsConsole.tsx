'use client';

import { CreditBalance, type CreditLedgerPage, CreditPrice } from '@tatva/contracts';
import { useState } from 'react';
import { z } from 'zod';
import styles from '../console.module.css';
import { AdminApiError, adminRead, adminSend } from '@/lib/admin-client';

const PersonCredits = z.object({ balance: CreditBalance, ledger: z.custom<CreditLedgerPage>() });

/**
 * G-25 (People and money): credit prices (super admin edits with a reason; ops reads) and one
 * person's credits after an access reason (audited `credits.view`), with the grant form for super
 * admins (C1 reason, one key per press, audited `credits.grant` or `credits.revoke`). Credits only,
 * never rupees for members; no payments (MVP-D-002).
 */
export function CreditsConsole({
  prices,
  superAdmin,
}: {
  prices: CreditPrice[];
  superAdmin: boolean;
}) {
  const [rows, setRows] = useState(prices);
  const [userId, setUserId] = useState('');
  const [why, setWhy] = useState('');
  const [person, setPerson] = useState<z.infer<typeof PersonCredits> | null>(null);
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [msg, setMsg] = useState<string | null>(null);

  const load = async () => {
    setMsg(null);
    try {
      setPerson(
        await adminRead(`/credits/${encodeURIComponent(userId.trim())}`, PersonCredits, {
          accessReason: why.trim(),
        }),
      );
    } catch (e) {
      setMsg(
        e instanceof AdminApiError && e.code === 'NOT_FOUND'
          ? 'No member has that id.'
          : 'Their credits could not be loaded.',
      );
    }
  };
  const grant = async () => {
    const n = Number(amount);
    if (!Number.isInteger(n) || n === 0)
      return setMsg('Give a whole number of credits, minus to take back.');
    try {
      const b = await adminSend(
        'POST',
        `/credits/${encodeURIComponent(userId.trim())}/grants`,
        { amount: n, reason: note.trim() },
        CreditBalance,
        note.trim(),
        {
          idempotencyKey: crypto.randomUUID(),
        },
      );
      setMsg(`Done. They now have ${b.balance} credits.`);
      setAmount('');
      void load();
    } catch (e) {
      setMsg(
        e instanceof AdminApiError && e.code === 'CREDITS_BELOW_ZERO'
          ? 'That would take them below zero.'
          : 'That did not go through.',
      );
    }
  };
  const savePrice = async (p: CreditPrice, credits: number) => {
    const reason = window.prompt(`Why change the price of ${p.capability} to ${credits}?`);
    if (!reason || reason.trim().length < 3) return;
    try {
      const next = await adminSend(
        'PUT',
        `/credits/prices/${p.capability}`,
        { credits, provisional: true, basis: `Set by staff: ${reason.trim()}`.slice(0, 500) },
        CreditPrice,
        reason.trim(),
      );
      setRows(rows.map((r) => (r.capability === next.capability ? next : r)));
    } catch {
      setMsg('The price could not be saved.');
    }
  };

  return (
    <div data-testid="credits-console">
      <h2>Prices</h2>
      <table className={styles.table}>
        <caption className={styles.srOnly}>Credit price per capability</caption>
        <thead>
          <tr>
            <th scope="col">Capability</th>
            <th scope="col">Credits</th>
            <th scope="col">State</th>
            <th scope="col">Basis</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((p) => (
            <tr key={p.capability}>
              <th scope="row">{p.capability}</th>
              <td>
                {superAdmin ? (
                  <input
                    type="number"
                    min={0}
                    max={10000}
                    defaultValue={p.credits}
                    aria-label={`Credits for ${p.capability}`}
                    onBlur={(e) => {
                      const v = Number(e.target.value);
                      if (Number.isInteger(v) && v !== p.credits) void savePrice(p, v);
                    }}
                  />
                ) : (
                  p.credits
                )}
              </td>
              <td>{p.provisional ? 'Provisional' : 'Set from live runs'}</td>
              <td>{p.basis}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h2>A member&apos;s credits</h2>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void load();
        }}
      >
        <label>
          <span>Member id</span>
          <input value={userId} onChange={(e) => setUserId(e.target.value)} required />
        </label>
        <label>
          <span>Why do you need to see this?</span>
          <input value={why} onChange={(e) => setWhy(e.target.value)} required minLength={3} />
        </label>
        <button type="submit">Show credits</button>
      </form>
      {person ? (
        <section aria-label="Member credits">
          <p>{`Balance ${person.balance.balance}; held by running designs ${person.balance.held}; available ${person.balance.available}.`}</p>
          <ul>
            {person.ledger.data.map((r) => (
              <li
                key={r.id}
              >{`${new Date(r.created_at).toLocaleDateString('en-IN')}: ${r.kind} ${r.amount > 0 ? '+' : ''}${r.amount} (now ${r.balance_after})${r.reason ? `, ${r.reason}` : ''}`}</li>
            ))}
          </ul>
          {superAdmin ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void grant();
              }}
            >
              <label>
                <span>Credits to give (minus to take back)</span>
                <input
                  type="number"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value)}
                  required
                />
              </label>
              <label>
                <span>Reason (kept in the audit log)</span>
                <input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  required
                  minLength={3}
                  maxLength={500}
                />
              </label>
              <button type="submit">Save</button>
            </form>
          ) : null}
        </section>
      ) : null}
      {msg ? <p role="status">{msg}</p> : null}
      <p>Payments are not set up yet, so credits can only be given by Tatva.</p>
    </div>
  );
}
