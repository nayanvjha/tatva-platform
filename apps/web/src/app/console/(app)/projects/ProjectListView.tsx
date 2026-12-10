import type { AdminProjectBrowseItem, Locality, ProjectStatus } from '@tatva/contracts';
import { Icon } from '@tatva/icons/web';
import Link from 'next/link';
import { AuditedNotice, MiniTable, Panel } from '@/components/admin/Operations';
import styles from '@/components/admin/operations.module.css';
import { Button } from '@/components/ui/Button';
import { Field, SelectField } from '@/components/ui/Field';
import { Tag } from '@/components/verification/Parts';
import { PROJECT_STATUS_LABEL } from '@/lib/project-record-admin';

export interface ProjectFilters {
  status?: ProjectStatus;
  locality_id?: string;
  created_from?: string;
  created_to?: string;
}

export const PROJECT_LIST_COPY = {
  eyebrow: 'Records',
  title: 'Projects',
  intro:
    'Every job between a homeowner and a professional, newest first. Filter by status, area or the date it was created (India time). Open one to read its record.',
  recorded: (reason: string) => `Opening this list was recorded with your reason: ${reason}.`,
  empty: 'No project matches these filters.',
  failed: 'The list could not be loaded. Nothing was changed. Try again.',
  badDates: 'The "to" date is before the "from" date.',
  more: 'Load more',
  loadingMore: 'Loading',
  moreFailed: 'More could not be loaded. Try again.',
} as const;

const STATUSES = Object.keys(PROJECT_STATUS_LABEL) as ProjectStatus[];

/** `YYYY-MM-DD` to "1 Mar 2026" for a created instant, in India time. */
export function createdInWords(iso: string): string {
  return new Date(iso).toLocaleDateString('en-IN', {
    timeZone: 'Asia/Kolkata',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

/** The query string for a filter set and a cursor; empty filters are left out. */
export function projectListPath(f: ProjectFilters, cursor: string | null): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(f) as [string, string | undefined][]) if (v) q.set(k, v);
  if (cursor) q.set('cursor', cursor);
  const s = q.toString();
  return s ? `/projects/browse?${s}` : '/projects/browse';
}

export const datesInOrder = (f: ProjectFilters) =>
  !f.created_from || !f.created_to || f.created_from <= f.created_to;

const COLUMNS = [
  {
    key: 'title',
    label: 'Project',
    render: (p: AdminProjectBrowseItem) => <Link href={`/projects/${p.id}`}>{p.title}</Link>,
  },
  {
    key: 'status',
    label: 'Status',
    render: (p: AdminProjectBrowseItem) => PROJECT_STATUS_LABEL[p.status],
  },
  { key: 'area', label: 'Area', render: (p: AdminProjectBrowseItem) => p.area ?? 'Not given' },
  {
    key: 'created',
    label: 'Created',
    render: (p: AdminProjectBrowseItem) => createdInWords(p.created_at),
  },
  {
    key: 'updated',
    label: 'Last change',
    render: (p: AdminProjectBrowseItem) => createdInWords(p.updated_at),
  },
];

/**
 * MVP-T17 body: the filters, then the jobs in the order the API returns them (newest first), each
 * linked to its read-only record (ADM-PR-01). Changing a filter reads the first page again.
 */
export function ProjectListView({
  rows,
  areas,
  filters,
  reason,
  hasMore,
  loading,
  loadingMore,
  moreFailed,
  onFilters,
  onMore,
}: {
  rows: AdminProjectBrowseItem[];
  areas: Pick<Locality, 'id' | 'name'>[];
  filters: ProjectFilters;
  reason: string | null;
  hasMore: boolean;
  loading: boolean;
  loadingMore: boolean;
  moreFailed: boolean;
  onFilters: (f: ProjectFilters) => void;
  onMore: () => void;
}) {
  const set = (patch: Partial<ProjectFilters>) => onFilters({ ...filters, ...patch });
  return (
    <section className={styles.stack} aria-labelledby="project-list-title" data-screen="ADM-T17-1">
      <p className={styles.crumbs}>{PROJECT_LIST_COPY.eyebrow}</p>
      <h1 id="project-list-title" className="t-title-1">
        {PROJECT_LIST_COPY.title}
      </h1>
      <div className={styles.inline}>
        <Tag>
          <Icon name="locked" px={12} /> Read only
        </Tag>
      </div>
      {reason ? <AuditedNotice>{PROJECT_LIST_COPY.recorded(reason)}</AuditedNotice> : null}
      <p className={styles.small}>{PROJECT_LIST_COPY.intro}</p>
      <div className={styles.filters}>
        <SelectField
          label="Status"
          value={filters.status ?? ''}
          onChange={(e) => set({ status: (e.target.value || undefined) as ProjectStatus })}
        >
          <option value="">All</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {PROJECT_STATUS_LABEL[s]}
            </option>
          ))}
        </SelectField>
        <SelectField
          label="Area"
          value={filters.locality_id ?? ''}
          onChange={(e) => set({ locality_id: e.target.value || undefined })}
        >
          <option value="">All</option>
          {areas.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </SelectField>
        <Field
          label="Created from"
          type="date"
          value={filters.created_from ?? ''}
          onChange={(e) => set({ created_from: e.target.value || undefined })}
        />
        <Field
          label="Created to"
          type="date"
          value={filters.created_to ?? ''}
          onChange={(e) => set({ created_to: e.target.value || undefined })}
        />
      </div>
      {!datesInOrder(filters) ? <p role="alert">{PROJECT_LIST_COPY.badDates}</p> : null}
      {loading ? (
        <p className={styles.small} aria-live="polite">
          Loading
        </p>
      ) : rows.length === 0 ? (
        <p className={styles.small} data-testid="projects-empty">
          {PROJECT_LIST_COPY.empty}
        </p>
      ) : (
        <Panel title={`Projects (${rows.length}${hasMore ? ' so far' : ''})`} table>
          <MiniTable
            caption="Projects, newest first"
            columns={COLUMNS}
            rows={rows}
            rowKey={(p) => p.id}
          />
        </Panel>
      )}
      {hasMore && !loading ? (
        <div>
          <Button variant="secondary" size="sm" disabled={loadingMore} onClick={onMore}>
            {loadingMore ? PROJECT_LIST_COPY.loadingMore : PROJECT_LIST_COPY.more}
          </Button>
        </div>
      ) : null}
      {moreFailed ? <p role="alert">{PROJECT_LIST_COPY.moreFailed}</p> : null}
    </section>
  );
}
