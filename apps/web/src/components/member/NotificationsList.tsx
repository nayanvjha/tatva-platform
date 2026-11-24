'use client';

import { NotificationList } from '@tatva/contracts';
import { EmptyState } from '@tatva/ui-web/states/EmptyState';
import { useEffect, useState } from 'react';
import { memberFetch } from '@/lib/member-api';
import { signInFor } from '@/lib/member-shell';
import styles from './member-pages.module.css';

type State =
  | { kind: 'loading' }
  | { kind: 'ready'; list: NotificationList }
  | { kind: 'failed' };

/**
 * G-03 task 7: the member's notices, newest first. A notice whose deep link is a phone screen only
 * shows its words; the web opens only links that start with `/` and are pages on this site.
 */
export function NotificationsList() {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    void memberFetch('/notifications?limit=50', NotificationList).then((r) => {
      if (!live) return;
      if (r.ok) return setState({ kind: 'ready', list: r.data });
      if (r.status === 401) return window.location.assign(signInFor('/notifications'));
      setState({ kind: 'failed' });
    });
    return () => {
      live = false;
    };
  }, [tick]);
  if (state.kind === 'loading')
    return (
      <p role="status" className={styles.muted}>
        Loading
      </p>
    );
  if (state.kind === 'failed')
    return (
      <div role="alert" className={styles.stack}>
        <p>Something went wrong on our side.</p>
        <button type="button" onClick={() => setTick((n) => n + 1)}>
          Try again
        </button>
      </div>
    );
  const items = state.list.data;
  return (
    <section className={styles.stack} aria-labelledby="ntf-title">
      <h1 id="ntf-title" className="t-title-1">
        Notifications
      </h1>
      {items.length === 0 ? (
        <EmptyState icon="notifications" title="Nothing new">
          Messages, reviews and updates on your projects will show here.
        </EmptyState>
      ) : (
        <ul className={styles.list}>
          {items.map((n) => (
            <li key={n.id} className={`${styles.item} ${n.read_at ? '' : styles.unread}`}>
              <span>{n.title}</span>
              {n.body ? <span className={styles.muted}>{n.body}</span> : null}
              {n.stale ? <span className={styles.muted}>This is no longer available.</span> : null}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
