'use client';

import { RULE_SET_COPY, type RuleSetInUse, ruleSetsPhoneLine } from '@tatva/design';
import { useId, useState } from 'react';
import styles from './studio.module.css';

/**
 * BF-121 (D-BF-1213, REVIEW): "Rules used for these checks", at the top of the checks list. Each
 * rule book the checks used, in plain words: the plot limits (national guidance, a city's own
 * rules, or the person's numbers from plot setup) and the room sizes (Haryana Building Code 2017
 * for every city until Tatva has checked rules for theirs), with whether the source was checked
 * and when it is due a re-read. On a phone it folds to one line with "Show details". A region
 * with a heading; every value is the rule data's own.
 */
export function RuleSetCard({ sets }: { sets: readonly RuleSetInUse[] | null | undefined }) {
  const headingId = useId();
  const detailsId = useId();
  const [open, setOpen] = useState(false);
  if (!sets?.length)
    return (
      <section
        className={styles.ruleSetCard}
        aria-labelledby={headingId}
        data-testid="rule-set-card"
      >
        <h3 id={headingId} className={styles.h3}>
          {RULE_SET_COPY.title}
        </h3>
        <p className={styles.muted}>{RULE_SET_COPY.no_plan}</p>
      </section>
    );
  return (
    <section className={styles.ruleSetCard} aria-labelledby={headingId} data-testid="rule-set-card">
      <h3 id={headingId} className={styles.h3}>
        {RULE_SET_COPY.title}
      </h3>
      <div className={styles.ruleSetPhone}>
        <span>{ruleSetsPhoneLine(sets)}</span>
        <button
          type="button"
          className={styles.linkBtn}
          aria-expanded={open}
          aria-controls={detailsId}
          onClick={() => setOpen((o) => !o)}
        >
          {open ? RULE_SET_COPY.hide_details : RULE_SET_COPY.show_details}
        </button>
      </div>
      <ul id={detailsId} className={styles.ruleSetList} data-open={open ? 'true' : 'false'}>
        {sets.map((s) => (
          <li key={s.key} data-kind={s.kind} data-testid="rule-set-line">
            <span>{s.line}</span>
            {s.kind === 'your_numbers' ? null : (
              <span className={styles.findingVerified}>
                {s.verified ? RULE_SET_COPY.verified : RULE_SET_COPY.not_verified}
              </span>
            )}
            {s.due ? <span className={styles.ruleSetDue}>{RULE_SET_COPY.due}</span> : null}
            {s.note && s.note !== s.line && !s.line.endsWith(s.note) ? (
              <span className={styles.caption}>{s.note}</span>
            ) : null}
          </li>
        ))}
      </ul>
    </section>
  );
}
