'use client';

import { CHECKS_SCREENING_LINE, type CheckStatus, type ChecksView } from '@tatva/design';
import { CircleCheck, CircleDashed, OctagonAlert, TriangleAlert } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import styles from './studio.module.css';

/**
 * BF-120 (D-BF-1200, REVIEW): the words of the checks pill and list, by their BF-010 copy deck key.
 * The deck wins over the prompt's "Checks: ..." wording (as BF-060 did for "All checks look good").
 */
export const CHECKS_COPY = {
  'checks.pill_ok': 'All checks look good',
  'checks.pill_attention_one': '1 thing needs attention',
  'checks.pill_attention': '{n} things need attention',
  'checks.pill_issue': '{n} important issue',
  'checks.pill_issue_many': '{n} important issues',
  'checks.pill_not_checked': 'Some things are not checked yet',
  'checks.pill_empty': 'No checks yet',
  'checks.title': 'Checks on your design',
  'checks.screening': CHECKS_SCREENING_LINE,
  'checks.empty': 'No checks yet. Checks run as soon as you have a design.',
  'checks.ok_rest': 'Everything else Tatva checked looks good.',
  'checks.notes': 'Notes',
  'checks.notes_show_one': 'Show 1 note',
  'checks.notes_show': 'Show {n} notes',
  'checks.notes_hide': 'Hide the notes',
} as const;

/** Each status as a word, an icon and a colour, never colour alone (copy deck `status.*`). */
export const STATUS_ICON = {
  looks_good: CircleCheck,
  needs_attention: TriangleAlert,
  important_issue: OctagonAlert,
  not_checked: CircleDashed,
} as const;

export const STATUS_TONE: Record<CheckStatus, string> = {
  looks_good: styles.pillOk!,
  needs_attention: styles.pillWarn!,
  important_issue: styles.pillErr!,
  not_checked: styles.pillInfo!,
};

/**
 * The pill's words: the important count when there are important issues; else the attention
 * count; else "Some things are not checked yet"; else "All checks look good".
 */
export function pillText(view: Pick<ChecksView, 'empty' | 'overall' | 'counts'>): string {
  if (view.empty) return CHECKS_COPY['checks.pill_empty'];
  const n = view.counts[view.overall];
  switch (view.overall) {
    case 'important_issue':
      return (
        n === 1 ? CHECKS_COPY['checks.pill_issue'] : CHECKS_COPY['checks.pill_issue_many']
      ).replace('{n}', String(n));
    case 'needs_attention':
      return n === 1
        ? CHECKS_COPY['checks.pill_attention_one']
        : CHECKS_COPY['checks.pill_attention'].replace('{n}', String(n));
    case 'not_checked':
      return CHECKS_COPY['checks.pill_not_checked'];
    case 'looks_good':
      return CHECKS_COPY['checks.pill_ok'];
  }
}

/**
 * The one checks pill of the simple workspace. Pressing it opens "Checks on your design". Its
 * accessible description is the screening line; count changes are said politely.
 */
export function ChecksPill({
  view,
  onOpen,
}: {
  view: Pick<ChecksView, 'empty' | 'overall' | 'counts'>;
  onOpen: () => void;
}) {
  const text = pillText(view);
  const status: CheckStatus = view.empty ? 'not_checked' : view.overall;
  const Icon = STATUS_ICON[status];
  const descId = useId();
  // Said only when the words change after the first render (not on load).
  const [said, setSaid] = useState('');
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setSaid(text);
  }, [text]);
  return (
    <>
      <button
        type="button"
        className={`${styles.checksPill} ${STATUS_TONE[status]}`}
        aria-haspopup="dialog"
        aria-describedby={descId}
        data-tone={status}
        data-testid="checks-pill"
        onClick={onOpen}
      >
        <Icon size={16} aria-hidden="true" />
        {text}
      </button>
      <span id={descId} className={styles.srOnly}>
        {CHECKS_SCREENING_LINE}
      </span>
      <span className={styles.srOnly} role="status" aria-live="polite">
        {said}
      </span>
    </>
  );
}
