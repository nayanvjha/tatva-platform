'use client';

import { VASTU_VIEW_COPY as V, type VastuCardData, type VastuStatus } from '@tatva/design';
import {
  CircleCheck,
  CircleDashed,
  CircleMinus,
  CircleX,
  MapPin,
  type LucideIcon,
} from 'lucide-react';
import { useId } from 'react';
import styles from './studio.module.css';

/**
 * BF-194 turns "Show me this alternative" on (BF-193 requirement 8): the alternative's own words
 * ("Move the kitchen to the south-east") go to the conversation, which reads them and previews
 * the change with Apply and Cancel.
 */
export const VASTU_ALTERNATIVE_BUTTON = true;

const STATUS_CLASS: Record<VastuStatus, string> = {
  matches: styles.statusOk!,
  partly_matches: styles.statusWarn!,
  does_not_match: styles.statusWarn!,
  not_applicable: styles.statusInfo!,
  not_evaluated: styles.statusInfo!,
};

const STATUS_ICON: Record<VastuStatus, LucideIcon> = {
  matches: CircleCheck,
  partly_matches: CircleMinus,
  does_not_match: CircleX,
  not_applicable: CircleDashed,
  not_evaluated: CircleDashed,
};

/** The Vastu status as a word, an icon and a colour together. */
export function VastuStatusWord({ status, word }: { status: VastuStatus; word: string }) {
  const Icon = STATUS_ICON[status];
  return (
    <span className={`${styles.statusWord} ${STATUS_CLASS[status]}`}>
      <Icon size={16} aria-hidden="true" />
      {word}
    </span>
  );
}

/**
 * BF-193 (D-BF-1933, REVIEW): one Vastu observation, as a finding card plus the tradition used:
 * what was checked, what was found, the recommendation with its tradition and source, the status,
 * the alternative (BF-192) as text, and "Show on plan" (the room and its zone cell).
 */
export function VastuCard({
  card,
  onShowOnPlan,
  onAlternative,
}: {
  card: VastuCardData;
  onShowOnPlan?: (card: VastuCardData) => void;
  onAlternative?: (sentence: string) => void;
}) {
  const headingId = useId();
  const canShow = Boolean(onShowOnPlan) && card.element_ids.length > 0;
  return (
    <section className={styles.findingCard} aria-labelledby={headingId} data-testid="vastu-card">
      <VastuStatusWord status={card.status} word={card.status_word} />
      <h4 id={headingId} className={styles.findingTitle}>
        {card.title}
      </h4>
      <dl className={styles.findingFields}>
        <dt>{V.label_checked}</dt>
        <dd>{card.checked}</dd>
        <dt>{V.label_found}</dt>
        <dd>
          <span>{card.found}</span>
          {canShow ? (
            <button type="button" className={styles.showOnPlan} onClick={() => onShowOnPlan!(card)}>
              <MapPin size={16} aria-hidden="true" /> {V.show_on_plan}
            </button>
          ) : null}
        </dd>
        <dt>{V.label_recommendation}</dt>
        <dd>
          <span>{card.recommendation}</span>
        </dd>
        <dd>
          <span>{card.tradition}</span>
        </dd>
        {card.sources.map((s) => (
          <dd key={s} className={styles.findingVerified}>
            {s}
          </dd>
        ))}
        {/* BF-195 (D-BF-1952): older texts that differ, as notes the person can read. */}
        {card.notes.map((n) => (
          <dd key={n} className={styles.caption} data-testid="vastu-note">
            {n}
          </dd>
        ))}
        {/* EC-015 (D-EC-1502): a building check on the same room comes first. */}
        {card.building_notes.length ? (
          <>
            <dt>{V.label_building}</dt>
            {card.building_notes.map((n) => (
              <dd key={n} data-testid="vastu-building-note">
                {n}
              </dd>
            ))}
          </>
        ) : null}
        {card.alternative ? (
          <>
            <dt>{V.label_alternative}</dt>
            <dd>
              <span>{card.alternative}</span>
              {VASTU_ALTERNATIVE_BUTTON && onAlternative ? (
                <button
                  type="button"
                  className={styles.showOnPlan}
                  onClick={() => onAlternative(card.alternative!)}
                >
                  {V.show_alternative}
                </button>
              ) : null}
            </dd>
          </>
        ) : null}
      </dl>
    </section>
  );
}
