import type { AdminAiMetrics } from '@tatva/contracts';
import { DataTable } from '@/components/ui/DataTable';
import { envelopeText, msText, paiseText, percentText } from '@/lib/ai-admin-model';
import { CAPABILITY_LABEL, NOT_RECORDED } from '@/lib/ai-model';
import aiStyles from './ai.module.css';

type Latency = AdminAiMetrics['latency'][number];
type Failure = AdminAiMetrics['failures'][number];
type Day = AdminAiMetrics['runs_per_day'][number];

function Facts({ label, rows }: { label: string; rows: { label: string; value: string }[] }) {
  return (
    <section aria-label={label} className={aiStyles.typeCell}>
      <h2 className="t-title-3">{label}</h2>
      <dl className={aiStyles.provenance}>
        {rows.map((r) => (
          <div key={r.label} className={aiStyles.fact}>
            <dt>{r.label}</dt>
            <dd>{r.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

/**
 * ARD 13 AI metrics (prompt 13 E "Observability" 4): tables only (the console has no chart
 * pattern). Every figure is computed by the API from `ai_runs`, `ai_run_events` and
 * `ai_run_outputs` at `computed_at`; none is entered by hand.
 */
export function MetricsTables({ m }: { m: AdminAiMetrics }) {
  return (
    <>
      <p className="t-small">
        From {m.from} to {m.to}, computed {m.computed_at}.
      </p>
      <Facts
        label="Totals"
        rows={[
          { label: 'Runs', value: String(m.totals.runs) },
          { label: 'Failed', value: String(m.totals.failed) },
          { label: 'Failure rate', value: percentText(m.totals.failure_rate) },
          { label: 'Retried', value: String(m.totals.retried) },
          { label: 'Retry rate', value: percentText(m.totals.retry_rate) },
        ]}
      />
      <DataTable
        caption="Latency by feature and provider"
        columns={[
          { key: 'cap', label: 'Feature', render: (r: Latency) => CAPABILITY_LABEL[r.capability] },
          { key: 'prov', label: 'Provider', render: (r: Latency) => r.provider ?? NOT_RECORDED },
          { key: 'runs', label: 'Runs', align: 'end', render: (r: Latency) => String(r.runs) },
          { key: 'p50', label: 'p50', align: 'end', render: (r: Latency) => msText(r.p50_ms) },
          { key: 'p95', label: 'p95', align: 'end', render: (r: Latency) => msText(r.p95_ms) },
        ]}
        rows={m.latency}
        rowKey={(r) => `${r.capability}:${r.provider ?? ''}`}
        empty={{ kind: 'cleared', title: 'No finished runs in this window.' }}
      />
      <DataTable
        caption="Failures by error code"
        columns={[
          { key: 'code', label: 'Error code', render: (r: Failure) => r.error_code },
          { key: 'runs', label: 'Runs', align: 'end', render: (r: Failure) => String(r.runs) },
          {
            key: 'share',
            label: 'Share of runs',
            align: 'end',
            render: (r: Failure) => percentText(r.share),
          },
        ]}
        rows={m.failures}
        rowKey={(r) => r.error_code}
        empty={{ kind: 'cleared', title: 'No failed runs in this window.' }}
      />
      <DataTable
        caption="Runs per day"
        columns={[
          { key: 'day', label: 'Day', render: (r: Day) => r.day },
          { key: 'runs', label: 'Runs', align: 'end', render: (r: Day) => String(r.runs) },
        ]}
        rows={m.runs_per_day}
        rowKey={(r) => r.day}
        empty={{ kind: 'cleared', title: 'No runs in this window.' }}
      />
      <Facts
        label="Images"
        rows={[
          { label: 'Image run cost', value: paiseText(m.images.image_cost_paise) },
          { label: 'Image outputs', value: String(m.images.outputs) },
          { label: 'Accepted images', value: String(m.images.accepted) },
          { label: 'Cost per accepted image', value: paiseText(m.images.cost_per_accepted_paise) },
        ]}
      />
      <p className="t-small">{m.images.definition}</p>
      <Facts label="Monthly cap" rows={[{ label: 'Used', value: envelopeText(m.envelope) }]} />
    </>
  );
}
