'use client';

import {
  VASTU_NO_DIRECTION_TEXT,
  VASTU_VIEW_COPY as V,
  type VastuCardData,
  type VastuSectionView,
} from '@tatva/design';
import { useId, useState } from 'react';
import { CompassPicker } from './CompassPicker';
import styles from './studio.module.css';
import { VastuCard } from './VastuCard';

const RETRY = 'Try again';

/**
 * BF-193 (D-BF-1932, REVIEW): "Vastu preferences" in the checks, apart from the building checks
 * (it never changes the checks pill). The plan label as a pill, the line "Vastu is a tradition,
 * not a building rule. This is not a certificate.", then one card per evaluated rule and the rest
 * under "Not evaluated" with the reason. States: not chosen or off (one line and "Turn on Vastu"),
 * loading, error (building checks still show), success. "Set north on the compass" opens the
 * compass when north is only assumed or not known.
 */
export function VastuSection({
  view,
  loading = false,
  onTurnOn,
  onShowOnPlan,
  onSetNorth,
  outline = null,
  northError = null,
  onRetry,
  onAlternative,
}: {
  view: VastuSectionView;
  loading?: boolean;
  /** "Turn on Vastu" (absent: the chip is not offered). */
  onTurnOn?: () => void;
  onShowOnPlan?: (card: VastuCardData) => void;
  /** Sets north from the compass; absent: no compass is offered. */
  onSetNorth?: (bearing_deg: number) => void;
  outline?: readonly { x: number; y: number }[] | null;
  northError?: string | null;
  onRetry?: () => void;
  /** BF-194: "Show me this alternative" sends the alternative's words to the conversation. */
  onAlternative?: (sentence: string) => void;
}) {
  const [compass, setCompass] = useState(false);
  const headingId = useId();
  const showNorth =
    Boolean(onSetNorth) && view.state === 'ready' && (view.assumed || view.no_direction);
  return (
    <section
      className={styles.vastuSection}
      aria-labelledby={headingId}
      data-testid="vastu-section"
    >
      <div className={styles.vastuHead}>
        <h3 id={headingId} className={styles.h3}>
          {V.heading}
        </h3>
        {view.state === 'ready' && view.label ? (
          <span className={`${styles.badge}`} data-testid="vastu-label">
            {view.label_words ?? view.label}
          </span>
        ) : null}
      </div>
      <p className={styles.caption}>{V.disclaimer}</p>
      {loading ? (
        <p role="status">{V.loading}</p>
      ) : view.state === 'error' ? (
        <div role="alert">
          <p>{V.error}</p>
          {onRetry ? (
            <button type="button" className={styles.btn} onClick={onRetry}>
              {RETRY}
            </button>
          ) : null}
        </div>
      ) : view.state === 'not_chosen' || view.state === 'off' ? (
        <>
          <p className={styles.muted}>{view.line}</p>
          {onTurnOn ? (
            <div className={styles.vastuChips}>
              <button
                type="button"
                className={`${styles.chip} ${styles.vastuChip}`}
                onClick={onTurnOn}
              >
                {V.turn_on}
              </button>
            </div>
          ) : null}
        </>
      ) : (
        <>
          {view.no_direction ? <p className={styles.muted}>{VASTU_NO_DIRECTION_TEXT}</p> : null}
          {view.assumed ? <p className={styles.muted}>{V.assumed_north}</p> : null}
          {showNorth ? (
            compass ? (
              <CompassPicker
                outline={outline}
                error={northError}
                onSet={(b) => {
                  onSetNorth!(b);
                  if (!northError) setCompass(false);
                }}
                onCancel={() => setCompass(false)}
              />
            ) : (
              <div className={styles.vastuChips}>
                <button
                  type="button"
                  className={`${styles.chip} ${styles.vastuChip}`}
                  onClick={() => setCompass(true)}
                >
                  {V.set_north}
                </button>
              </div>
            )
          ) : null}
          {view.cards.map((c) => (
            <VastuCard
              key={c.key}
              card={c}
              onShowOnPlan={onShowOnPlan}
              {...(onAlternative ? { onAlternative } : {})}
            />
          ))}
          {view.not_evaluated.length ? (
            <section aria-label={V.not_evaluated} className={styles.checksSection}>
              <h4 className={styles.findingTitle}>{V.not_evaluated}</h4>
              {view.not_evaluated.map((c) => (
                <VastuCard key={c.key} card={c} />
              ))}
            </section>
          ) : null}
        </>
      )}
      {/* EC-015: the fixed line that ends every Vastu panel (spec 04 section 2.5). */}
      <p className={styles.caption} data-testid="vastu-guidance">
        {V.guidance}
      </p>
    </section>
  );
}
