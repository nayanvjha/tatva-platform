import type { AdminOverdueIssue } from '@tatva/contracts';
import { Icon } from '@tatva/icons/web';
import Link from 'next/link';
import { AuditedNotice, MiniTable, Panel } from '@/components/admin/Operations';
import styles from '@/components/admin/operations.module.css';
import { Button } from '@/components/ui/Button';
import { Tag } from '@/components/verification/Parts';
import {
  ISSUE_KIND_LABEL,
  ISSUE_SEVERITY_LABEL,
  ISSUE_STATUS_LABEL,
  overdueText,
  sideLabel,
} from '@/lib/project-record-admin';
import { dateInWords } from '../[id]/ProjectRecordView';

export const OVERDUE_COPY = {
  eyebrow: 'Records',
  title: 'Overdue snags and issues',
  intro:
    'Snags and issues past their due date in India time and not yet accepted, on every job. Most days overdue first. Read only: staff cannot change a snag.',
  recorded: (reason: string) => `Opening this list was recorded with your reason: ${reason}.`,
  empty: 'Nothing is overdue.',
  failed: 'The list could not be loaded. Nothing was changed. Try again.',
  more: 'Load more',
  loadingMore: 'Loading',
  moreFailed: 'More could not be loaded. Try again.',
} as const;

const COLUMNS = [
  {
    key: 'overdue',
    label: 'Overdue',
    render: (i: AdminOverdueIssue) => overdueText(i.days_overdue),
  },
  {
    key: 'title',
    label: 'Snag or issue',
    render: (i: AdminOverdueIssue) => (
      <span style={{ display: 'grid' }}>
        <span>{i.title}</span>
        <span className={styles.caption}>{ISSUE_KIND_LABEL[i.kind]}</span>
      </span>
    ),
  },
  {
    key: 'job',
    label: 'Job',
    render: (i: AdminOverdueIssue) => (
      <Link href={`/projects/${i.project_id}`}>{i.project_title}</Link>
    ),
  },
  {
    key: 'severity',
    label: 'Severity',
    render: (i: AdminOverdueIssue) => ISSUE_SEVERITY_LABEL[i.severity],
  },
  {
    key: 'status',
    label: 'Status',
    render: (i: AdminOverdueIssue) => ISSUE_STATUS_LABEL[i.status],
  },
  { key: 'owner', label: 'Owner', render: (i: AdminOverdueIssue) => sideLabel(i.owner) },
  { key: 'due', label: 'Due', render: (i: AdminOverdueIssue) => dateInWords(i.due_date) },
];

/**
 * ADM-PR-02 body (W4.01, layout PROPOSED): the overdue rows in the order the API returns them (most
 * days overdue first), each linked to its job's record. The only control is Load more.
 */
export function OverdueIssuesView({
  rows,
  reason,
  hasMore,
  loadingMore,
  moreFailed,
  onMore,
}: {
  rows: AdminOverdueIssue[];
  reason: string | null;
  hasMore: boolean;
  loadingMore: boolean;
  moreFailed: boolean;
  onMore: () => void;
}) {
  return (
    <section
      className={styles.stack}
      aria-labelledby="overdue-issues-title"
      data-screen="ADM-PR-02"
    >
      <p className={styles.crumbs}>{OVERDUE_COPY.eyebrow}</p>
      <h1 id="overdue-issues-title" className="t-title-1">
        {OVERDUE_COPY.title}
      </h1>
      <div className={styles.inline}>
        <Tag>
          <Icon name="locked" px={12} /> Read only
        </Tag>
      </div>
      {reason ? <AuditedNotice>{OVERDUE_COPY.recorded(reason)}</AuditedNotice> : null}
      <p className={styles.small}>{OVERDUE_COPY.intro}</p>
      {rows.length === 0 ? (
        <p className={styles.small} data-testid="overdue-empty">
          {OVERDUE_COPY.empty}
        </p>
      ) : (
        <Panel title={`Overdue (${rows.length}${hasMore ? ' so far' : ''})`} table>
          <MiniTable
            caption="Overdue snags and issues, most days overdue first"
            columns={COLUMNS}
            rows={rows}
            rowKey={(i) => i.id}
          />
        </Panel>
      )}
      {hasMore ? (
        <div>
          <Button variant="secondary" size="sm" disabled={loadingMore} onClick={onMore}>
            {loadingMore ? OVERDUE_COPY.loadingMore : OVERDUE_COPY.more}
          </Button>
        </div>
      ) : null}
      {moreFailed ? <p role="alert">{OVERDUE_COPY.moreFailed}</p> : null}
    </section>
  );
}
