'use client';

import { SharedPlanList } from '@tatva/contracts';
import { useCallback, useEffect, useState } from 'react';
import { memberFetch } from '@/lib/member-api';
import styles from '../studio.module.css';
import { ROLE_WORDS } from './share-copy';

export const SHARED_WITH_ME_COPY = {
  title: 'Shared with me',
  empty: 'Nobody has shared a plan with you yet.',
  from: (name: string) => `From ${name}`,
  open: 'Open',
  accept: 'Accept',
  decline: 'Decline',
  failed: 'Something went wrong. Try again.',
} as const;

/**
 * BF-140 with DS-059 item 10: plans other people shared with this member, open invitations first
 * answered here ("Accept" or "Decline"). Opening an accepted plan uses the account open path
 * (`/studio/plan?plan=<id>`).
 */
export function SharedWithMe() {
  const [list, setList] = useState<SharedPlanList | null>(null);
  const [error, setError] = useState(false);
  const load = useCallback(async () => {
    const r = await memberFetch('/plans/shared-with-me', SharedPlanList);
    if (r.ok) setList(r.data);
    else setError(r.status !== 404);
  }, []);
  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);
  const answer = async (memberId: string, accept: boolean) => {
    const r = await memberFetch(
      `/plan-invites/${memberId}/${accept ? 'accept' : 'decline'}`,
      SharedPlanList,
      { method: 'POST' },
    );
    if (r.ok) setList(r.data);
    else setError(true);
  };
  if (!list && !error) return null;
  return (
    <section className={styles.shareSection} aria-label={SHARED_WITH_ME_COPY.title}>
      <h2 className={styles.h3}>{SHARED_WITH_ME_COPY.title}</h2>
      {error ? (
        <p className={styles.notice} role="alert">
          {SHARED_WITH_ME_COPY.failed}
        </p>
      ) : null}
      {list && list.items.length === 0 ? (
        <p className={styles.muted}>{SHARED_WITH_ME_COPY.empty}</p>
      ) : null}
      <ul className={styles.shareList}>
        {list?.items.map((p) => (
          <li key={p.member_id} className={styles.shareRow}>
            <span>
              {p.title}. {p.owner_first_name ? SHARED_WITH_ME_COPY.from(p.owner_first_name) : null}.{' '}
              {ROLE_WORDS[p.role]}
            </span>
            {p.status === 'invited' ? (
              <>
                <button
                  type="button"
                  className={styles.btn}
                  onClick={() => void answer(p.member_id, true)}
                >
                  {SHARED_WITH_ME_COPY.accept}
                </button>
                <button
                  type="button"
                  className={styles.btnGhost}
                  onClick={() => void answer(p.member_id, false)}
                >
                  {SHARED_WITH_ME_COPY.decline}
                </button>
              </>
            ) : (
              <a className={styles.btn} href={`/studio/plan?plan=${p.plan_id}`}>
                {SHARED_WITH_ME_COPY.open}
              </a>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
