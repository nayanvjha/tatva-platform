import {
  SCORECARD_DECISION_LABELS,
  ScorecardCategory,
  SCORECARD_CATEGORY_LABELS,
  type ScorecardRun,
} from '@tatva/contracts';
import Link from 'next/link';
import type { Column } from '@/components/ui/DataTable';
import { shortDate, timeOfDay } from '@/lib/admin-list';

/** Scenario 2 W1.02: the Tatva AI scorecard page's words. */
export const SCORECARD_COPY = {
  title: 'Tatva AI scorecard',
  caption: 'Scorecard runs against the benchmark home, newest first',
  forbidden: "You don't have access to the Tatva AI scorecard",
  forbiddenLine:
    'The scorecard is open to Ops and Super admin. Ask a super admin if you need access.',
  empty: 'No scorecard yet for this release.',
  emptyLine:
    'A run scores the benchmark home by code; two staff raters then score usefulness, safety and traceability.',
  failed: "We couldn't load scorecard runs.",
  weightsNote:
    'Weights are the proposed adaptation of the procurement scorecard (D-RM-05), for the founder to confirm.',
} as const;

const scoreText = (r: ScorecardRun) =>
  ScorecardCategory.options
    .filter((c) => r.category_scores[c] !== undefined)
    .map((c) => `${SCORECARD_CATEGORY_LABELS[c]}: ${r.category_scores[c]}`)
    .join('; ');

export function scorecardColumns(): Column<ScorecardRun>[] {
  return [
    {
      key: 'created',
      label: 'Created',
      render: (r) => `${shortDate(r.created_at)}, ${timeOfDay(r.created_at)}`,
    },
    {
      key: 'release',
      label: 'Release',
      render: (r) => <Link href={`/ai/scorecard/${r.id}`}>{r.release}</Link>,
    },
    { key: 'adapter', label: 'Adapter', render: (r) => r.adapter },
    { key: 'scores', label: 'Scores', wide: true, wrap: true, render: scoreText },
    {
      key: 'total',
      label: 'Total',
      align: 'end',
      render: (r) => (r.weighted_total === null ? 'Not yet' : r.weighted_total.toFixed(2)),
    },
    { key: 'raters', label: 'Raters', align: 'end', render: (r) => `${r.rater_count} of 2` },
    {
      key: 'decision',
      label: 'Decision',
      wrap: true,
      render: (r) => SCORECARD_DECISION_LABELS[r.decision],
    },
  ];
}
