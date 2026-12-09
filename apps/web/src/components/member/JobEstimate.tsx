'use client';

import {
  Estimate,
  EstimateList,
  type EstimateStaleness,
  type EstimateSummary,
  type Project,
} from '@tatva/contracts';
import { useEffect, useState } from 'react';
import {
  dayText,
  ESTIMATE_COPY as C,
  firstVersion,
  planChangeLines,
  roomsOf,
  shownVersions,
  totalsOf,
} from '@/lib/job-estimate';
import { memberFetch } from '@/lib/member-api';
import { inr, quantityText, specText } from '@/lib/project-record-admin';
import styles from './estimate.module.css';
import spine from './spine.module.css';

type Load =
  | { kind: 'loading' }
  | { kind: 'failed' }
  | { kind: 'ready'; versions: EstimateSummary[]; estimate: Estimate | null };

/**
 * MVP-T28: the estimate on a job, read on the web as the phone's EstimateScreen shows it: the lines
 * grouped by room (quantity, rate, amount, spec), subtotal, GST and the total, the professional's
 * payment terms, the milestones of that version, and every earlier version. The decision itself
 * (accept or decline) stays in "Decisions waiting for you" above, on the same routes the phone calls.
 * `refresh` changes after a decision so the version's new status is read again.
 */
export function JobEstimate({
  project,
  planStale,
  refresh,
}: {
  project: Project;
  /** The plan staleness of the current version, read by the page (null when not read). */
  planStale: EstimateStaleness | null;
  refresh: number;
}) {
  const base = `/projects/${project.id}`;
  const [load, setLoad] = useState<Load>({ kind: 'loading' });
  const [picked, setPicked] = useState<number | null>(null);
  const current = project.current_estimate;
  const first = project.professional_name?.trim().split(/\s+/)[0] || 'The professional';

  useEffect(() => {
    let live = true;
    void (async () => {
      const list = await memberFetch(`${base}/estimates`, EstimateList);
      if (!live) return;
      if (!list.ok) {
        // No version yet answers as an empty list; anything else is a failed read.
        setLoad(current ? { kind: 'failed' } : { kind: 'ready', versions: [], estimate: null });
        return;
      }
      const versions = shownVersions(list.data.data);
      const v = picked ?? firstVersion(current, versions);
      if (v === null) {
        setLoad({ kind: 'ready', versions, estimate: null });
        return;
      }
      const e = await memberFetch(`${base}/estimates/${v}`, Estimate);
      if (!live) return;
      setLoad(e.ok ? { kind: 'ready', versions, estimate: e.data } : { kind: 'failed' });
    })();
    return () => {
      live = false;
    };
  }, [base, current, picked, refresh]);

  let body;
  if (load.kind === 'loading')
    body = (
      <p className={spine.muted} role="status">
        {C.loading}
      </p>
    );
  else if (load.kind === 'failed')
    body = (
      <p className={spine.muted} role="alert">
        {C.failed}
      </p>
    );
  else if (!load.estimate) body = <p className={spine.muted}>{C.none}</p>;
  else {
    const e = load.estimate;
    const isCurrent = current?.version === e.version;
    const stale = isCurrent && planStale?.stale ? planStale : null;
    const meta =
      e.status === 'accepted' && e.decided_at
        ? C.acceptedOn(e.version, dayText(e.decided_at))
        : `${C.version(e.version)}${e.sent_at ? `, ${C.sent(dayText(e.sent_at))}` : ''}`;
    body = (
      <div className={styles.estimate} data-testid="estimate" data-version={e.version}>
        {load.versions.length > 1 ? (
          <div role="group" aria-label={C.versions} className={spine.chips}>
            {load.versions.map((s) => (
              <button
                key={s.version}
                type="button"
                className={spine.chip}
                aria-pressed={s.version === e.version}
                onClick={() => setPicked(s.version)}
              >
                {C.version(s.version)}
                {s.version === current?.version ? `, ${C.current}` : ''}
              </button>
            ))}
          </div>
        ) : null}
        <p className={styles.meta}>
          <span>{meta}</span>
          <span className={styles.pill}>{C.status[e.status]}</span>
        </p>
        {e.status === 'declined' ? <p className={spine.muted}>{C.declinedBody(first)}</p> : null}
        {e.change_reason ? (
          <div className={styles.note}>
            <p className={styles.caption}>{C.changeReason(first)}</p>
            <p>{e.change_reason}</p>
          </div>
        ) : null}
        {stale ? (
          <div className={styles.warning} data-testid="plan-stale">
            <p className={styles.strong}>{C.planChangedTitle}</p>
            <ul className={styles.list}>
              {planChangeLines(stale).map((l) => (
                <li key={l} className={styles.caption}>
                  {l}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {roomsOf(e.lines).map((g, gi) => (
          <div key={g.room} className={styles.group}>
            <h3 id={`room-${gi}`} className={styles.room}>
              <span>{g.room}</span>
              <span className={styles.caption}>{C.lines(g.lines.length)}</span>
            </h3>
            <table className={styles.table} aria-labelledby={`room-${gi}`}>
              <thead>
                <tr>
                  <th scope="col">{C.item}</th>
                  <th scope="col" className={styles.end}>
                    {C.quantity}
                  </th>
                  <th scope="col" className={styles.end}>
                    {C.rate}
                  </th>
                  <th scope="col" className={styles.end}>
                    {C.amount}
                  </th>
                </tr>
              </thead>
              <tbody>
                {g.lines.map((l) => {
                  const spec = specText(l.spec);
                  return (
                    <tr key={l.line_key}>
                      <td>
                        <span className={styles.item}>{l.label}</span>
                        {spec ? <span className={styles.caption}>{spec}</span> : null}
                      </td>
                      <td className={styles.end}>{quantityText(l)}</td>
                      <td className={styles.end}>{inr(l.rate_paise)}</td>
                      <td className={styles.end}>{inr(l.amount_paise)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ))}
        <dl className={styles.totals} data-testid="totals">
          {totalsOf(e, first).map(([k, v], i, all) => (
            <div key={k} className={i === all.length - 1 ? styles.total : undefined}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
        <div className={styles.note} data-testid="terms">
          <p className={styles.caption}>{C.termsBy(project.professional_name ?? first)}</p>
          <p className={styles.pre}>{e.payment_terms.trim() ? e.payment_terms : C.termsNone}</p>
        </div>
        {e.milestones.length > 0 ? (
          <div className={styles.note}>
            <p className={styles.caption}>{C.milestones}</p>
            <ol className={styles.list}>
              {e.milestones.map((m) => (
                <li key={m.milestone_key}>
                  {C.milestoneLine(m.title, dayText(m.planned_date))}
                  {m.agreed_amount_paise !== null ? `, ${inr(m.agreed_amount_paise)}` : ''}
                  <span className={styles.caption}>{m.agreed_condition}</span>
                </li>
              ))}
            </ol>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <section id="estimate" className={spine.section} aria-labelledby="estimate-title">
      <h2 id="estimate-title" className="t-title-3">
        {C.heading}
      </h2>
      {body}
    </section>
  );
}
