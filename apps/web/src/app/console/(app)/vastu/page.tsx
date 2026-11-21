import { vastuRuleCatalogue } from '@tatva/design';
import type { Metadata } from 'next';
import styles from '@/components/admin/console.module.css';
import { PageHeader } from '@/components/admin/PageHeader';
import { DataTable } from '@/components/ui/DataTable';
import { requireStaff } from '@/lib/admin-session';
import { VASTU_RULES_COPY, vastuRuleColumns, vastuTraditionLabel } from './columns';

export const metadata: Metadata = { title: 'Vastu rules' };

/**
 * EC-A-08 Vastu rules (EC-015, D-EC-1503): the rule table, read only. The rows come from the same
 * rule data the checks use (`vastuRuleCatalogue`), so the page can never disagree with them.
 * Rules in use first, then proposed ones. Every staff role may read it.
 */
export default async function VastuRulesPage() {
  await requireStaff();
  const rows = vastuRuleCatalogue();
  return (
    <>
      <PageHeader eyebrow={VASTU_RULES_COPY.eyebrow} title={VASTU_RULES_COPY.title} />
      <section className={styles.region} aria-label={VASTU_RULES_COPY.title}>
        <p>{VASTU_RULES_COPY.intro}</p>
        <p className="t-small">{VASTU_RULES_COPY.tradition(vastuTraditionLabel())}</p>
        <p className="t-small">{VASTU_RULES_COPY.readOnly}</p>
        <p className="t-small">{VASTU_RULES_COPY.guidance}</p>
      </section>
      <DataTable
        caption={VASTU_RULES_COPY.caption}
        columns={vastuRuleColumns()}
        rows={rows}
        rowKey={(r) => r.id}
        state="ready"
        empty={{ kind: 'cleared', title: VASTU_RULES_COPY.empty }}
      />
    </>
  );
}
