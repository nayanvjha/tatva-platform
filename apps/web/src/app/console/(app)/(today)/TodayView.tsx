'use client';

import { CircleCheck, RefreshCw } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { MaintenanceControl } from '@/components/admin/MaintenanceControl';
import {
  LatePill,
  MiniTable,
  Region,
  RegionError,
  type MiniColumn,
} from '@/components/admin/Operations';
import { PageHeader } from '@/components/admin/PageHeader';
import styles from '@/components/admin/operations.module.css';
import { Button } from '@/components/ui/Button';
import { Banner } from '@/components/ui/Status';
import { useOnline } from '@/components/ui/useOnline';
import { Tag } from '@/components/verification/Parts';
import { adminRead } from '@/lib/admin-client';
import {
  countLine,
  SECTION_HREF,
  SECTION_TITLE,
  seeAll,
  TODAY_COPY,
  todayAge,
  todaySections,
  todaySentence,
  updatedAt,
  type TodaySection,
} from '@/lib/operations';
import { loadToday, type QueueHeld, type QueueReport, type TodayData } from '@/lib/today';
import type { AdminVerificationRow } from '@tatva/contracts';

const LATE_HEAD = <span className="visually-hidden">Lateness</span>;

const TARGET_WORD: Record<QueueReport['target_type'], string> = {
  user: 'Account',
  message: 'Message',
  portfolio_project: 'Project',
  portfolio_image: 'Photo',
  board: 'Board',
  ai_output: 'AI design',
  library_design: 'Library design',
  plan_comment: 'Plan comment',
};
const REPORT_REASON: Record<QueueReport['reason'], string> = {
  spam: 'Spam',
  abuse: 'Abuse',
  fake: 'Not genuine',
  copyright: 'Copyright',
  inappropriate: 'Inappropriate',
  other: 'Other',
};
const hoursText = (s: number) => {
  const h = Math.floor(s / 3600);
  return h < 1 ? `${Math.floor(s / 60)} minutes` : `${h} hour${h === 1 ? '' : 's'}`;
};

/** One openable row on Today, in reading order across sections (j, k, Enter). */
interface ItemRow {
  key: string;
  href: string;
  name: string;
}

function verificationRows(rows: AdminVerificationRow[]): ItemRow[] {
  return rows.map((r) => ({
    key: `v-${r.id}`,
    href: `/verifications/${r.id}`,
    name: `${r.professional.display_name}, ${r.professional.primary_category.name}, ${
      r.kind === 're_review' ? 're-review' : 'initial'
    }, waiting ${hoursText(r.waiting_s)}${r.sla_breached ? ', past 24 hours' : ''}`,
  }));
}

const reportHref = (r: QueueReport) =>
  `/reports/${r.id}${r.target_type === 'message' ? '?t=message' : ''}`;
const HELD_HREF = SECTION_HREF.held_images;

/**
 * ADM-02 Today (tatva-admin-operations.html): one sentence, then a ledger of the queues this role
 * works with each queue's count, oldest age, lateness and up to five oldest items, then for Super
 * admin the maintenance region. Refresh re-reads in place; a failed refresh keeps the numbers
 * with their time and says they may be out of date. Keys j and k move across item rows, Enter
 * opens, o opens the oldest (PROPOSED).
 */
