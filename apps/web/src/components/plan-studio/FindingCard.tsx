'use client';

import {
  CHECK_STATUS_WORDS,
  CHECKS_SCREENING_LINE,
  type CheckStatus,
  explainFinding,
  findingKey,
  type FindingCardData,
  type NotCheckedItem,
  VERIFIED_WORDS,
} from '@tatva/design';
import { MapPin } from 'lucide-react';
import { useId } from 'react';
import { STATUS_ICON } from './ChecksPill';
import { HONESTY_LABELS } from './honesty';
import styles from './studio.module.css';
import { WhyButton } from './WhyPanel';

/** BF-120: the card labels and buttons (copy deck `finding.label_*`, `common.show_on_plan`). */
export const CARD_COPY = {
  'finding.label_where': 'Where',
  'finding.label_why': 'Why it matters',
  'finding.label_rule': 'Rule and source',
  'finding.label_next': 'What you can do',
  'common.show_on_plan': 'Show on plan',
} as const;

const STATUS_CLASS: Record<CheckStatus, string> = {
  looks_good: styles.statusOk!,
  needs_attention: styles.statusWarn!,
  important_issue: styles.statusErr!,
  not_checked: styles.statusInfo!,
};

/** The status as a word, an icon and a colour. */
export function StatusWord({ status }: { status: CheckStatus }) {
  const Icon = STATUS_ICON[status];
  return (
    <span className={`${styles.statusWord} ${STATUS_CLASS[status]}`}>
      <Icon size={16} aria-hidden="true" />
      {CHECK_STATUS_WORDS[status]}
    </span>
  );
}

/**
 * One finding in homeowner words: a region with a heading, then "Where" (with "Show on plan"),
 * "Why it matters", "Rule and source" (with whether the source was checked), "What you can do",
 * "Why?" (the DS-046 rule-table explanation) and the screening line. No rule id is shown.
 */
export function FindingCard({
  card,
  names,
  onShowOnPlan,
  reviewNotes,
}: {
  card: FindingCardData | NotCheckedItem;
  /** Element names for "Why?". */
  names: Readonly<Record<string, string>>;
  onShowOnPlan?: (elementIds: string[], levelId: string | null) => void;
  /** BF-141 item 6: the reviewer's comments on this finding ("{name} says: ..."), by finding key. */
  reviewNotes?: ReadonlyMap<string, string[]>;
}) {
  const headingId = useId();
  const isFinding = 'finding' in card;
  const status: CheckStatus = isFinding ? card.status : 'not_checked';
  const canShow = Boolean(onShowOnPlan) && card.element_ids.length > 0;
  return (
    <section className={styles.findingCard} aria-labelledby={headingId} data-testid="finding-card">
      <StatusWord status={status} />
      <h4 id={headingId} className={styles.findingTitle}>
        {card.title}
      </h4>
      <dl className={styles.findingFields}>
        {card.where || canShow ? (
          <>
            <dt>{CARD_COPY['finding.label_where']}</dt>
            <dd>
              {card.where ? <span>{card.where}</span> : null}
              {canShow ? (
                <button
                  type="button"
                  className={styles.showOnPlan}
                  onClick={() => onShowOnPlan!(card.element_ids, card.level_id)}
                >
                  <MapPin size={16} aria-hidden="true" /> {CARD_COPY['common.show_on_plan']}
                </button>
              ) : null}
            </dd>
          </>
        ) : null}
        <dt>{CARD_COPY['finding.label_why']}</dt>
        <dd>{card.why}</dd>
        {isFinding ? (
          <>
            <dt>{CARD_COPY['finding.label_rule']}</dt>
            <dd>
              {card.rule_line}
              {card.verified === null ? null : (
                <span className={styles.findingVerified}>
                  {VERIFIED_WORDS[card.verified ? 'yes' : 'no']}
                </span>
              )}
            </dd>
          </>
        ) : card.rule_set ? (
          <>
            <dt>{CARD_COPY['finding.label_rule']}</dt>
            <dd>{card.rule_set}</dd>
          </>
        ) : null}
        <dt>{CARD_COPY['finding.label_next']}</dt>
        <dd>{card.next_step}</dd>
      </dl>
      {isFinding ? (
        <WhyButton
          explain={() => explainFinding(card.finding, names)}
          findings={[card.finding]}
          ariaLabel={`Why? ${card.title}`}
          hideRuleId
        />
      ) : null}
      {isFinding && reviewNotes?.get(findingKey(card.finding))?.length ? (
        <ul className={styles.reviewNotes} aria-label="Reviewer comments">
          {reviewNotes.get(findingKey(card.finding))!.map((n, i) => (
            <li key={i}>{n}</li>
          ))}
        </ul>
      ) : null}
      <p className={styles.readerNote}>{HONESTY_LABELS.ruleTable}</p>
      <p className={styles.caption}>{CHECKS_SCREENING_LINE}</p>
    </section>
  );
}
