import {
  AdminKnowledgeList,
  KnowledgeKey,
  KnowledgeKind,
  KnowledgeRegion,
  KnowledgeStatus,
} from '@tatva/contracts';
import type { Metadata } from 'next';
import { KnowledgeBook } from '@/components/admin/ai/KnowledgeBook';
import styles from '@/components/admin/console.module.css';
import { PageHeader } from '@/components/admin/PageHeader';
import { PageState } from '@/components/admin/PageState';
import { adminGet } from '@/lib/admin-api';
import { hrefWith, param } from '@/lib/admin-list';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import { AI_ADMIN_COPY } from '@/lib/ai-admin-model';
import { AI_KNOWLEDGE_COPY, KNOWLEDGE_KIND_LABEL } from '@/lib/ai-knowledge-model';
import { RULE_STATUS_LABEL } from '@/lib/ai-rules-model';

export const metadata: Metadata = { title: 'Tatva AI knowledge' };

/**
 * AI3-04 Tatva AI knowledge: `GET /admin/ai/knowledge?kind=&status=` (latest version per item unless a
 * status is chosen) and `GET /admin/ai/knowledge/{kind}/{key}` (`?kind=&key=` shows every version,
 * with the draft editor). Ops and Super admin; Ops drafts, edits and marks tested, Super admin
 * approves, activates and retires.
 */
export default async function AiKnowledgePage({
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
  const kind = pick(KnowledgeKind.safeParse(param(sp.kind)));
  const status = pick(KnowledgeStatus.safeParse(param(sp.status)));
  const key = pick(KnowledgeKey.safeParse(param(sp.key)));
  const region = pick(KnowledgeRegion.safeParse(param(sp.region)));
  const one = kind && key ? { kind, key } : null;
  const res = one
    ? await adminGet(
        hrefWith(`/ai/knowledge/${one.kind}/${encodeURIComponent(one.key)}`, { region }),
        AdminKnowledgeList,
      )
    : await adminGet(hrefWith('/ai/knowledge', { kind, status }), AdminKnowledgeList);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  return (
    <>
      <PageHeader
        eyebrow="Waiting on us"
        title={
          one ? `${AI_KNOWLEDGE_COPY.versionsOf} ${one.kind}/${one.key}` : AI_KNOWLEDGE_COPY.title
        }
      />
      <p className="t-small">{AI_KNOWLEDGE_COPY.line}</p>
      {one ? (
        <p className="t-small">
          <a href="/ai/knowledge">{AI_KNOWLEDGE_COPY.backToList}</a>
        </p>
      ) : (
        <form
          method="get"
          action="/ai/knowledge"
          className={styles.region}
          aria-label="Knowledge filter"
        >
          <label className={styles.ctl}>
            <span>Kind</span>
            <select name="kind" defaultValue={kind ?? ''}>
              <option value="">All kinds</option>
              {KnowledgeKind.options.map((k) => (
                <option key={k} value={k}>
                  {KNOWLEDGE_KIND_LABEL[k]}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.ctl}>
            <span>Status</span>
            <select name="status" defaultValue={status ?? ''}>
              <option value="">Latest version</option>
              {KnowledgeStatus.options.map((s) => (
                <option key={s} value={s}>
                  {RULE_STATUS_LABEL[s]}
                </option>
              ))}
            </select>
          </label>
          <button type="submit">Show</button>
        </form>
      )}
      {res.ok ? (
        res.data.data.length === 0 ? (
          <p className="t-body">{AI_KNOWLEDGE_COPY.empty}</p>
        ) : (
          <KnowledgeBook
            rows={res.data.data}
            role={me.role}
            versionsOf={one ? `${one.kind}/${one.key}` : null}
          />
        )
      ) : (
        <PageState
          eyebrow="Tatva AI knowledge"
          title={res.status === 403 ? AI_ADMIN_COPY.forbidden : AI_KNOWLEDGE_COPY.failed}
          action={{ href: '/ai/knowledge', label: 'Try again' }}
          code={res.status === 403 ? 'STAFF_ROLE_REQUIRED' : 'LOAD_FAILED'}
        >
          {res.status === 403 ? AI_ADMIN_COPY.forbiddenLine : 'Reload the page to try again.'}
        </PageState>
      )}
    </>
  );
}
