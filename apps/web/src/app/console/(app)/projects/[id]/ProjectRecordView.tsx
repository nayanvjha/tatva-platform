import type { AdminProjectRecord, Estimate, EstimateLine } from '@tatva/contracts';
import { Ban, CircleCheck, CircleDashed, Clock, Lock } from 'lucide-react';
import Link from 'next/link';
import type { ReactNode } from 'react';
import {
  AuditedNotice,
  HistoryPanel,
  KeyValues,
  MiniTable,
  Panel,
} from '@/components/admin/Operations';
import styles from '@/components/admin/operations.module.css';
import { Banner, StatusPill } from '@/components/ui/Status';
import { Tabs, tabId, tabPanelId } from '@/components/ui/Tabs';
import { Tag } from '@/components/verification/Parts';
import { longDate } from '@/lib/admin-list';
import { dateTime, shortId } from '@/lib/operations';
import {
  cancelLabel,
  ESTIMATE_STATUS_LABEL,
  eventLine,
  inr,
  PROJECT_ADMIN_COPY as COPY,
  PROJECT_STATUS_LABEL,
  quantityText,
  specText,
  totalsMatch,
  totalsRows,
  versionLabel,
} from '@/lib/project-record-admin';

const STATUS_ICON = {
  proposed: Clock,
  active: CircleCheck,
  handover: Clock,
  closed: CircleDashed,
  cancelled: Ban,
} as const;
const STATUS_TONE = {
  proposed: 'info',
  active: 'success',
  handover: 'info',
  closed: 'neutral',
  cancelled: 'neutral',
} as const;

function personLink(p: { user_id: string; display_name: string; is_former_member: boolean }) {
  return p.is_former_member ? (
    p.display_name
  ) : (
    <Link href={`/people/${p.user_id}`}>{p.display_name}</Link>
  );
}

const LINE_COLUMNS = [
  { key: 'no', label: '#', render: (l: EstimateLine) => l.line_no },
  {
    key: 'item',
    label: 'Item',
    render: (l: EstimateLine) => {
      const spec = specText(l.spec);
      return (
        <span style={{ display: 'grid' }}>
          <span>{l.label}</span>
          {spec ? <span className={styles.caption}>{spec}</span> : null}
        </span>
      );
    },
  },
  { key: 'room', label: 'Room', render: (l: EstimateLine) => l.room ?? 'Other' },
  { key: 'qty', label: 'Quantity', end: true, render: (l: EstimateLine) => quantityText(l) },
  { key: 'rate', label: 'Rate', end: true, render: (l: EstimateLine) => inr(l.rate_paise) },
  { key: 'amount', label: 'Amount', end: true, render: (l: EstimateLine) => inr(l.amount_paise) },
];

/** One version, read only: status, dates, change reason, lines, totals with GST, payment terms. */
export function EstimateVersion({ estimate: e }: { estimate: Estimate }) {
  const facts: [string, string][] = [
    ['Status', ESTIMATE_STATUS_LABEL[e.status]],
    ['Sent', e.sent_at ? dateTime(e.sent_at) : 'Not sent'],
  ];
  if (e.decided_at) facts.push(['Decided', dateTime(e.decided_at)]);
  return (
    <div className={styles.stack} data-version={e.version}>
      <Panel title={versionLabel(e)}>
        <KeyValues rows={facts} />
      </Panel>
      {e.change_reason ? (
        <Panel title={COPY.changeReason}>
          <p className={styles.small}>{e.change_reason}</p>
        </Panel>
      ) : null}
      <Panel title={`${COPY.lines} (${e.lines.length})`} table>
        <MiniTable
          caption={`Lines of version ${e.version}`}
          columns={LINE_COLUMNS}
          rows={e.lines}
          rowKey={(l) => l.line_key}
        />
      </Panel>
      <div className={styles.cols}>
        <Panel title={COPY.totals}>
          <KeyValues rows={totalsRows(e)} />
          {totalsMatch(e) ? null : (
            <p className={styles.caption}>
              The stored totals differ from the sum of the lines. Shown as stored.
            </p>
          )}
        </Panel>
        <Panel title={COPY.terms}>
          <p className={styles.small} style={{ whiteSpace: 'pre-wrap' }}>
            {e.payment_terms.trim() ? e.payment_terms : COPY.noTerms}
          </p>
        </Panel>
      </div>
    </div>
  );
}

