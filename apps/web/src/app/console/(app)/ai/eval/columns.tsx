import type { AdminEvalRunRow } from '@tatva/contracts';
import type { Column } from '@/components/ui/DataTable';
import { shortDate, timeOfDay } from '@/lib/admin-list';
import { CAPABILITY_LABEL } from '@/lib/ai-model';

/** The AI eval pages' words (ARD 12, written for the build). */
export const EVAL_COPY = {
  title: 'Tatva AI eval',
  caption: 'Eval runs, newest first',
  forbidden: "You don't have access to Tatva AI eval",
  forbiddenLine:
    'Tatva AI eval is open to Ops and Super admin. Ask a super admin if you need access.',
  empty: 'No eval runs yet.',
  emptyLine:
    'Runs appear here after the room eval harness runs. Real runs wait for an image provider key.',
  failed: "We couldn't load eval runs.",
  real: 'Real provider',
  fake: 'Fake adapter (test only)',
  reviewTitle: 'Blind review',
} as const;

/**
 * ARD 12: eval runs columns. A run lists its set, cases and pairs; never its provider, so the
 * list cannot unblind a rater before the review.
 */
export function evalColumns(): Column<AdminEvalRunRow>[] {
  return [
    {
      key: 'created',
      label: 'Created',
      render: (r) => `${shortDate(r.created_at)}, ${timeOfDay(r.created_at)}`,
    },
    { key: 'set', label: 'Set', render: (r) => r.set_version },
    { key: 'feature', label: 'Feature', wide: true, render: (r) => CAPABILITY_LABEL[r.capability] },
    { key: 'cases', label: 'Cases', align: 'end', render: (r) => String(r.case_count) },
    { key: 'pairs', label: 'Pairs', align: 'end', render: (r) => String(r.pair_count) },
    { key: 'mine', label: 'Rated by me', align: 'end', render: (r) => String(r.rated_by_me) },
    {
      key: 'kind',
      label: 'Kind',
      wrap: true,
      render: (r) => (r.real ? EVAL_COPY.real : EVAL_COPY.fake),
    },
  ];
}
