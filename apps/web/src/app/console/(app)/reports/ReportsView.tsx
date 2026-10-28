'use client';

import {
  AdminReportList,
  type AdminModerationQueueItem,
  type ReportsFilter,
} from '@tatva/contracts';
import { CircleCheck, CircleMinus, TriangleAlert } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { FilterTabs } from '@/components/admin/FilterTabs';
import { LatePill } from '@/components/admin/Operations';
import { PageHeader } from '@/components/admin/PageHeader';
import consoleStyles from '@/components/admin/console.module.css';
import styles from '@/components/admin/operations.module.css';
import { Button, ButtonLink } from '@/components/ui/Button';
import { DataTable, type Column, type TableMessage } from '@/components/ui/DataTable';
import { SelectField } from '@/components/ui/Field';
import { Banner, StatusPill } from '@/components/ui/Status';
import { useOnline } from '@/components/ui/useOnline';
import { Tag } from '@/components/verification/Parts';
import { adminRead } from '@/lib/admin-client';
import { hrefWith, longDate } from '@/lib/admin-list';
import {
  heldName,
  REASON_WORD,
  rowName,
  subjectWord,
  TARGET_WORD,
  listPath,
  waitText,
  type QueueHeld,
  type QueueReport,
  type ReportsQuery,
} from '@/lib/moderation';
import { HeldImagePanel } from './HeldImagePanel';

const TABS: { label: string; value: ReportsFilter }[] = [
  { label: 'All', value: 'all' },
  { label: 'Reports', value: 'reports' },
  { label: 'Auto-hidden', value: 'auto_hidden' },
  { label: 'Held images', value: 'held_images' },
  { label: 'High severity', value: 'high_severity' },
  { label: 'Past 24 hours', value: 'past_sla' },
];

/** Tab empties (mod sheet "Tab empties", copy PROPOSED). */
const TAB_EMPTY: Partial<Record<ReportsFilter, string>> = {
  held_images: 'No images are held.',
  auto_hidden: 'Nothing is hidden pending review.',
  past_sla: 'Nothing has waited past 24 hours.',
  reports: 'No open reports.',
  high_severity: 'No high severity items.',
};

export const CAPTION = 'Reports and held images, open, most serious and oldest first';
export const REFRESH_FAILED = "We couldn't refresh reports. These rows may be out of date.";

const pageHref = (q: ReportsQuery) =>
  hrefWith('/reports', { ...q, filter: q.filter === 'all' ? undefined : q.filter });

type Item = AdminModerationQueueItem;
/** A message report's case asks about "this conversation" (mod sheet 270). */
const caseHref = (r: QueueReport) =>
  `/reports/${r.id}${r.target_type === 'message' ? '?t=message' : ''}`;
const keyOf = (i: Item) => (i.kind === 'report' ? i.id : `held-${i.file_id}`);

function Severity({ value }: { value: QueueReport['severity'] }) {
  if (value !== 'high') return <>{value === 'low' ? 'Low' : 'Normal'}</>;
  return (
    <span className={styles.inline}>
      <TriangleAlert size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
      High
    </span>
  );
}

/**
 * ADM-21 Reports queue (tatva-admin-moderation.html): one row per reported item, high severity
 * first then longest wait (D-P14-06), report rows and images held by the image check together.
 * Tabs and filters are URL state. A report row opens ADM-26; a held row opens the review panel
 * in place. The list is read again when the window regains focus; a failed refresh keeps the rows
 * under a warning. Keys j and k move, Enter opens, o opens the oldest (PROPOSED).
 */
