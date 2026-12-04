import type { AdminProjectRecord, Estimate, EstimateLine, MilestoneStatus } from '@tatva/contracts';
import { Icon } from '@tatva/icons/web';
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
  EXPORT_STATUS_LABEL,
  CLOSURE_ITEM_LABEL,
  closureStateText,
  handoverResultText,
  notDoneText,
  inr,
  ISSUE_KIND_LABEL,
  ISSUE_SEVERITY_LABEL,
  ISSUE_STATUS_LABEL,
  issueChangeLine,
  linesCheckedText,
  outstandingText,
  overdueText,
  PROJECT_ADMIN_COPY as COPY,
  PROJECT_STATUS_LABEL,
  quantityText,
  sideLabel,
  specText,
  totalsMatch,
  totalsRows,
  versionLabel,
} from '@/lib/project-record-admin';

const STATUS_ICON = {
  proposed: 'status-pending',
  active: 'status-success',
  handover: 'status-pending',
  closed: 'status-not-started',
  cancelled: 'status-blocked',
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

// ---------------------------------------------------------------------------------------------
// W4.04 agreed milestones, read only (no photos for staff)

type AdminMilestone = AdminProjectRecord['milestones'][number];

const MONTHS = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
];

/** "12 December 2026" from "2026-12-12". */
export function dateInWords(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  const month = m ? MONTHS[Number(m[2]) - 1] : undefined;
  return m && month ? `${Number(m[3])} ${month} ${m[1]}` : iso;
}

export const MILESTONE_STATUS_LABEL: Record<MilestoneStatus, string> = {
  planned: 'Planned',
  in_progress: 'In progress',
  submitted: 'Submitted, waiting for the homeowner',
  confirmed: 'Confirmed by the homeowner',
  issue_raised: 'Issue raised',
  withdrawn: 'Withdrawn by a later version',
};

/** "Moved 2 times, 22 days later in all", or "Not moved". */
export function slipText(slip: AdminMilestone['slip']): string {
  if (slip.moves === 0 && slip.days === 0) return 'Not moved';
  const times = `${slip.moves} ${slip.moves === 1 ? 'time' : 'times'}`;
  if (slip.days === 0) return `Moved ${times}, same date in all`;
  const d = Math.abs(slip.days);
  return `Moved ${times}, ${d} ${d === 1 ? 'day' : 'days'} ${slip.days > 0 ? 'later' : 'earlier'} in all`;
}

const MILESTONE_COLUMNS = [
  { key: 'seq', label: 'Stage', render: (m: AdminMilestone) => m.seq },
  {
    key: 'title',
    label: 'Milestone',
    render: (m: AdminMilestone) => (
      <span style={{ display: 'grid' }}>
        <span>{m.title}</span>
        {m.agreed_condition.trim() ? (
          <span className={styles.caption}>{m.agreed_condition}</span>
        ) : null}
      </span>
    ),
  },
  { key: 'planned', label: 'Planned', render: (m: AdminMilestone) => dateInWords(m.planned_date) },
  { key: 'current', label: 'Current date', render: (m: AdminMilestone) => dateInWords(m.due_date) },
  {
    key: 'status',
    label: 'Status',
    render: (m: AdminMilestone) => MILESTONE_STATUS_LABEL[m.status],
  },
  { key: 'slip', label: 'Moves', render: (m: AdminMilestone) => slipText(m.slip) },
  {
    key: 'amount',
    label: 'Agreed amount',
    end: true,
    render: (m: AdminMilestone) =>
      m.agreed_amount_paise === null ? 'None' : inr(m.agreed_amount_paise),
  },
];

