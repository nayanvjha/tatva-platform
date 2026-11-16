'use client';

import type { PlanReviewSummary, SiteVisitSummary } from '@tatva/contracts';
import { REVIEW_COPY } from '@tatva/design';
import { useEffect, useState } from 'react';
import { memberFetch } from '@/lib/member-api';
import { SiteVisitSummary as SiteVisitSummarySchema } from '@tatva/contracts';
import styles from '../studio.module.css';
import { siteVisits } from './review-client';

/**
 * DS-055 item 10 (BF-141): the owner's site visit view under the Status tab. "Ask {first name} to
 * visit" for the professional whose review counts now (SD-10 A), and per submitted visit the
 * differences table (drawn, measured, difference, photos), largest difference first, with "Show on
 * plan". Nothing outside tolerance is changed; the owner edits the plan and asks again. While
 * `features.plan_site_visit` is off the server answers 404 and this says so.
 */
export function SitePanel({
  planId,
  reviews,
  currentVersion,
  onShowOnPlan,
}: {
  planId: string;
  currentVersion: number | null;
  reviews: readonly PlanReviewSummary[];
  onShowOnPlan: (ids: string[]) => void;
}) {
  const [visits, setVisits] = useState<readonly SiteVisitSummary[] | null>(null);
  const [off, setOff] = useState(false);
  const [said, setSaid] = useState('');
  const [tick, setTick] = useState(0);
  useEffect(() => {
    let live = true;
    void siteVisits(planId).then((r) => {
      if (!live) return;
      setOff(!r.ok && r.status === 404);
      setVisits(r.ok ? r.data.items : []);
    });
    return () => {
      live = false;
    };
  }, [planId, tick]);
  const counting = reviews.find((r) => r.status === 'submitted' && r.counts_now);
  const ask = async (r: PlanReviewSummary) => {
    if (!r.reviewer_professional_id || !currentVersion) return;
    const res = await memberFetch(`/plans/${planId}/site-visits`, SiteVisitSummarySchema, {
      method: 'POST',
      body: { professional_id: r.reviewer_professional_id, version: currentVersion },
      headers: { 'Idempotency-Key': crypto.randomUUID() },
    });
    setSaid(
      res.ok
        ? REVIEW_COPY.sent(r.reviewer_first_name)
        : res.status === 404
          ? REVIEW_COPY.siteVisitsOff
          : REVIEW_COPY.sendFailed,
    );
  };
  if (off) return <p className={styles.muted}>{REVIEW_COPY.siteVisitsOff}</p>;
  return (
    <section aria-label="Site visit" className={styles.reviewLine}>
      <p>
        <strong>Site visit</strong>
      </p>
      {counting && !visits?.some((v) => v.status === 'requested' || v.status === 'in_progress') ? (
        <p className={styles.muted}>
          {counting.reviewer_first_name} reviewed this version and can measure it on site.{' '}
          <button
            type="button"
            className={styles.linkBtn}
            onClick={() => void ask(counting).then(() => setTick((t) => t + 1))}
          >
            Ask {counting.reviewer_first_name} to visit
          </button>
        </p>
      ) : null}
      {visits?.map((v) => (
        <div key={v.id}>
          <p>
            {v.visitor_name}:{' '}
            {v.status === 'submitted'
              ? `measured ${v.measured_count} of ${v.wall_count} walls`
              : v.status}
          </p>
          {v.differences.length ? (
            <table className={styles.reportTable}>
              <thead>
                <tr>
                  <th scope="col">Wall</th>
                  <th scope="col">Drawn (mm)</th>
                  <th scope="col">Measured (mm)</th>
                  <th scope="col">Difference (mm)</th>
                  <th scope="col">Photos</th>
                </tr>
              </thead>
              <tbody>
                {v.differences.map((d) => (
                  <tr key={d.wall_id}>
                    <th scope="row">
                      <button
                        type="button"
                        className={styles.linkBtn}
                        aria-label={`Show wall ${d.wall_id} on the plan`}
                        onClick={() => onShowOnPlan([d.wall_id])}
                      >
                        {d.wall_id}
                      </button>
                    </th>
                    <td>{d.drawn_mm}</td>
                    <td>{d.measured_mm}</td>
                    <td>
                      {d.difference_mm}
                      {d.within_tolerance ? '' : ' (outside the tolerance)'}
                    </td>
                    <td>{d.photos}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : null}
        </div>
      ))}
      <p role="status">{said}</p>
    </section>
  );
}
