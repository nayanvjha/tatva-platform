'use client';

import { AdminAuditPage, type AdminAuditQuery } from '@tatva/contracts';
import { useState } from 'react';
import styles from '../console.module.css';
import { AdminApiError, adminRead } from '@/lib/admin-client';

/**
 * G-25: the audit log, super admin only, read only. Every search needs a reason; the API writes its
 * own `audit.query` row with it (as the CLI does). Pages go back by row number.
 */
export function AuditSearch() {
  const [reason, setReason] = useState('');
  const [f, setF] = useState<Partial<AdminAuditQuery>>({});
  const [page, setPage] = useState<AdminAuditPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const search = async (cursor?: string) => {
    setError(null);
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...f, ...(cursor ? { cursor } : {}) }))
      if (v) q.set(k, String(v));
    try {
      const res = await adminRead(`/audit?${q.toString()}`, AdminAuditPage, {
        actionReason: reason.trim(),
      });
      setPage((p) =>
        cursor && p ? { data: [...p.data, ...res.data], next_cursor: res.next_cursor } : res,
      );
    } catch (e) {
      setError(
        e instanceof AdminApiError && e.code === 'VALIDATION_FAILED'
          ? 'Check the filters: ids are long codes and dates are YYYY-MM-DD.'
          : 'The audit log could not be read. Try again.',
      );
    }
  };
  const field = (key: keyof AdminAuditQuery, label: string, placeholder: string) => (
    <label>
      <span>{label}</span>
      <input
        value={f[key] ?? ''}
        placeholder={placeholder}
        onChange={(e) => setF({ ...f, [key]: e.target.value.trim() || undefined })}
      />
    </label>
  );
  return (
    <div data-testid="audit-search">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void search();
        }}
      >
        <label>
          <span>Why are you reading the audit log?</span>
          <input
            required
            minLength={3}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </label>
        {field('action', 'Action', 'credits.grant')}
        {field('actor_id', 'Staff or member id', '')}
        {field('entity_id', 'Object id', '')}
        {field('from', 'From', '2026-11-01')}
        {field('to', 'To', '2026-11-30')}
        <button type="submit" disabled={reason.trim().length < 3}>
          Search
        </button>
      </form>
      {error ? <p role="alert">{error}</p> : null}
      {page ? (
        <table className={styles.table}>
          <caption className={styles.srOnly}>Audit rows, newest first</caption>
          <thead>
            <tr>
              <th scope="col">When</th>
              <th scope="col">Who</th>
              <th scope="col">Action</th>
              <th scope="col">Object</th>
              <th scope="col">Reason</th>
            </tr>
          </thead>
          <tbody>
            {page.data.length === 0 ? (
              <tr>
                <td colSpan={5}>No rows match.</td>
              </tr>
            ) : null}
            {page.data.map((r) => (
              <tr key={r.id}>
                <td>{new Date(r.created_at).toLocaleString('en-IN')}</td>
                <td>{`${r.actor_type}${r.actor_id ? ` ${r.actor_id.slice(0, 8)}` : ''}`}</td>
                <td>{r.action}</td>
                <td>{`${r.entity_type}${r.entity_id ? ` ${r.entity_id.slice(0, 8)}` : ''}`}</td>
                <td>{r.reason ?? ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
      {page?.next_cursor ? (
        <button type="button" onClick={() => void search(page.next_cursor!)}>
          Older rows
        </button>
      ) : null}
    </div>
  );
}
