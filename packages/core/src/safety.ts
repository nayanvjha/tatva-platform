/**
 * Safety rules shared by the API and the app (P10-PLAN §3 and §6; SRS §21.3 rules 10 to 20,
 * SAFETY-005, 006, 011). Plain values only, so both sides read reasons, notes and thresholds the
 * same way.
 */

export type ReportTarget =
  | 'user'
  | 'message'
  | 'portfolio_project'
  | 'portfolio_image'
  /** MB-6: a board shared into a conversation the reporter belongs to; never auto-held. */
  | 'board'
  /** MB-8: an AI output; never auto-held on reports (prompt 09 section 9: no auto-hide). */
  | 'ai_output'
  /**
   * TC-15 (D-EV-01): a library design (licensed or Tatva editorial). It has no member author, so it
   * is never auto-held: reports raise its severity and staff decide through the takedown path.
   */
  | 'library_design'
  /**
   * BF-140 / DS-060: a comment on a plan the reporter can read. Its author is the subject; at the
   * threshold the comment is held ("Hidden after reports"), as a message is.
   */
  | 'plan_comment'
  /**
   * Scenario 2 W4.01 (0118): a job, reported by one of its two people. The other person is the
   * subject; a job is never held (staff never edit a job, D-PR-18), reports only raise severity.
   */
  | 'project';
export type ReportReason = 'spam' | 'abuse' | 'fake' | 'copyright' | 'inappropriate' | 'other';
export type ReportSeverity = 'low' | 'normal' | 'high';

/** The six reasons in the fixed A-22 order with their sheet labels (SRS rule 12, trust-safety 126). */
export const REPORT_REASONS: readonly { code: ReportReason; label: string }[] = [
  { code: 'spam', label: 'Spam' },
  { code: 'abuse', label: 'Abuse or harassment' },
  { code: 'fake', label: 'Fake or misleading' },
  { code: 'copyright', label: 'Copyright' },
  { code: 'inappropriate', label: 'Inappropriate content' },
  { code: 'other', label: 'Something else' },
];

/** The A-22 report title per target; a person is named by first name (SAFETY-001). */
export function reportTitle(target: ReportTarget, first: string): string {
  switch (target) {
    case 'user':
      return `Report ${first}`;
    case 'message':
      return 'Report this message';
    case 'portfolio_project':
      return 'Report this project';
    case 'portfolio_image':
      return 'Report this photo';
    case 'board':
      return 'Report this board';
    case 'ai_output':
      return 'Report this Tatva AI design';
    case 'library_design':
      return 'Report this design';
    case 'plan_comment':
      return 'Report this comment';
    case 'project':
      return 'Report this job';
  }
}

export const REPORT_NOTE_MAX = 1000;
/** The note counter shows from here (trust-safety 192, PROPOSED). */
export const REPORT_NOTE_COUNTER_FROM = 900;

export type NoteProblem = 'required' | 'too_long';

/** The note rule (SRS rule 13): trimmed, at most 1,000 characters, required for `other`. */
export function reportNoteProblem(
  reason: ReportReason,
  note: string | null | undefined,
): NoteProblem | null {
  const text = (note ?? '').trim();
  if (text.length > REPORT_NOTE_MAX) return 'too_long';
  if (reason === 'other' && text.length === 0) return 'required';
  return null;
}

/**
 * Severity when a report is created (SRS rule 19, D-P10-08, PROPOSED): abuse and inappropriate
 * are high, the rest normal. Raised to high later by `raisedSeverity`.
 */
export function initialSeverity(reason: ReportReason): ReportSeverity {
  return reason === 'abuse' || reason === 'inappropriate' ? 'high' : 'normal';
}

/** Distinct open reporters on one target, given the reporter ids of its open reports. */
export function distinctReporters(reporterIds: readonly string[]): number {
  return new Set(reporterIds).size;
}

export type AutoHideOutcome =
  /** Hold the content pending review (SAFETY-006). */
  | 'hold'
  /** A person is never hidden by reports: only raise severity (SRS rule 20). */
  | 'raise_only'
  /** Below the threshold, or already held: nothing more. */
  | 'none';

/**
 * What the report that brought a target to `distinct` open reporters does (SAFETY-006, SRS rule
 * 20). Holds once, at the threshold; the same reporter counts once (`distinct` is already
 * deduplicated).
 */
export function autoHideOutcome(
  target: ReportTarget,
  distinct: number,
  threshold: number,
  alreadyHeld: boolean,
): AutoHideOutcome {
  if (distinct < threshold) return 'none';
  // A person is never held; a board is private and shared only into one conversation, so a
  // report raises its severity for staff and never hides it (MB-6, 21/10 section 13).
  // A library design has no member author to hold content from (TC-15, D-EV-01).
  if (
    target === 'user' ||
    target === 'board' ||
    target === 'ai_output' ||
    target === 'library_design' ||
    target === 'project'
  )
    return 'raise_only';
  return alreadyHeld ? 'none' : 'hold';
}

/**
 * The reason an automated hold records (SRS C-23, D-P10-09): the most frequent reason among the
 * open reports, ties going to the earliest report's reason. `reasons` is in report order.
 */
export function holdReason(reasons: readonly ReportReason[]): ReportReason {
  if (reasons.length === 0) throw new Error('holdReason: no reports');
  const counts = new Map<ReportReason, number>();
  for (const r of reasons) counts.set(r, (counts.get(r) ?? 0) + 1);
  let best = reasons[0]!;
  for (const r of reasons) if (counts.get(r)! > counts.get(best)!) best = r;
  return best;
}

/**
 * The copyright repeat rule (SAFETY-011, D-P10-29): publishing is suspended at the threshold of
 * upheld copyright hides; a hide later restored does not count. Nothing calls this until P14,
 * where staff decisions uphold hides.
 */
export function copyrightPublishingSuspended(
  hides: readonly { restored: boolean }[],
  threshold: number,
): boolean {
  return hides.filter((h) => !h.restored).length >= threshold;
}
