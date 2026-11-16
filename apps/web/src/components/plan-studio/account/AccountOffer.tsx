'use client';

import { CloudUpload } from 'lucide-react';
import styles from '../studio.module.css';

/** BF-081 item 3 words (D-BF-0810). */
export const OFFER_COPY = {
  text: 'Save to my account so you can open this design on any device.',
  save: 'Save to my account',
  not_now: 'Not now',
  menu: 'Save to my account',
} as const;

/**
 * BF-081 item 3 (D-BF-0810, REVIEW): when the offer shows. Only in Simple mode, only when web
 * sign-in is available and the person is signed out, only after a first design was chosen and
 * saved in this browser, and only while it is not hidden for this design ("Not now").
 */
export function showAccountOffer(input: {
  simple: boolean;
  member: 'loading' | 'unavailable' | 'signed_out' | 'signed_in';
  firstDesignChosen: boolean;
  savedOnDevice: boolean;
  hidden: boolean;
  linked: boolean;
}): boolean {
  return (
    input.simple &&
    input.member === 'signed_out' &&
    input.firstDesignChosen &&
    input.savedOnDevice &&
    !input.hidden &&
    !input.linked
  );
}

/** One calm line under the top bar, not a modal. Fits at 375 px (it wraps; no sideways scroll). */
export function AccountOffer({ onSave, onNotNow }: { onSave: () => void; onNotNow: () => void }) {
  return (
    <div
      className={styles.accountOffer}
      role="region"
      aria-label={OFFER_COPY.save}
      data-testid="account-offer"
    >
      <CloudUpload size={16} aria-hidden="true" />
      <span className={styles.accountOfferText}>{OFFER_COPY.text}</span>
      <span className={styles.accountOfferActions}>
        <button type="button" className={`${styles.btn} ${styles.btnPrimary}`} onClick={onSave}>
          {OFFER_COPY.save}
        </button>
        <button type="button" className={styles.btnGhost} onClick={onNotNow}>
          {OFFER_COPY.not_now}
        </button>
      </span>
    </div>
  );
}