export function TodayView({
  role,
  initial,
}: {
  role: 'ops' | 'support' | 'super_admin';
  initial: TodayData;
}) {
  const router = useRouter();
  const online = useOnline();
  const [data, setData] = useState(initial);
  const [stale, setStale] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [focused, setFocused] = useState<string | null>(null);
  const d = data.dashboard;
  const sections = todaySections(d, role);
  const sentence = todaySentence(sections);
  const total = sections.reduce((n, s) => n + (s.failed ? 0 : s.count), 0);
  const cleared = total === 0 && sections.every((s) => !s.failed);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    const next = await loadToday((path, schema) => adminRead(path, schema).catch(() => null), role);
    setRefreshing(false);
    if (next) {
      setData(next);
      setStale(false);
    } else setStale(true);
  }, [role]);

  const items = useMemo<ItemRow[]>(
    () => [
      ...verificationRows(data.verifications),
      ...data.reports.map((r) => ({
        key: `r-${r.id}`,
        href: reportHref(r),
        name: `${TARGET_WORD[r.target_type]} report, ${REPORT_REASON[r.reason]}, waiting ${hoursText(r.age_s)}`,
      })),
      ...data.held.map((h) => ({
        key: `h-${h.file_id}`,
        href: HELD_HREF,
        name: `Held image, waiting ${hoursText(h.age_s)}`,
      })),
    ],
    [data],
  );

  const oldest = useMemo(() => oldestTarget(sections, data), [sections, data]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const t = e.target as HTMLElement | null;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (t?.closest('input, textarea, select, [contenteditable], dialog[open]')) return;
      if (document.querySelector('dialog[open]')) return;
      if (e.key === 'o' && oldest && online) {
        router.push(oldest.href);
        return;
      }
      if (e.key !== 'j' && e.key !== 'k' && e.key !== 'Enter') return;
      if (items.length === 0) return;
      const i = items.findIndex((r) => r.key === focused);
      if (e.key === 'Enter') {
        if (i >= 0 && online) router.push(items[i]!.href);
        return;
      }
      e.preventDefault();
      const next = e.key === 'j' ? Math.min(items.length - 1, i + 1) : Math.max(0, i - 1);
      const row = items[next]!;
      setFocused(row.key);
      document.querySelector<HTMLAnchorElement>(`[data-row="${row.key}"] a`)?.focus();
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [items, focused, oldest, online, router]);

  const header = (
    <PageHeader
      eyebrow="Waiting on us"
      title="Today"
      actions={
        <span className={styles.headActions}>
          <span className={styles.caption}>{updatedAt(d.generated_at, stale)}</span>
          <Button
            variant="tertiary"
            size="sm"
            icon={
              refreshing ? undefined : (
                <RefreshCw size={16} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
              )
            }
            loading={refreshing}
            loadingLabel="Refreshing"
            disabled={!online}
            onClick={() => void refresh()}
          >
            Refresh
          </Button>
          {oldest && !cleared ? (
            <Button
              size="sm"
              disabled={!online}
              aria-label={`Open oldest: ${oldest.label}`}
              onClick={() => router.push(oldest.href)}
            >
              Open oldest
            </Button>
          ) : null}
        </span>
      }
    />
  );

  const retry = (
    <Button variant="secondary" size="sm" disabled={!online} onClick={() => void refresh()}>
      Try again
    </Button>
  );

  return (
    <>
      {header}
      <div className={styles.today}>
        {stale ? (
          <Banner
            tone="warning"
            title={TODAY_COPY.refreshFailed}
            action={
              <Button variant="tertiary" size="sm" onClick={() => void refresh()}>
                Try again
              </Button>
            }
          />
        ) : null}
        <p className={styles.sentence}>{sentence}</p>
        {cleared ? (
          <section className={styles.region} aria-label="All clear">
            <div className={styles.regionBody} style={{ paddingTop: 'var(--tv-space-16)' }}>
              <p className={styles.inline}>
                <CircleCheck size={20} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
                <span className={styles.label}>{TODAY_COPY.cleared}</span>
              </p>
              <p className={styles.small}>{TODAY_COPY.clearedLine}</p>
            </div>
          </section>
        ) : (
          sections.map((s) => (
            <Section key={s.queue} section={s} data={data} focused={focused} retry={retry} />
          ))
        )}
        {d.category_density && d.category_density.length > 0 ? (
          <Density rows={d.category_density} />
        ) : null}
        {data.maintenance ? <MaintenanceControl initial={data.maintenance} /> : null}
        {items.length > 0 ? (
          <p className={styles.caption}>
            Keys: j and k move through item rows across sections, Enter opens, o opens the oldest.
          </p>
        ) : null}
      </div>
    </>
  );
}

function Section({
  section: s,
  data,
  focused,
  retry,
}: {
  section: TodaySection;
  data: TodayData;
  focused: string | null;
  retry: React.ReactNode;
}) {
  const title = SECTION_TITLE[s.queue];
  if (s.failed) {
    return (
      <Region
        title={title}
        href={SECTION_HREF[s.queue]}
        body={<RegionError text={TODAY_COPY.sectionFailed(title)} action={retry} />}
      />
    );
  }
  const rowAttr = (key: string) => ({ 'data-row': key });
  const table =
    s.count === 0 ? undefined : s.queue === 'verifications' && data.verifications.length > 0 ? (
      <MiniTable
        caption="Oldest verifications"
        columns={VERIFICATION_COLUMNS}
        rows={data.verifications}
        rowKey={(r) => `v-${r.id}`}
        focusedKey={focused}
        rowProps={(r) => rowAttr(`v-${r.id}`)}
      />
    ) : s.queue === 'reports' && data.reports.length > 0 ? (
      <MiniTable
        caption="Oldest reports"
        columns={REPORT_COLUMNS}
        rows={data.reports}
        rowKey={(r) => `r-${r.id}`}
        focusedKey={focused}
        rowProps={(r) => rowAttr(`r-${r.id}`)}
      />
    ) : s.queue === 'held_images' && data.held.length > 0 ? (
      <MiniTable
        caption="Oldest held images"
        columns={HELD_COLUMNS}
        rows={data.held}
        rowKey={(h) => `h-${h.file_id}`}
        focusedKey={focused}
        rowProps={(h) => rowAttr(`h-${h.file_id}`)}
      />
    ) : undefined;
  return (
    <Region
      title={title}
      href={SECTION_HREF[s.queue]}
      line={countLine(s)}
      late={s.late}
      table={table}
      foot={s.count > 0 ? { href: SECTION_HREF[s.queue], label: seeAll(s) } : undefined}
    />
  );
}

