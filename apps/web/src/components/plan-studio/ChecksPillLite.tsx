'use client';

import type { PlanFinding } from '@tatva/contracts';
import { CircleAlert, CircleCheck, TriangleAlert } from 'lucide-react';
import styles from './studio.module.css';

/**
 * BF-060 (D-BF-0602, REVIEW): the one checks pill of the simple workspace, until BF-120 brings its
 * four statuses. Words from the BF-010 copy deck (`checks.*`); the deck's "All checks look good"
 * is used where the prompt said "Looks good" (the deck wins).
 */
export const PILL_COPY = {
  'checks.pill_ok': 'All checks look good',
  'checks.pill_attention_one': '1 thing needs attention',
  'checks.pill_attention': '{n} things need attention',
  'checks.pill_issue': '{n} important issue',
  'checks.pill_issue_many': '{n} important issues',
  'checks.title': 'Checks on your design',
} as const;

export type PillTone = 'ok' | 'warn' | 'err';

/**
 * The counting rule: any error gives "N important issues"; else any warning gives "N things need
 * attention"; else "All checks look good". Info findings are not counted.
 */
export function pillLite(findings: readonly Pick<PlanFinding, 'severity'>[]): {
  tone: PillTone;
  text: string;
} {
  const errors = findings.filter((f) => f.severity === 'error').length;
  const warnings = findings.filter((f) => f.severity === 'warning').length;
  if (errors)
    return {
      tone: 'err',
      text: (errors === 1
        ? PILL_COPY['checks.pill_issue']
        : PILL_COPY['checks.pill_issue_many']
      ).replace('{n}', String(errors)),
    };
  if (warnings)
    return {
      tone: 'warn',
      text:
        warnings === 1
          ? PILL_COPY['checks.pill_attention_one']
          : PILL_COPY['checks.pill_attention'].replace('{n}', String(warnings)),
    };
  return { tone: 'ok', text: PILL_COPY['checks.pill_ok'] };
}

const ICON = { ok: CircleCheck, warn: TriangleAlert, err: CircleAlert } as const;
const TONE = { ok: styles.pillOk, warn: styles.pillWarn, err: styles.pillErr } as const;

/** Word, icon and colour together; pressing it opens the checks list. */
export function ChecksPillLite({
  findings,
  onOpen,
}: {
  findings: readonly Pick<PlanFinding, 'severity'>[];
  onOpen: () => void;
}) {
  const { tone, text } = pillLite(findings);
  const Icon = ICON[tone];
  return (
    <button
      type="button"
      className={`${styles.checksPill} ${TONE[tone]}`}
      aria-haspopup="dialog"
      data-tone={tone}
      data-testid="checks-pill"
      onClick={onOpen}
    >
      <Icon size={16} aria-hidden="true" />
      {text}
    </button>
  );
}