/**
 * ADM-PR-01 body (PR1.4, layout PROPOSED): header block, version picker, the chosen version read only,
 * and the history. No control here changes anything: the only buttons are the version tabs.
 */
export function ProjectRecordView({
  record: r,
  version,
  onVersion,
  reason,
}: {
  record: AdminProjectRecord;
  version: number | null;
  onVersion: (v: number) => void;
  reason: string | null;
}) {
  const shown = r.estimates.find((e) => e.version === version) ?? r.estimates.at(-1) ?? null;
  const header: [string, ReactNode][] = [
    ['Homeowner', personLink(r.homeowner)],
    ['Professional', personLink(r.professional)],
    ['Started', longDate(r.created_at)],
  ];
  if (r.professional.name_snapshot && r.professional.name_snapshot !== r.professional.display_name)
    header.push(['Name on the estimate', r.professional.name_snapshot]);
  if (r.accepted_estimate_version !== null)
    header.push([
      'Agreed version',
      `Version ${r.accepted_estimate_version}${r.accepted_at ? `, ${dateTime(r.accepted_at)}` : ''}`,
    ]);
  if (r.status === 'cancelled')
    header.push([
      cancelLabel(r.cancel_code),
      `${r.cancelled_at ? dateTime(r.cancelled_at) : ''}${r.cancel_reason ? `. Reason: ${r.cancel_reason}` : ''}`,
    ]);
  if (r.design) header.push(['Linked design', `Version ${r.design.version}`]);
  if (r.board_id) header.push(['Linked board', `Board ${shortId(r.board_id)}`]);

  return (
    <>
      <div className={styles.recordHead}>
        <div className={styles.recordTitle}>
          <p className={styles.crumbs}>
            {COPY.eyebrow} / {COPY.crumb}
          </p>
          <h1 className="t-title-1">{r.title}</h1>
          <div className={styles.inline}>
            <StatusPill
              tone={STATUS_TONE[r.status]}
              icon={STATUS_ICON[r.status]}
              label={PROJECT_STATUS_LABEL[r.status]}
            />
            <span className={styles.small}>project ID {shortId(r.id)}</span>
            <Tag>
              <Lock size={12} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" /> Read only
            </Tag>
          </div>
          {reason ? <AuditedNotice>{COPY.recorded(reason)}</AuditedNotice> : null}
        </div>
      </div>

      <div className={styles.stack} style={{ marginTop: 'var(--tv-space-16)' }}>
        {r.frozen ? <Banner tone="warning" title={COPY.frozen} /> : null}
        <p className={styles.caption}>
          {COPY.readOnly} {COPY.noMoney}
        </p>
        <Panel title="Project">
          <KeyValues rows={header} />
        </Panel>

        <section className={styles.region} aria-label={COPY.versions}>
          <div className={styles.regionHead}>
            <h2>{COPY.versions}</h2>
            {r.has_draft ? <span className={styles.small}>{COPY.draftWaiting}</span> : null}
          </div>
          <div className={styles.regionBody}>
            {shown ? (
              <>
                <Tabs
                  label={COPY.versions}
                  idPrefix="project-version"
                  tabs={r.estimates.map((e) => ({
                    key: String(e.version),
                    label: `${versionLabel(e)} · ${ESTIMATE_STATUS_LABEL[e.status]}`,
                  }))}
                  value={String(shown.version)}
                  onChange={(k) => onVersion(Number(k))}
                />
                <div
                  role="tabpanel"
                  id={tabPanelId('project-version', String(shown.version))}
                  aria-labelledby={tabId('project-version', String(shown.version))}
                  className={styles.tabPanel}
                >
                  <EstimateVersion estimate={shown} />
                </div>
              </>
            ) : (
              <p className={styles.small}>{COPY.noVersions}</p>
            )}
          </div>
        </section>

        <HistoryPanel
          title={COPY.history}
          caption={COPY.historyCaption}
          rows={r.events.map(eventLine)}
          empty={COPY.noHistory}
        />
      </div>
    </>
  );
}
