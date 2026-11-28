'use client';

import type { PlanExplanation, PlanFinding } from '@tatva/contracts';
import {
  basisBadge,
  displaySource,
  EXPLAIN_ADVICE_NOTE,
  PLAIN_RULE_NAME,
  planRuleEntry,
} from '@tatva/design';
import { useId, useState } from 'react';
import styles from './studio.module.css';

/**
 * DS-046 "Why?" (section 7, D-DS-271). A text button that opens a small panel with the
 * explanation, the rule it cites (id and title), the source line and a basis badge, the reader
 * line and the advice note. The explanation is worked out in the browser from the rule catalogue
 * (pure `explainFinding` and `explainVariant`), so it works with every AI switch off and with no
 * member session. The source line always comes from the catalogue, or for site screening from the
 * finding the engine raised, never from a model.
 */

export const READER_LINE = {
  rules: "From Tatva's rule table",
  model: "Worded by a Tatva AI model from Tatva's rule table",
} as const;

export function WhyPanel({
  explanation,
  findings,
  label,
  hideRuleId = false,
}: {
  explanation: PlanExplanation;
  /** The findings behind the citations (the one explained, or a layout's). */
  findings: readonly PlanFinding[];
  label: string;
  /** BF-120: Simple mode names the rule in plain words, without its id. */
  hideRuleId?: boolean;
}) {
  return (
    <div className={styles.whyPanel} role="region" aria-label={label}>
      <p className={styles.bubbleText}>{explanation.text}</p>
      {explanation.citations.map((c) => {
        const entry = planRuleEntry(c.rule_id);
        if (!entry) return null;
        const finding = findings.find((f) => f.rule_id === c.rule_id) ?? null;
        const source = displaySource(entry, finding);
        return (
          <dl key={c.rule_id} className={styles.whyRule}>
            <dt>Rule</dt>
            <dd>
              {hideRuleId
                ? (PLAIN_RULE_NAME[entry.id] ?? entry.title)
                : `${entry.id}: ${entry.title}`}
            </dd>
            <dt>Source</dt>
            <dd>
              <span className={styles.badge}>{basisBadge(entry, finding)}</span>{' '}
              {source ?? 'No source: this is a geometry check on your drawing.'}
            </dd>
          </dl>
        );
      })}
      <p className={styles.readerNote}>{READER_LINE[explanation.reader]}</p>
      <p className={styles.caption}>{EXPLAIN_ADVICE_NOTE}</p>
    </div>
  );
}

/** The "Why?" text button and its panel, opened and closed in place. */
export function WhyButton({
  explain,
  findings,
  ariaLabel,
  hideRuleId = false,
}: {
  /** Worked out only when opened. */
  explain: () => PlanExplanation;
  findings: readonly PlanFinding[];
  /** "Why is Kitchen flagged? Rule RM-02". */
  ariaLabel: string;
  /** BF-120: no rule id in the panel (Simple mode). */
  hideRuleId?: boolean;
}) {
  const [open, setOpen] = useState<PlanExplanation | null>(null);
  const id = useId();
  return (
    <div className={styles.whyWrap}>
      <button
        type="button"
        className={styles.linkBtn}
        aria-label={ariaLabel}
        aria-expanded={open !== null}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen((o) => (o ? null : explain()))}
      >
        Why?
      </button>
      {open ? (
        <div id={id}>
          <WhyPanel
            explanation={open}
            findings={findings}
            label={ariaLabel}
            hideRuleId={hideRuleId}
          />
        </div>
      ) : null}
    </div>
  );
}

/** "Why is Kitchen flagged? Rule RM-02" for a finding, naming its first named element. */
export function whyLabel(finding: PlanFinding, names: Readonly<Record<string, string>>): string {
  const named = finding.element_ids.map((id) => names[id]).find(Boolean);
  return `Why is ${named ?? 'this'} flagged? Rule ${finding.rule_id}`;
}
