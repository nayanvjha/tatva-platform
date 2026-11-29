import type { AdminAiRunRow } from '@tatva/contracts';
import { RunStatusPill } from '@/components/admin/ai/AiParts';
import type { Column } from '@/components/ui/DataTable';
import { shortDate, timeOfDay } from '@/lib/admin-list';
import { CAPABILITY_LABEL, costText, NOT_RECORDED } from '@/lib/ai-model';

/** The AI runs page's words (written for the build, PROPOSED). */
export const RUNS_COPY = {
  title: 'Tatva AI runs',
  caption: 'Tatva AI runs, newest first',
  forbidden: "You don't have access to Tatva AI runs",
  forbiddenLine:
    'Tatva AI runs are open to Ops and Super admin. Ask a super admin if you need access.',
  empty: 'No Tatva AI runs yet.',
  emptyLine: 'Each Tatva AI request a member makes appears here with its provenance.',
  filtered: 'No runs with this status.',
  failed: "We couldn't load Tatva AI runs.",
  details: 'Run details',
  close: 'Close details',
  open: 'Open the full run page',
} as const;

/**
 * AI runs columns (MB-8, prompt 09 section 9): provenance only, newest first. The output is
 * never a column; it opens in the run's detail region behind an access reason.
 */
export function runColumns(): Column<AdminAiRunRow>[] {
  return [
    { key: 'feature', label: 'Feature', render: (r) => CAPABILITY_LABEL[r.capability] },
    { key: 'status', label: 'Status', render: (r) => <RunStatusPill status={r.status} /> },
    { key: 'model', label: 'Model', wrap: true, render: (r) => r.model_id ?? NOT_RECORDED },
    { key: 'prompt', label: 'Prompt version', wide: true, render: (r) => r.prompt_version },
    { key: 'region', label: 'Region', render: (r) => r.region ?? NOT_RECORDED },
    {
      key: 'left',
      label: 'Data left India',
      render: (r) => (r.data_left_india ? 'Yes' : 'No'),
    },
    { key: 'cost', label: 'Cost', align: 'end', wide: true, render: (r) => costText(r.cost_paise) },
    {
      key: 'started',
      label: 'Started',
      align: 'end',
      render: (r) => `${shortDate(r.created_at)}, ${timeOfDay(r.created_at)}`,
    },
  ];
}