const lateCell = (late: boolean) => (late ? <LatePill /> : null);

const VERIFICATION_COLUMNS: MiniColumn<AdminVerificationRow>[] = [
  {
    key: 'who',
    label: 'Professional',
    render: (r) => (
      <Link href={`/verifications/${r.id}`} aria-label={verificationRows([r])[0]!.name}>
        {r.professional.display_name}
      </Link>
    ),
  },
  { key: 'cat', label: 'Main category', render: (r) => r.professional.primary_category.name },
  { key: 'kind', label: 'Kind', render: (r) => (r.kind === 're_review' ? 'Re-review' : 'Initial') },
  { key: 'age', label: 'Waiting', end: true, render: (r) => todayAge(r.waiting_s) },
  { key: 'late', label: LATE_HEAD, render: (r) => lateCell(r.sla_breached) },
];

const REPORT_COLUMNS: MiniColumn<QueueReport>[] = [
  {
    key: 'type',
    label: 'Type',
    render: (r) => (
      <span className={styles.inline}>
        <Link href={reportHref(r)}>{TARGET_WORD[r.target_type]}</Link>
        {r.auto_hidden_at ? <Tag>Hidden pending review</Tag> : null}
      </span>
    ),
  },
  { key: 'reason', label: 'Reason', render: (r) => REPORT_REASON[r.reason] },
  { key: 'n', label: 'Reporters', end: true, render: (r) => r.open_reports_on_target },
  { key: 'age', label: 'Waiting', end: true, render: (r) => todayAge(r.age_s) },
  { key: 'late', label: LATE_HEAD, render: (r) => lateCell(r.past_sla) },
];

const HELD_COLUMNS: MiniColumn<QueueHeld>[] = [
  {
    key: 'what',
    label: 'Image',
    render: (h) => (
      <Link href={HELD_HREF}>{h.context === 'cover' ? 'Profile image' : 'Portfolio photo'}</Link>
    ),
  },
  { key: 'age', label: 'Waiting', end: true, render: (h) => todayAge(h.age_s) },
  { key: 'late', label: LATE_HEAD, render: (h) => lateCell(h.age_s > 24 * 3600) },
];

function Density({ rows }: { rows: NonNullable<TodayData['dashboard']['category_density']> }) {
  return (
    <Region
      title="Verified professionals by category"
      table={
        <MiniTable
          caption="Verified professionals by category"
          columns={[
            { key: 'name', label: 'Category', render: (r) => r.name },
            { key: 'v', label: 'Verified', end: true, render: (r) => r.verified },
            { key: 'p', label: 'Pending', end: true, render: (r) => r.pending },
            {
              key: 't',
              label: 'Target',
              end: true,
              render: (r) => (r.target_count === null ? '' : r.target_count),
            },
          ]}
          rows={rows}
          rowKey={(r) => r.category_id}
        />
      }
    />
  );
}

/** Where "Open oldest" goes and its accessible name ("verification, Anil Verma Interiors, waiting 31 hours"). */
function oldestTarget(
  sections: TodaySection[],
  data: TodayData,
): { href: string; label: string } | null {
  const top = sections
    .filter((s) => !s.failed && s.count > 0 && s.oldestAge !== null)
    .sort((a, b) => b.oldestAge! - a.oldestAge!)[0];
  if (!top) return null;
  const wait = `waiting ${hoursText(top.oldestAge!)}`;
  if (top.queue === 'verifications') {
    const v = [...data.verifications].sort((a, b) => b.waiting_s - a.waiting_s)[0];
    return v
      ? {
          href: `/verifications/${v.id}`,
          label: `verification, ${v.professional.display_name}, ${wait}`,
        }
      : { href: '/verifications', label: `verification, ${wait}` };
  }
  if (top.queue === 'reports') {
    const r = [...data.reports].sort((a, b) => b.age_s - a.age_s)[0];
    return r
      ? { href: reportHref(r), label: `report, ${REPORT_REASON[r.reason]}, ${wait}` }
      : { href: '/reports', label: `report, ${wait}` };
  }
  return { href: HELD_HREF, label: `held image, ${wait}` };
}
