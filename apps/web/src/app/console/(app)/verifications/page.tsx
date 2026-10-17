import { AdminVerificationList } from '@tatva/contracts';
import { ArrowRight } from 'lucide-react';
import type { Metadata } from 'next';
import { FilterTabs } from '@/components/admin/FilterTabs';
import { ActionLink } from '@/components/admin/OnlineOnly';
import { PageHeader } from '@/components/admin/PageHeader';
import { PageState } from '@/components/admin/PageState';
import { ButtonLink } from '@/components/ui/Button';
import { DataTable, noResults, type TableMessage } from '@/components/ui/DataTable';
import { adminGet } from '@/lib/admin-api';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import {
  apiQuery,
  casesText,
  clearHref,
  hasNextPage,
  isOpenTab,
  oldestInView,
  parseQueue,
  QUEUE_COPY,
  QUEUE_TABS,
  queueCaption,
  queueEmpty,
  queueHref,
  queueSignature,
  rangeText,
  tabHref,
  type QueueParams,
} from '@/lib/verification-queue';
import { queueColumns } from './columns';
import { QueueFrame, QueueWatcher } from './QueueClient';
import { QueueToolbar } from './QueueToolbar';
import styles from './queue.module.css';

export const metadata: Metadata = { title: 'Verifications' };

type Search = Record<string, string | string[] | undefined>;

const arrow = <ArrowRight size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />;

function emptyMessage(p: QueueParams): TableMessage {
  const e = queueEmpty(p);
  const clear = (
    <ButtonLink href={clearHref(p)} size="sm">
      Clear filters
    </ButtonLink>
  );
  switch (e.kind) {
    case 'search':
      return {
        kind: 'search',
        title: QUEUE_COPY.searchEmpty(e.q),
        line: QUEUE_COPY.searchLine,
        action: clear,
      };
    case 'filtered':
      return noResults(clearHref(p));
    case 'cleared':
      return {
        kind: 'cleared',
        title: QUEUE_COPY.cleared,
        line: QUEUE_COPY.clearedLine,
        action: (
          <ButtonLink href="/" size="sm">
            Back to Today
          </ButtonLink>
        ),
      };
    case 'needs_more_empty':
      return { kind: 'cleared', title: QUEUE_COPY.needsMoreEmpty };
    case 'decided_empty':
      return { kind: 'filtered', title: QUEUE_COPY.decidedEmpty };
  }
}

/**
 * ADM-03 Verification queue (tatva-admin-verification, prompt 33; P7-PLAN §7): Pending oldest
 * first with the age and the 24-hour mark, Needs more (the wait is on the professional), and the
 * decided tabs newest first. Tabs, Kind, the "Past 24 hours" chip, the search, the sort and the
 * page live in the URL. Opening the queue writes no audit row (VERIFY-008). Support has no
 * verification access: the forbidden page, and no case data is requested (D-P7-39).
 */
export default async function VerificationsPage({
  searchParams,
}: {
  searchParams: Promise<Search>;
}) {
  const me = await requireStaff();
  if (me.role === 'support') {
    return (
      <PageState
        eyebrow="Waiting on us"
        title={QUEUE_COPY.forbidden}
        action={{ href: '/', label: 'Back to Today' }}
        code="STAFF_ROLE_REQUIRED"
      >
        {QUEUE_COPY.forbiddenLine}
      </PageState>
    );
  }
  const p = parseQueue(await searchParams);
  const query = apiQuery(p);
  const res = await adminGet(`/verifications${query}`, AdminVerificationList);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  const list = res.ok ? res.data : null;
  const rows = list?.items ?? [];
  const oldest = oldestInView(p, rows);
  const open = isOpenTab(p.tab);
  const counts = list?.counts;

  return (
    <div className={styles.stack}>
      {list ? (
        <QueueWatcher query={query} signature={queueSignature(list)} oldestHref={oldest} />
      ) : null}
      <PageHeader
        eyebrow="Waiting on us"
        title="Verifications"
        actions={
          oldest ? (
            <ActionLink href={oldest} icon={arrow}>
              Open oldest
            </ActionLink>
          ) : undefined
        }
      />
      <FilterTabs
        label="Verification status"
        current={p.tab}
        tabs={QUEUE_TABS.map((t) => ({
          href: tabHref(p, t.value),
          label: t.label,
          value: t.value,
          count:
            counts && (t.value === 'pending' || t.value === 'needs_more')
              ? counts[t.value]
              : undefined,
        }))}
      />
      <QueueFrame>
        <DataTable
          caption={queueCaption(p, rows.length)}
          columns={queueColumns(p.tab)}
          rows={rows}
          rowKey={(r) => r.id}
          sort={open ? { key: 'waiting', dir: p.sort === 'waiting' ? 'desc' : 'asc' } : undefined}
          sortHref={
            open
              ? (_key, dir) =>
                  queueHref(p, { sort: dir === 'desc' ? 'waiting' : 'newest', page: 1 })
              : undefined
          }
          state={list ? 'ready' : 'error'}
          toolbar={<QueueToolbar params={p} />}
          resultCount={list ? casesText(list.total) : null}
          empty={emptyMessage(p)}
          error={{
            kind: 'error',
            title: QUEUE_COPY.loadFailed,
            line: QUEUE_COPY.loadFailedLine,
            action: (
              <ButtonLink href={queueHref(p)} size="sm">
                Try again
              </ButtonLink>
            ),
          }}
          pager={
            list
              ? {
                  range: rangeText(list.total, p.page, rows.length),
                  prevHref: p.page > 1 ? queueHref(p, { page: p.page - 1 }) : null,
                  nextHref: hasNextPage(list.total, p.page)
                    ? queueHref(p, { page: p.page + 1 })
                    : null,
                }
              : undefined
          }
        />
      </QueueFrame>
    </div>
  );
}