/** The agreed timeline with each date history, read only. Photos stay with the two people. */
export function MilestonesSection({ milestones }: { milestones: AdminMilestone[] }) {
  const list = [...milestones].sort((a, b) => a.seq - b.seq);
  const moved = list.filter((m) => m.date_changes.length > 0);
  return (
    <section className={styles.region} aria-label="Milestones" data-section="milestones">
      <div className={styles.regionHead}>
        <h2>Milestones</h2>
        <span className={styles.small}>Read only. Photos are not shown to staff.</span>
      </div>
      <div className={styles.regionBody}>
        {list.length === 0 ? (
          <p className={styles.small}>No milestones on this project.</p>
        ) : (
          <div className={styles.stack}>
            <Panel title={`Timeline (${list.length})`} table>
              <MiniTable
                caption="Agreed milestones"
                columns={MILESTONE_COLUMNS}
                rows={list}
                rowKey={(m) => m.id}
              />
            </Panel>
            {moved.map((m) => (
              <Panel key={m.id} title={`Date history: ${m.title}`}>
                <ul className={styles.small}>
                  {m.date_changes.map((c) => (
                    <li key={c.created_at}>
                      Moved from {dateInWords(c.from_date)} to {dateInWords(c.to_date)}: {c.reason}{' '}
                      ({dateTime(c.created_at)})
                    </li>
                  ))}
                </ul>
              </Panel>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// W4.01 snag list, read only (photo counts; the photos stay with the two people)

type AdminIssue = AdminProjectRecord['issues'][number];

const photoCount = (n: number) => `${n} ${n === 1 ? 'photo' : 'photos'}`;

const ISSUE_COLUMNS = [
  { key: 'kind', label: 'Kind', render: (i: AdminIssue) => ISSUE_KIND_LABEL[i.kind] },
  {
    key: 'title',
    label: 'Title',
    render: (i: AdminIssue) => (
      <span style={{ display: 'grid' }}>
        <span>{i.title}</span>
        {i.room?.name || i.location_note ? (
          <span className={styles.caption}>{i.room?.name || i.location_note}</span>
        ) : null}
      </span>
    ),
  },
  {
    key: 'severity',
    label: 'Severity',
    render: (i: AdminIssue) => ISSUE_SEVERITY_LABEL[i.severity],
  },
  { key: 'status', label: 'Status', render: (i: AdminIssue) => ISSUE_STATUS_LABEL[i.status] },
  { key: 'owner', label: 'Owner', render: (i: AdminIssue) => sideLabel(i.owner) },
  { key: 'due', label: 'Due', render: (i: AdminIssue) => dateInWords(i.due_date) },
  {
    key: 'overdue',
    label: 'Overdue',
    render: (i: AdminIssue) => (i.overdue ? overdueText(i.days_overdue) : 'Not overdue'),
  },
  {
    key: 'photos',
    label: 'Photos',
    render: (i: AdminIssue) =>
      `${photoCount(i.report_photo_count)} reported, ${photoCount(i.fix_photo_count)} of the fix`,
  },
  {
    key: 'reopened',
    label: 'Reopened',
    end: true,
    render: (i: AdminIssue) => (i.reopen_count === 0 ? 'Never' : `${i.reopen_count}`),
  },
];

/** Every snag and issue with its status history, read only. Photos are not shown to staff. */
export function IssuesSection({ issues }: { issues: AdminIssue[] }) {
  return (
    <section className={styles.region} aria-label="Snags and issues" data-section="issues">
      <div className={styles.regionHead}>
        <h2>Snags and issues</h2>
        <span className={styles.small}>Read only. Photos are counted, not shown to staff.</span>
      </div>
      <div className={styles.regionBody}>
        {issues.length === 0 ? (
          <p className={styles.small}>No snags or issues on this project.</p>
        ) : (
          <div className={styles.stack}>
            <Panel title={`Snags and issues (${issues.length})`} table>
              <MiniTable
                caption="Snags and issues on this project"
                columns={ISSUE_COLUMNS}
                rows={issues}
                rowKey={(i) => i.id}
              />
            </Panel>
            {issues.map((i) => (
              <Panel key={i.id} title={`Status history: ${i.title}`}>
                {i.history.length === 0 ? (
                  <p className={styles.small}>Nothing recorded yet.</p>
                ) : (
                  <ul className={styles.small}>
                    {i.history.map((c, n) => (
                      <li key={`${c.created_at}:${n}`}>
                        {issueChangeLine(c)} ({dateTime(c.created_at)})
                      </li>
                    ))}
                  </ul>
                )}
                {i.resolution_note ? (
                  <p className={styles.caption}>How it was fixed: {i.resolution_note}</p>
                ) : null}
              </Panel>
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// W4.02 structured handover, read only (no pack download for staff)

type AdminHandover = NonNullable<AdminProjectRecord['handover']>;
type AdminHandoverLine = AdminHandover['lines'][number];

const HANDOVER_COLUMNS = [
  { key: 'room', label: 'Room', render: (l: AdminHandoverLine) => l.room ?? 'Whole job' },
  { key: 'label', label: 'Line', render: (l: AdminHandoverLine) => l.label },
  { key: 'quantity', label: 'Quantity', render: (l: AdminHandoverLine) => quantityText(l) },
  {
    key: 'result',
    label: 'Result',
    render: (l: AdminHandoverLine) => handoverResultText(l.result),
  },
  {
    key: 'changed',
    label: 'Changed',
    render: (l: AdminHandoverLine) =>
      l.changed_in_version === null ? 'Unchanged' : `In version ${l.changed_in_version}`,
  },
  {
    key: 'note',
    label: 'Note',
    end: true,
    render: (l: AdminHandoverLine) => l.note ?? 'None',
  },
];

/** When handover was asked for, the line checks, what is outstanding and the latest pack status. */
export function HandoverSection({ handover }: { handover: AdminProjectRecord['handover'] }) {
  return (
    <section className={styles.region} aria-label="Handover" data-section="handover">
      <div className={styles.regionHead}>
        <h2>Handover</h2>
        <span className={styles.small}>
          Read only. The handover pack stays with the two people.
        </span>
      </div>
      <div className={styles.regionBody}>
        {handover === null ? (
          <p className={styles.small}>Handover has not been asked for on this project.</p>
        ) : (
          <div className={styles.stack}>
            <KeyValues
              rows={[
                ['Asked for', dateTime(handover.requested_at)],
                ['Lines checked', linesCheckedText(handover.lines)],
                ['Outstanding', outstandingText(handover.outstanding_count)],
                [
                  'Latest handover pack',
                  handover.latest_export_status === null
                    ? 'None made'
                    : EXPORT_STATUS_LABEL[handover.latest_export_status],
                ],
              ]}
            />
            {handover.lines.length > 0 ? (
              <Panel title={`Line check (${handover.lines.length})`} table>
                <MiniTable
                  caption="Handover line check"
                  columns={HANDOVER_COLUMNS}
                  rows={[...handover.lines].sort((a, b) => a.line_no - b.line_no)}
                  rowKey={(l) => l.line_key}
                />
              </Panel>
            ) : null}
          </div>
        )}
      </div>
    </section>
  );
}

// ---------------------------------------------------------------------------------------------
// W4.03 controlled job closure, read only (staff never close or reopen, D-PR-18)

type AdminClosure = NonNullable<AdminProjectRecord['closure']>;
type AdminClosureItem = AdminClosure['items'][number];

const CLOSURE_COLUMNS = [
  {
    key: 'kind',
    label: 'Check',
    render: (i: AdminClosureItem) => CLOSURE_ITEM_LABEL[i.kind],
  },
  { key: 'label', label: 'Item', render: (i: AdminClosureItem) => (i.id ? i.label : 'Whole job') },
  { key: 'done', label: 'Done', render: (i: AdminClosureItem) => (i.done ? 'Yes' : 'No') },
  {
    key: 'status',
    label: 'State',
    end: true,
    render: (i: AdminClosureItem) => (i.status ? i.status.replace(/_/g, ' ') : 'None'),
  },
];

/** The closure list: what the job needs before the homeowner can accept handover, and when she did. */
export function ClosureSection({
  status,
  closedAt,
  closure,
}: {
  status: AdminProjectRecord['status'];
  closedAt: string | null;
  closure: AdminProjectRecord['closure'];
}) {
  return (
    <section className={styles.region} aria-label="Closure" data-section="closure">
      <div className={styles.regionHead}>
        <h2>Closure</h2>
        <span className={styles.small}>
          Read only. Only the homeowner closes a job, by accepting handover.
        </span>
      </div>
      <div className={styles.regionBody}>
        {closure === null ? (
          <p className={styles.small}>The closure list starts once handover is asked for.</p>
        ) : (
          <div className={styles.stack}>
            <KeyValues
              rows={[
                ['State', closureStateText(status, closure)],
                ['Closed', closedAt ? dateTime(closedAt) : 'Not closed'],
                [
                  'Handover accepted',
                  closure.approved_at ? dateTime(closure.approved_at) : 'Not yet',
                ],
                ['Lines marked not done', notDoneText(closure.not_done_count)],
              ]}
            />
            <Panel title={`Closure list (${closure.items.length})`} table>
              <MiniTable
                caption="Closure list"
                columns={CLOSURE_COLUMNS}
                rows={closure.items}
                rowKey={(i) => `${i.kind}:${i.id ?? ''}`}
              />
            </Panel>
          </div>
        )}
      </div>
    </section>
  );
}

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
              <Icon name="locked" px={12} /> Read only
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

        <MilestonesSection milestones={r.milestones} />

        <IssuesSection issues={r.issues} />

        <HandoverSection handover={r.handover} />
        <ClosureSection status={r.status} closedAt={r.closed_at} closure={r.closure} />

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
