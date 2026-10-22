import type { PublicVerification } from '@tatva/contracts';
import { checkRows } from '@tatva/core';
import { CircleCheck } from 'lucide-react';
import { VERIFIED } from './copy';
import styles from './public.module.css';

/**
 * "What Tatva verified" (WEB-PROFILE, tatva-trust-safety web frame): on the web the H-33 content
 * is a section, not a sheet. One row per check from @tatva/core, the limit line, and how results
 * are ordered. Types and dates only, never a number or a document (DISCOVERY-014).
 */
export function VerificationSection({
  verification,
  id = 'verified',
}: {
  verification: PublicVerification;
  id?: string;
}) {
  const rows = checkRows(verification.checks, verification.verified_at);
  return (
    <section className={styles.section} aria-labelledby={`${id}-title`} id={id} tabIndex={-1}>
      <h2 id={`${id}-title`} className="t-title-2">
        {VERIFIED.title}
      </h2>
      <ul className={styles.checks}>
        {rows.map((r) => (
          <li key={r.key} className={styles.check}>
            <CircleCheck
              className={styles.checkIcon}
              size={20}
              strokeWidth={1.5}
              absoluteStrokeWidth
              aria-hidden="true"
            />
            <div>
              <p className={styles.checkTitle}>{r.title}</p>
              <p className="t-small t-secondary">{r.meaning}</p>
              <p className={`t-caption ${styles.tertiary}`}>{r.checked}</p>
            </div>
          </li>
        ))}
      </ul>
      <div className={styles.limit}>
        <h3 className="t-title-3">{VERIFIED.limitTitle}</h3>
        <p className="t-small">{VERIFIED.limitLine}</p>
      </div>
      <h3 className="t-title-3">{VERIFIED.orderingTitle}</h3>
      <p className="t-small t-secondary">{VERIFIED.ordering}</p>
    </section>
  );
}