export function ReportsView({
  query,
  initial,
  role,
}: {
  query: ReportsQuery;
  initial: AdminReportList;
  role: 'ops' | 'support' | 'super_admin';
}) {
  const router = useRouter();
  const online = useOnline();
  const [list, setList] = useState(initial);
  const [stale, setStale] = useState(false);
  const [held, setHeld] = useState<QueueHeld | null>(null);
  const decided = Boolean(query.status);
  const tab = query.filter ?? 'all';

  const refresh = useCallback(() => {
    adminRead(listPath(query), AdminReportList)
      .then((next) => {
        setList(next);
        setStale(false);
      })
      .catch(() => setStale(true));
  }, [query]);

  useEffect(() => {
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, [refresh]);

  const open = useCallback(
    (item: Item) => {
      if (!online) return;
      if (item.kind === 'held_image') setHeld(item);
      else router.push(caseHref(item));
    },
    [online, router],
  );

  // j, k and Enter move through rows; o opens the first row (the order is the priority).
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest('input, textarea, select') || document.querySelector('dialog[open]')) return;
      const rows = [...document.querySelectorAll<HTMLElement>('[data-queue-row]')];
      if (e.key === 'o' && list.data[0] && !decided) {
        open(list.data[0]);
        return;
      }
      if ((e.key !== 'j' && e.key !== 'k') || rows.length === 0) return;
      e.preventDefault();
      const i = rows.findIndex((r) => r === document.activeElement);
      const next = e.key === 'j' ? Math.min(rows.length - 1, i + 1) : Math.max(0, i - 1);
      rows[next]?.focus();
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [list, decided, open]);

  const typeCell = (i: Item) =>
    i.kind === 'held_image' ? (
      <span className={styles.inline}>
        <button
          type="button"
          data-queue-row=""
          className={consoleStyles.linkButton}
          aria-label={heldName(i)}
          aria-disabled={!online || undefined}
          onClick={() => open(i)}
        >
          Photo
        </button>
        <Tag>Held image</Tag>
      </span>
    ) : (
      <span className={styles.inline}>
        {online ? (
          <Link href={caseHref(i)} data-queue-row="" aria-label={rowName(i)}>
            {TARGET_WORD[i.target_type]}
          </Link>
        ) : (
          <span>{TARGET_WORD[i.target_type]}</span>
        )}
        {i.auto_hidden_at && !decided ? <Tag>Hidden pending review</Tag> : null}
      </span>
    );

  const columns: Column<Item>[] = [
    { key: 'type', label: 'Type', render: typeCell },
    {
      key: 'reason',
      label: 'Reason',
      render: (i) =>
        i.kind === 'held_image' ? (
          <span className={styles.recordTitle}>
            <span>Image check</span>
            <span className={styles.caption}>
              {i.context === 'cover' ? 'Profile image' : 'Portfolio photo'}
            </span>
          </span>
        ) : (
          REASON_WORD[i.reason]
        ),
    },
    {
      key: 'sev',
      label: 'Severity',
      render: (i) => (i.kind === 'held_image' ? '' : <Severity value={i.severity} />),
    },
    {
      key: 'subject',
      label: 'Subject',
      render: (i) => (i.kind === 'held_image' ? 'Professional' : subjectWord(i)),
    },
    {
      key: 'n',
      label: 'Reporters',
      align: 'end',
      render: (i) => (i.kind === 'held_image' ? '' : i.open_reports_on_target),
    },
    ...(decided
      ? [
          {
            key: 'reported',
            label: 'Reported',
            align: 'end' as const,
            render: (i: Item) => longDate(i.kind === 'report' ? i.created_at : i.held_at),
          },
          {
            key: 'status',
            label: <span className="visually-hidden">Status</span>,
            render: (i: Item) =>
              i.kind === 'report' && i.status === 'dismissed' ? (
                <StatusPill tone="neutral" icon={CircleMinus} label="Dismissed" />
              ) : (
                <StatusPill tone="success" icon={CircleCheck} label="Actioned" />
              ),
          },
        ]
      : [
          {
            key: 'wait',
            label: 'Waiting',
            align: 'end' as const,
            render: (i: Item) => waitText(i.age_s),
          },
          {
            key: 'mark',
            label: <span className="visually-hidden">Mark</span>,
            render: (i: Item) =>
              (i.kind === 'report' ? i.past_sla : i.age_s > 24 * 3600) ? <LatePill /> : null,
          },
          {
            key: 'handling',
            label: 'Handling',
            wide: true,
            render: (i: Item) =>
              i.kind === 'report' && i.assigned_staff ? `In review: ${i.assigned_staff.name}` : '',
          },
        ]),
  ];

  const hasFilters = Boolean(query.target_type || query.reason);
  const empty: TableMessage = hasFilters
    ? {
        kind: 'filtered',
        title: 'No results for these filters',
        action: (
          <ButtonLink href={pageHref({ filter: query.filter, status: query.status })} size="sm">
            Clear filters
          </ButtonLink>
        ),
      }
    : decided
      ? { kind: 'search', title: 'No decided reports yet.' }
      : tab === 'all'
        ? {
            kind: 'cleared',
            title: 'No open reports.',
            line: 'New reports appear here.',
            action: (
              <ButtonLink href="/" variant="secondary" size="sm">
                Back to Today
              </ButtonLink>
            ),
          }
        : { kind: 'search', title: TAB_EMPTY[tab] ?? 'Nothing here.' };

  const n = list.data.length;
  const noun =
    tab === 'held_images' ? (n === 1 ? 'held image' : 'held images') : n === 1 ? 'item' : 'items';
  const select = (key: keyof ReportsQuery, value: string) =>
    router.push(pageHref({ ...query, cursor: undefined, [key]: value || undefined }));

  return (
    <>
      <PageHeader
        eyebrow="Waiting on us"
        title="Reports"
        actions={
          !decided && list.data.length > 0 ? (
            <Button
              size="sm"
              variant={held ? 'secondary' : 'primary'}
              disabled={!online}
              onClick={() => open(list.data[0]!)}
            >
              Open oldest
            </Button>
          ) : null
        }
      />
      <div className={styles.stack}>
        {decided ? null : (
          <FilterTabs
            label="Reports"
            current={tab}
            tabs={TABS.map((t) => ({
              href: pageHref({ ...query, cursor: undefined, filter: t.value }),
              label: t.label,
              value: t.value,
              count: list.counts[t.value],
            }))}
          />
        )}
        <div className={styles.filters}>
          <SelectField
            label="Status"
            value={query.status ?? ''}
            disabled={!online}
            onChange={(e) => select('status', e.target.value)}
          >
            <option value="">Open and in review</option>
            <option value="actioned">Actioned</option>
            <option value="dismissed">Dismissed</option>
          </SelectField>
          <SelectField
            label="Type"
            value={query.target_type ?? ''}
            disabled={!online}
            onChange={(e) => select('target_type', e.target.value)}
          >
            <option value="">All</option>
            {Object.entries(TARGET_WORD).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </SelectField>
          <SelectField
            label="Reason"
            value={query.reason ?? ''}
            disabled={!online}
            onChange={(e) => select('reason', e.target.value)}
          >
            <option value="">All</option>
            {Object.entries(REASON_WORD).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </SelectField>
          {hasFilters ? (
            <ButtonLink
              href={pageHref({ filter: query.filter, status: query.status })}
              variant="tertiary"
              size="sm"
            >
              Clear filters
            </ButtonLink>
          ) : null}
          <span className={styles.caption} role="status">
            {decided ? `${n} report${n === 1 ? '' : 's'}` : `${n} ${noun}`}
          </span>
        </div>
        {stale ? (
          <Banner
            tone="warning"
            title={REFRESH_FAILED}
            action={
              <Button variant="tertiary" size="sm" onClick={refresh}>
                Try again
              </Button>
            }
          />
        ) : null}
        <DataTable
          caption={decided ? `Reports, ${query.status}` : CAPTION}
          columns={columns}
          rows={list.data}
          rowKey={keyOf}
          empty={empty}
          pager={
            list.next_cursor || query.cursor
              ? {
                  range: `${n} on this page`,
                  prevHref: query.cursor ? pageHref({ ...query, cursor: undefined }) : null,
                  nextHref: list.next_cursor
                    ? pageHref({ ...query, cursor: list.next_cursor })
                    : null,
                }
              : undefined
          }
        />
        {decided ? null : (
          <p className={styles.caption}>
            Keys: j and k move through rows, Enter opens the row, o opens the oldest.
          </p>
        )}
      </div>
      {held ? (
        <HeldImagePanel
          key={held.file_id}
          item={held}
          role={role}
          onClose={() => setHeld(null)}
          onDone={() => {
            setHeld(null);
            router.refresh();
            refresh();
          }}
        />
      ) : null}
    </>
  );
}
