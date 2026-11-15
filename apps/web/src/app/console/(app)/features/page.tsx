import { AdminFeatureStatus } from '@tatva/contracts';
import type { Metadata } from 'next';
import styles from '@/components/admin/console.module.css';
import { PageHeader } from '@/components/admin/PageHeader';
import { DataTable, loadFailed } from '@/components/ui/DataTable';
import { adminGet } from '@/lib/admin-api';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import { FEATURES_COPY, flagColumns, providerColumns } from './columns';

export const metadata: Metadata = { title: 'Feature status' };

/**
 * EC-A-01 Feature status and EC-A-10 AI providers (EC-003): `GET /admin/features`. Every flag of
 * the central registry with its default per environment, its state here and why, and the last
 * change with who and why. AI keys are shown as yes or no only. Read only for every staff role;
 * changes go through `settings:set features.flags` with a reason (spec 4.8 row 1).
 */
export default async function FeatureStatusPage() {
  await requireStaff();
  const res = await adminGet('/features', AdminFeatureStatus);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  const data = res.ok ? res.data : null;
  const byId = new Map((data?.flags ?? []).map((f) => [f.id, f.title]));
  return (
    <>
      <PageHeader eyebrow={FEATURES_COPY.eyebrow} title={FEATURES_COPY.title} />
      {data ? (
        <section className={styles.region} aria-label={FEATURES_COPY.here(data.environment)}>
          <p className="t-title-3">{FEATURES_COPY.here(data.environment)}</p>
          <p>{FEATURES_COPY.intro}</p>
          <p className="t-small">{FEATURES_COPY.change}</p>
        </section>
      ) : null}
      <DataTable
        caption={FEATURES_COPY.caption}
        columns={flagColumns(byId)}
        rows={data?.flags ?? []}
        rowKey={(f) => f.id}
        state={res.ok ? 'ready' : 'error'}
        empty={{ kind: 'cleared', title: FEATURES_COPY.failed }}
        error={loadFailed(FEATURES_COPY.failed, '/features')}
      />
      {data ? (
        <section className={styles.region} aria-labelledby="ai-providers">
          <div className={styles.regionHead}>
            <h2 id="ai-providers" className="t-title-2">
              {FEATURES_COPY.providersTitle}
            </h2>
          </div>
          <p className="t-small">{FEATURES_COPY.providersLine}</p>
          <DataTable
            caption={FEATURES_COPY.providersCaption}
            columns={providerColumns()}
            rows={data.providers}
            rowKey={(p) => p.name}
            empty={{ kind: 'cleared', title: FEATURES_COPY.none }}
          />
        </section>
      ) : null}
    </>
  );
}
