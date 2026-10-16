'use client';

import { ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { longDate, timeOfDay } from '@/lib/admin-list';
import { Button, ButtonLink } from '../ui/Button';
import styles from './verification.module.css';

export const WHY = {
  scanning: 'Wait for the file check to finish.',
  documents: 'Decide every document before you verify.',
  references: 'Record both references before you verify.',
  coa: 'Record a COA match before you verify an architect.',
  request: 'Mark at least one item as needing action before you request more.',
} as const;

export interface DecisionInput {
  kind: 'initial' | 're_review';
  documents: { status: 'pending' | 'accepted' | 'needs_more' | 'rejected'; scanning: boolean }[];
  references: { outcome: 'pending' | 'confirmed' | 'not_confirmed' | 'unreachable' }[];
  coa: {
    required: boolean;
    result: 'match' | 'not_found' | 'name_mismatch' | null;
    checked_on: string | null;
  };
}

export interface DecisionSummary {
  status: string;
  why: string | null;
  canVerify: boolean;
  canRequest: boolean;
}

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

/**
 * The decision bar's status line and rules (ADM-24 "Decision bar, every state"; D-P7-11):
 * Verify needs every document accepted, both references confirmed and, for an architect, a COA
 * match, with no file still being checked; Request more needs at least one item flagged (a
 * re-review may be sent back without one, D-P7-72). The first unmet rule is the reason line.
 */
export function decisionSummary(c: DecisionInput): DecisionSummary {
  const docs = c.documents;
  const accepted = docs.filter((d) => d.status === 'accepted').length;
  const more = docs.filter((d) => d.status === 'needs_more').length;
  const refused = docs.filter((d) => d.status === 'rejected').length;
  const scanning = docs.filter((d) => d.scanning).length;
  const refs = c.references;
  const confirmed = refs.filter((r) => r.outcome === 'confirmed').length;
  const unreachable = refs.filter((r) => r.outcome === 'unreachable').length;
  const negative = refs.filter((r) => r.outcome === 'not_confirmed').length;

  let docPart = `${accepted} of ${docs.length} documents accepted`;
  if (more) docPart += `, ${more} ${plural(more, 'needs', 'need')} a new copy`;
  if (refused) docPart += `, ${refused} not accepted`;
  const parts = [docPart];
  if (scanning) parts.push(`${scanning} ${plural(scanning, 'file', 'files')} still being checked`);
  if (refs.length) {
    let refPart = `${confirmed} of ${refs.length} references confirmed`;
    if (unreachable) refPart += `, ${unreachable} could not be reached`;
    if (negative) refPart += `, ${negative} did not confirm`;
    if (!scanning) parts.push(refPart);
  }
  if (c.coa.required && !scanning) {
    parts.push(
      c.coa.result && c.coa.checked_on
        ? `COA: ${c.coa.result.replace('_', ' ')}, checked ${longDate(`${c.coa.checked_on}T06:30:00Z`)}`
        : 'COA check not recorded',
    );
  }

  const allDocs = docs.length > 0 && accepted === docs.length;
  const allRefs = refs.every((r) => r.outcome === 'confirmed');
  const coaOk = !c.coa.required || c.coa.result === 'match';
  const why = scanning
    ? WHY.scanning
    : !allDocs
      ? WHY.documents
      : !allRefs
        ? WHY.references
        : !coaOk
          ? WHY.coa
          : null;
  const flagged = more + refused + unreachable + negative > 0;
  return {
    status: parts.join(' · '),
    why,
    canVerify: why === null,
    canRequest: !scanning && (flagged || c.kind === 're_review'),
  };
}

/**
 * The decision bar (ADM-24 x-bar): 64 high on the raised ground, pinned to the bottom of the
 * content column. Left: the live status line (polite) with the disabled reason under it; right:
 * "Request more", "Verify" (the one primary), a gap, "Reject". A disabled button says why on
 * hover, focus and press. Below 1024 the status sits above three full-width buttons.
 */
export function DecisionBar({
  summary,
  saving = null,
  offline = false,
  onRequestMore,
  onVerify,
  onReject,
}: {
  summary: DecisionSummary;
  /** "Saving the decision" in progress: the verb on the pressed button ("Verifying"). */
  saving?: string | null;
  offline?: boolean;
  onRequestMore: () => void;
  onVerify: () => void;
  onReject: () => void;
}) {
  const [explain, setExplain] = useState<'request' | null>(null);
  const why = explain === 'request' && !summary.canRequest ? WHY.request : summary.why;
  return (
    <section className={styles.bar} aria-label="Decision">
      <span className={styles.barStatus} role="status">
        <span>{saving ? 'Saving the decision' : summary.status}</span>
        {why && !saving ? <span className={styles.reasonLine}>{why}</span> : null}
      </span>
      <Button
        variant="secondary"
        size="sm"
        disabled={!summary.canRequest || offline || !!saving}
        onInactiveClick={() => setExplain('request')}
        onFocus={() => setExplain('request')}
        onMouseEnter={() => setExplain('request')}
        onBlur={() => setExplain(null)}
        onMouseLeave={() => setExplain(null)}
        onClick={onRequestMore}
      >
        Request more
      </Button>
      <Button
        size="sm"
        disabled={!summary.canVerify || offline}
        loading={!!saving}
        loadingLabel={saving ?? undefined}
        onClick={onVerify}
      >
        Verify
      </Button>
      <i className={styles.barGap} aria-hidden="true" />
      <Button variant="destructive" size="sm" disabled={offline || !!saving} onClick={onReject}>
        Reject
      </Button>
    </section>
  );
}

/** "Verified by Priya Nair, Sat 3 Oct 2026, 12:42 pm". */
export function decidedLine(
  outcome: 'verified' | 'needs_more' | 'rejected',
  by: string,
  at: string,
): string {
  const word = { verified: 'Verified', needs_more: 'Sent back', rejected: 'Rejected' }[outcome];
  return `${word} by ${by}, ${longDate(at)}, ${timeOfDay(at)}`;
}

/**
 * After a decision the bar says who decided and when, with "Back to queue" and, when another
 * case waits, "Next case" as the primary (D-P7-43).
 */
export function DecidedBar({
  line,
  queueHref,
  nextHref,
}: {
  line: string;
  queueHref: string;
  nextHref: string | null;
}) {
  return (
    <section className={styles.bar} aria-label="Decision">
      <span className={styles.barStatus} role="status">
        <span className={styles.inline}>
          <ShieldCheck size={20} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
          {line}
        </span>
      </span>
      <ButtonLink href={queueHref} size="sm" variant={nextHref ? 'tertiary' : 'primary'}>
        Back to queue
      </ButtonLink>
      {nextHref ? (
        <ButtonLink href={nextHref} size="sm">
          Next case
        </ButtonLink>
      ) : null}
    </section>
  );
}
