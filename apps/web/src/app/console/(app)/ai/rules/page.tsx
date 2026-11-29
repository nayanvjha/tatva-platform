import {
  AdminAiRuleList,
  AiRuleDomain,
  AiRuleId,
  AiRuleKind,
  AiRuleStatus,
} from '@tatva/contracts';
import type { Metadata } from 'next';
import { RuleBook } from '@/components/admin/ai/RuleBook';
import styles from '@/components/admin/console.module.css';
import { PageHeader } from '@/components/admin/PageHeader';
import { PageState } from '@/components/admin/PageState';
import { adminGet } from '@/lib/admin-api';
import { hrefWith, param } from '@/lib/admin-list';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import { AI_ADMIN_COPY } from '@/lib/ai-admin-model';
import { AI_RULES_COPY, RULE_DOMAIN_LABEL, RULE_STATUS_LABEL } from '@/lib/ai-rules-model';

export const metadata: Metadata = { title: 'Tatva AI rulebook' };

/**
 * AI3-03 Tatva AI rulebook: `GET /admin/ai/rules?domain=&status=&kind=` (latest version per rule unless a
 * status is chosen) and `GET /admin/ai/rules/{id}` (`?id=` shows every version). Ops and Super
 * admin; Ops drafts, tests and marks tested, Super admin approves, activates and retires.
 */
export default async function AiRulesPage({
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
  const pick = <T,>(r: { success: boolean; data?: T }) => (r.success ? r.data : undefined);
  const domain = pick(AiRuleDomain.safeParse(param(sp.domain)));
  const status = pick(AiRuleStatus.safeParse(param(sp.status)));
  const kind = pick(AiRuleKind.safeParse(param(sp.kind)));
  const id = pick(AiRuleId.safeParse(param(sp.id)));
  const res = id
    ? await adminGet(`/ai/rules/${encodeURIComponent(id)}`, AdminAiRuleList)
    : await adminGet(hrefWith('/ai/rules', { domain, status, kind }), AdminAiRuleList);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  return (
    <>
      <PageHeader
        eyebrow="Waiting on us"
        title={id ? `${AI_RULES_COPY.versionsOf} ${id}` : AI_RULES_COPY.title}
      />
      <p className="t-small">{AI_RULES_COPY.line}</p>
      {id ? (
        <p className="t-small">
          <a href="/ai/rules">{AI_RULES_COPY.backToList}</a>
        </p>
      ) : (
        <form method="get" action="/ai/rules" className={styles.region} aria-label="Rule filter">
          <label className={styles.ctl}>
            <span>Domain</span>
            <select name="domain" defaultValue={domain ?? ''}>
              <option value="">All domains</option>
              {AiRuleDomain.options.map((d) => (
                <option key={d} value={d}>
                  {RULE_DOMAIN_LABEL[d]}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.ctl}>
            <span>Status</span>
            <select name="status" defaultValue={status ?? ''}>
              <option value="">Latest version</option>
              {AiRuleStatus.options.map((s) => (
                <option key={s} value={s}>
                  {RULE_STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.ctl}>
            <span>Kind</span>
            <select name="kind" defaultValue={kind ?? ''}>
              <option value="">All kinds</option>
              {AiRuleKind.options.map((k) => (
                <option key={k} value={k}>
                  {k}
                </option>
              ))}
            </select>
          </label>
          <button type="submit">Show</button>
        </form>
      )}
      {res.ok ? (
        res.data.data.length === 0 ? (
          <p className="t-body">{AI_RULES_COPY.empty}</p>
        ) : (
          <RuleBook rows={res.data.data} role={me.role} versionsOf={id ?? null} />
        )
      ) : (
        <PageState
          eyebrow="Tatva AI rulebook"
          title={res.status === 403 ? AI_ADMIN_COPY.forbidden : AI_RULES_COPY.failed}
          action={{ href: '/ai/rules', label: 'Try again' }}
          code={res.status === 403 ? 'STAFF_ROLE_REQUIRED' : 'LOAD_FAILED'}
        >
          {res.status === 403 ? AI_ADMIN_COPY.forbiddenLine : 'Reload the page to try again.'}
        </PageState>
      )}
    </>
  );
}
