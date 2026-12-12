import type { PartInspectionView } from '@tatva/contracts';
import { CHECK_STATUS_WORDS, PLAN_RULES_VERSION, type ChecksView } from '@tatva/design';

/**
 * AHS-P05.8 (doc 23 section 5.11): the Validation tab's rows, read from the checks the editor
 * already has: the plan's checks view (`checksView` over `validatePlan`, the same cards as the
 * Checks dialog) and each modelled piece's part checks (`pieceInspectionViews`, AHS-P02.8 and
 * AHS-P03.3). Nothing is checked here. Part checks are geometry checks (sizes, closed solids,
 * contacts, overlaps), never strength or buildability. Pure.
 */
export type ValidationStatus = 'important_issue' | 'needs_attention' | 'not_checked' | 'looks_good';

/** Worst first. */
export const VALIDATION_ORDER: readonly ValidationStatus[] = [
  'important_issue',
  'needs_attention',
  'not_checked',
  'looks_good',
];

/** Simple shows the count and the top three (doc 23 section 5.11). */
export const SIMPLE_VALIDATION_ROWS = 3;

export interface ValidationRow {
  key: string;
  status: ValidationStatus;
  title: string;
  where: string | null;
  /** The rule id for Professional: a plan rule, a family rule or an inspection id. */
  rule_id: string | null;
  /** `plan`: the plan's checks; `geometry`: a modelled piece's part checks. */
  source: 'plan' | 'geometry';
  element_ids: string[];
  level_id: string | null;
}

export interface ValidationGroup {
  status: ValidationStatus;
  words: string;
  rows: ValidationRow[];
}

export interface PieceChecks {
  label: string;
  level_id: string | null;
  view: PartInspectionView;
}

export const VALIDATION_COPY = {
  geometry: 'Geometry check',
  rulesPlan: `Plan rules ${PLAN_RULES_VERSION}`,
  rulesParts: (v: string) => `Part checks ${v}`,
} as const;

export function validationGroups(
  checks: ChecksView,
  pieces: readonly PieceChecks[],
): ValidationGroup[] {
  const rows: ValidationRow[] = [];
  for (const c of checks.cards) {
    rows.push({
      key: `plan-${c.key}`,
      status: c.status,
      title: c.title,
      where: c.where,
      rule_id: c.finding.rule_id,
      source: 'plan',
      element_ids: c.element_ids,
      level_id: c.level_id,
    });
  }
  for (const n of checks.not_checked)
    rows.push({
      key: `nc-${n.key}`,
      status: 'not_checked',
      title: n.title,
      where: n.where,
      rule_id: null,
      source: 'plan',
      element_ids: n.element_ids,
      level_id: n.level_id,
    });
  for (const p of pieces)
    for (const f of p.view.findings)
      rows.push({
        key: `part-${p.view.object_id}-${f.id}-${f.part_id ?? ''}-${f.other_part_id ?? ''}`,
        status: f.status,
        title: `${p.label}: ${f.sentence}`,
        where: VALIDATION_COPY.geometry,
        rule_id: f.rule_id,
        source: 'geometry',
        element_ids: [p.view.object_id],
        level_id: p.level_id,
      });
  return VALIDATION_ORDER.map((status) => ({
    status,
    words: CHECK_STATUS_WORDS[status],
    rows: rows.filter((r) => r.status === status),
  })).filter((g) => g.rows.length > 0);
}

/** The rows that need a look (an important issue or needs attention), worst first. */
export function needingLook(groups: readonly ValidationGroup[]): ValidationRow[] {
  return groups
    .filter((g) => g.status === 'important_issue' || g.status === 'needs_attention')
    .flatMap((g) => g.rows);
}

/** "3 checks need a look" or "All checks look good": the count line, in words. */
export function countWords(groups: readonly ValidationGroup[]): string {
  const n = needingLook(groups).length;
  if (n === 0) return 'All checks look good';
  return n === 1 ? '1 check needs a look' : `${n} checks need a look`;
}
