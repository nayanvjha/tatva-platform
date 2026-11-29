import { AdminAiRunList, AdminAiRunsQuery, AiCapability, AiRunStatus } from '@tatva/contracts';
import type { Metadata } from 'next';
import { AiOutputGate } from '@/components/admin/ai/AiOutputGate';
import { AiProvenanceBlock, RunStatusPill } from '@/components/admin/ai/AiParts';
import styles from '@/components/admin/console.module.css';
import { FilterTabs } from '@/components/admin/FilterTabs';
import { PageHeader } from '@/components/admin/PageHeader';
import { PageState } from '@/components/admin/PageState';
import { ButtonLink } from '@/components/ui/Button';
import { DataTable, loadFailed } from '@/components/ui/DataTable';
import { adminGet } from '@/lib/admin-api';
import { hrefWith, param } from '@/lib/admin-list';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import { CAPABILITY_LABEL } from '@/lib/ai-model';
import { runColumns, RUNS_COPY } from './columns';

export const metadata: Metadata = { title: 'Tatva AI runs' };

/** The status tabs: everything, then the outcomes staff look into. */
const TABS: { label: string; value: AiRunStatus | undefined }[] = [
  { label: 'All', value: undefined },
  { label: 'Failed', value: 'failed' },
  { label: 'Blocked by policy', value: 'blocked_policy' },
  { label: 'Unclear photo', value: 'unclear_photo' },
];

/**
 * AI runs (MB-8 T18, prompt 09 section 9): `GET /admin/ai/runs`, newest first, pages of 50 by
 * cursor. Every row shows provenance only. Choosing a run opens its detail region with the
 * ADM-26 provenance block; the output stays hidden until the staff member records an access
 * reason (AiOutputGate), which the API audits. Ops and Super admin only (Support: forbidden).
 */
export default async function AiRunsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requireStaff();
  if (me.role === 'support') {
    return (
      <PageState
        eyebrow="Waiting on us"
        title={RUNS_COPY.forbidden}
        action={{ href: '/', label: 'Back to Today' }}
        code="STAFF_ROLE_REQUIRED"
      >
        {RUNS_COPY.forbiddenLine}
      </PageState>
    );
  }
  const sp = await searchParams;
  const statusParam = AiRunStatus.safeParse(param(sp.status));
  const status = statusParam.success ? statusParam.data : undefined;
  const cursor = param(sp.cursor);
  const selected = param(sp.run);
  const query: Pick<AdminAiRunsQuery, 'status' | 'cursor'> = { status, cursor };
  // G-25 gap: the run monitoring filters; a value that does not parse is dropped, never sent.
  const pick = <K extends 'capability' | 'provider' | 'from' | 'to' | 'left_india'>(k: K) => {
    const v = AdminAiRunsQuery.shape[k].safeParse(param(sp[k]) || undefined);
    return v.success ? (v.data as AdminAiRunsQuery[K]) : undefined;
  };
  const filters = {
    capability: pick('capability'),
    provider: pick('provider'),
    from: pick('from'),
    to: pick('to'),
    left_india: pick('left_india'),
  };
  const res = await adminGet(
    hrefWith('/ai/runs', { ...query, ...filters, limit: 50 }),
    AdminAiRunList,
  );
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  const rows = res.ok ? res.data.data : [];
  const run = selected ? rows.find((r) => r.id === selected) : undefined;
  const here = (extra: Record<string, string | undefined> = {}) =>
    hrefWith('/ai/runs', { status, cursor, ...filters, ...extra });

  return (
    <>
      <PageHeader eyebrow="Waiting on us" title={RUNS_COPY.title} />
      {run ? (
        <section className={styles.region} aria-labelledby="run-details">
          <div className={styles.regionHead}>
            <h2 id="run-details" className="t-title-2">
              {RUNS_COPY.details}: {CAPABILITY_LABEL[run.capability]}
            </h2>
            <RunStatusPill status={run.status} />
          </div>
          <AiProvenanceBlock run={run} headingLevel={3} />
          <AiOutputGate runId={run.id} query={query} />
          <div className={styles.actions}>
            {/* ARD 13: the full run page with the steps timeline, request ids and outputs. */}
            <ButtonLink href={`/ai/runs/${run.id}`} size="sm" variant="secondary">
              {RUNS_COPY.open}
            </ButtonLink>
            <ButtonLink href={here()} size="sm">
              {RUNS_COPY.close}
            </ButtonLink>
          </div>
        </section>
      ) : null}
      <FilterTabs
        label="Filter Tatva AI runs"
        current={status ?? 'all'}
        tabs={TABS.map((t) => ({
          href: hrefWith('/ai/runs', { status: t.value, ...filters }),
          label: t.label,
          value: t.value ?? 'all',
        }))}
      />
      <form
        method="get"
        action="/ai/runs"
        className={styles.actions}
        aria-label="Narrow AI runs"
        data-testid="run-filters"
      >
        {status ? <input type="hidden" name="status" value={status} /> : null}
        <label>
          <span>Capability</span>
          <select name="capability" defaultValue={filters.capability ?? ''}>
            <option value="">Any</option>
            {AiCapability.options.map((c) => (
              <option key={c} value={c}>
                {CAPABILITY_LABEL[c] ?? c}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>Provider</span>
          <input
            name="provider"
            defaultValue={filters.provider ?? ''}
            placeholder="anthropic"
            pattern="[a-z0-9_-]{1,40}"
          />
        </label>
        <label>
          <span>From</span>
          <input type="date" name="from" defaultValue={filters.from ?? ''} />
        </label>
        <label>
          <span>To</span>
          <input type="date" name="to" defaultValue={filters.to ?? ''} />
        </label>
        <label>
          <span>Data left India</span>
          <select name="left_india" defaultValue={filters.left_india ?? ''}>
            <option value="">Either</option>
            <option value="yes">Yes</option>
            <option value="no">No</option>
          </select>
        </label>
        <button type="submit">Apply</button>
        <ButtonLink href={hrefWith('/ai/runs', { status })} size="sm" variant="secondary">
          Clear filters
        </ButtonLink>
      </form>
      <DataTable
        caption={RUNS_COPY.caption}
        columns={runColumns()}
        rows={rows}
        rowKey={(r) => r.id}
        rowHref={(r) => here({ run: r.id })}
        state={res.ok ? 'ready' : 'error'}
        empty={
          status || Object.values(filters).some(Boolean)
            ? { kind: 'filtered', title: RUNS_COPY.filtered }
            : { kind: 'cleared', title: RUNS_COPY.empty, line: RUNS_COPY.emptyLine }
        }
        error={loadFailed(RUNS_COPY.failed, here())}
        pager={
          res.ok && (cursor || res.data.next_cursor)
            ? {
                range: null,
                prevHref: cursor ? hrefWith('/ai/runs', { status, ...filters }) : null,
                nextHref: res.data.next_cursor
                  ? hrefWith('/ai/runs', { status, ...filters, cursor: res.data.next_cursor })
                  : null,
              }
            : undefined
        }
      />
    </>
  );
}
