import type { AdminAiRunDetail, AdminAiRunDetailOutput, AdminAiRunEvent } from '@tatva/contracts';
import styles from '@/components/admin/console.module.css';
import { DataTable } from '@/components/ui/DataTable';
import { shortDate, timeOfDay } from '@/lib/admin-list';
import { AI_ADMIN_COPY, detailText, msText, NONE } from '@/lib/ai-admin-model';
import { costText, latencyText, NOT_RECORDED } from '@/lib/ai-model';
import { AiProvenanceBlock, RunStatusPill } from './AiParts';
import aiStyles from './ai.module.css';

const when = (iso: string | null) => (iso ? `${shortDate(iso)}, ${timeOfDay(iso)}` : NOT_RECORDED);

/** The run's own facts beside its provenance: status, attempts, cost, tokens, timing. */
export function RunFacts({ detail }: { detail: AdminAiRunDetail }) {
  const r = detail.run;
  const facts: { label: string; value: string }[] = [
    { label: AI_ADMIN_COPY.requestId, value: detail.request_id ?? NOT_RECORDED },
    { label: 'Attempts', value: String(r.attempt) },
    { label: 'Cost', value: costText(r.cost_paise) },
    { label: 'Reserved', value: costText(r.reserved_paise) },
    // W0.05: a fallback route answered; this is the model that did (null when the primary did).
    { label: 'Answered by fallback', value: r.answered_model ?? NONE },
    { label: 'Tokens in and out', value: `${r.tokens_in} and ${r.tokens_out}` },
    { label: 'Images out', value: String(r.images_out) },
    { label: 'Latency', value: latencyText(r.latency_ms) },
    { label: 'Error code', value: r.error_code ?? NONE },
    { label: 'Queued', value: when(r.created_at) },
    { label: 'Started', value: when(r.started_at) },
    { label: 'Finished', value: when(r.finished_at) },
  ];
  return (
    <section aria-label="Run facts" className={aiStyles.typeCell}>
      <h2 className="t-title-3">Run facts</h2>
      <dl className={aiStyles.provenance}>
        {facts.map((f) => (
          <div key={f.label} className={aiStyles.fact}>
            <dt>{f.label}</dt>
            <dd>{f.value}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

const eventColumns = [
  { key: 'step', label: 'Step', render: (e: AdminAiRunEvent) => e.step },
  { key: 'outcome', label: 'Outcome', render: (e: AdminAiRunEvent) => e.outcome ?? NONE },
  { key: 'provider', label: 'Provider', render: (e: AdminAiRunEvent) => e.provider ?? NONE },
  {
    key: 'latency',
    label: 'Latency',
    align: 'end' as const,
    render: (e: AdminAiRunEvent) => msText(e.latency_ms),
  },
  {
    key: 'request',
    label: AI_ADMIN_COPY.requestId,
    wrap: true,
    render: (e: AdminAiRunEvent) => e.request_id ?? NOT_RECORDED,
  },
  {
    key: 'detail',
    label: 'Detail',
    wrap: true,
    render: (e: AdminAiRunEvent) => detailText(e.detail),
  },
  {
    key: 'started',
    label: 'Started',
    align: 'end' as const,
    render: (e: AdminAiRunEvent) => when(e.started_at),
  },
];

const outputColumns = [
  {
    key: 'variant',
    label: 'Variant',
    render: (o: AdminAiRunDetailOutput) => String(o.variant_index + 1),
  },
  { key: 'kept', label: 'Kept', render: (o: AdminAiRunDetailOutput) => (o.kept ? 'Yes' : 'No') },
  {
    key: 'moderation',
    label: 'Image check',
    render: (o: AdminAiRunDetailOutput) => o.moderation_status ?? NOT_RECORDED,
  },
  {
    key: 'checks',
    label: 'Checks',
    wrap: true,
    render: (o: AdminAiRunDetailOutput) => (o.checks ? detailText(o.checks) : NONE),
  },
  {
    key: 'file',
    label: 'File id',
    wrap: true,
    render: (o: AdminAiRunDetailOutput) => o.file_id ?? NONE,
  },
];

/**
 * ARD 13 run detail (prompt 13 E "Observability" 3): provenance, request id, the steps timeline
 * from `ai_run_events`, outputs with their image check and checks, and linked records. Params are
 * not here: they open only through RunParamsGate with an access reason.
 */
export function RunDetailView({ detail }: { detail: AdminAiRunDetail }) {
  const l = detail.links;
  const linkRows: { label: string; value: string }[] = [
    { label: 'Project', value: l.project_id ?? NONE },
    { label: 'Edits', value: l.edit_ids.length ? l.edit_ids.join(', ') : NONE },
    { label: 'Chat turns', value: l.turn_ids.length ? l.turn_ids.join(', ') : NONE },
    { label: 'Versions', value: l.version_ids.length ? l.version_ids.join(', ') : NONE },
    { label: 'Parent run', value: detail.run.parent_run_id ?? NONE },
  ];
  return (
    <>
      <section className={styles.region} aria-labelledby="run-head">
        <div className={styles.regionHead}>
          <h2 id="run-head" className="t-title-2">
            {AI_ADMIN_COPY.detailTitle} {detail.run.id}
          </h2>
          <RunStatusPill status={detail.run.status} />
        </div>
        <AiProvenanceBlock run={detail.run} headingLevel={2} />
        <RunFacts detail={detail} />
      </section>
      <h2 className="t-title-3">{AI_ADMIN_COPY.events}</h2>
      <DataTable
        caption={AI_ADMIN_COPY.eventsCaption}
        columns={eventColumns}
        rows={detail.events}
        rowKey={(e) => e.id}
        empty={{ kind: 'cleared', title: AI_ADMIN_COPY.eventsEmpty }}
      />
      <h2 className="t-title-3">{AI_ADMIN_COPY.outputs}</h2>
      <DataTable
        caption={AI_ADMIN_COPY.outputsCaption}
        columns={outputColumns}
        rows={detail.outputs}
        rowKey={(o) => o.id}
        empty={{ kind: 'cleared', title: AI_ADMIN_COPY.outputsEmpty }}
      />
      <section aria-label={AI_ADMIN_COPY.links} className={aiStyles.typeCell}>
        <h2 className="t-title-3">{AI_ADMIN_COPY.links}</h2>
        <dl className={aiStyles.provenance}>
          {linkRows.map((f) => (
            <div key={f.label} className={aiStyles.fact}>
              <dt>{f.label}</dt>
              <dd>{f.value}</dd>
            </div>
          ))}
        </dl>
      </section>
    </>
  );
}
