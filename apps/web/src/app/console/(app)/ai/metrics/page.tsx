import { AdminAiMetrics, AdminAiMetricsQuery, AiCapability } from '@tatva/contracts';
import type { Metadata } from 'next';
import { MetricsTables } from '@/components/admin/ai/MetricsTables';
import styles from '@/components/admin/console.module.css';
import { PageHeader } from '@/components/admin/PageHeader';
import { PageState } from '@/components/admin/PageState';
import { adminGet } from '@/lib/admin-api';
import { hrefWith, param } from '@/lib/admin-list';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import { AI_ADMIN_COPY, defaultWindow } from '@/lib/ai-admin-model';
import { CAPABILITY_LABEL } from '@/lib/ai-model';

export const metadata: Metadata = { title: 'Tatva AI metrics' };

/**
 * ARD 13 AI metrics (prompt 13 E "Observability" 4): `GET /admin/ai/metrics`, Ops and Super admin.
 * The filters are a plain GET form, so the window is in the address and can be shared.
 */
export default async function AiMetricsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await requireStaff();
  if (me.role === 'support') {
    return (
      <PageState
        eyebrow="Waiting on us"
        title={AI_ADMIN_COPY.forbidden}
        action={{ href: '/', label: 'Back to Today' }}
        code="STAFF_ROLE_REQUIRED"
      >
        {AI_ADMIN_COPY.forbiddenLine}
      </PageState>
    );
  }
  const sp = await searchParams;
  const window = defaultWindow();
  const parsed = AdminAiMetricsQuery.safeParse({
    from: param(sp.from) || window.from,
    to: param(sp.to) || window.to,
    capability: param(sp.capability) || undefined,
    provider: param(sp.provider) || undefined,
  });
  const query: AdminAiMetricsQuery = parsed.success ? parsed.data : window;
  const res = await adminGet(hrefWith('/ai/metrics', query), AdminAiMetrics);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  return (
    <>
      <PageHeader eyebrow="Waiting on us" title={AI_ADMIN_COPY.metricsTitle} />
      <form
        method="get"
        action="/ai/metrics"
        className={styles.region}
        aria-label="Metrics filters"
      >
        <label className={styles.ctl}>
          <span>From</span>
          <input type="date" name="from" defaultValue={query.from} />
        </label>
        <label className={styles.ctl}>
          <span>To</span>
          <input type="date" name="to" defaultValue={query.to} />
        </label>
        <label className={styles.ctl}>
          <span>Feature</span>
          <select name="capability" defaultValue={query.capability ?? ''}>
            <option value="">All features</option>
            {AiCapability.options.map((c) => (
              <option key={c} value={c}>
                {CAPABILITY_LABEL[c]}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.ctl}>
          <span>Provider</span>
          <input
            type="text"
            name="provider"
            placeholder="All providers"
            defaultValue={query.provider ?? ''}
          />
        </label>
        <button type="submit">Show</button>
      </form>
      {!parsed.success ? (
        <p className="t-small" role="alert">
          Those filters were not valid, so the last 30 days are shown.
        </p>
      ) : null}
      {res.ok ? (
        res.data.totals.runs === 0 ? (
          <p className="t-body">{AI_ADMIN_COPY.metricsEmpty}</p>
        ) : (
          <MetricsTables m={res.data} />
        )
      ) : (
        <PageState
          eyebrow="Tatva AI metrics"
          title={res.status === 403 ? AI_ADMIN_COPY.forbidden : AI_ADMIN_COPY.metricsFailed}
          action={{ href: '/ai/metrics', label: 'Try again' }}
          code={res.status === 403 ? 'STAFF_ROLE_REQUIRED' : 'LOAD_FAILED'}
        >
          {res.status === 403 ? AI_ADMIN_COPY.forbiddenLine : 'Reload the page to try again.'}
        </PageState>
      )}
    </>
  );
}
