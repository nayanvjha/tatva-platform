import { AdminAiPromptList, AdminAiSettingsView, AiCapability } from '@tatva/contracts';
import type { Metadata } from 'next';
import { PromptVersions } from '@/components/admin/ai/PromptVersions';
import styles from '@/components/admin/console.module.css';
import { PageHeader } from '@/components/admin/PageHeader';
import { PageState } from '@/components/admin/PageState';
import { adminGet } from '@/lib/admin-api';
import { hrefWith, param } from '@/lib/admin-list';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import { AI_ADMIN_COPY } from '@/lib/ai-admin-model';
import { CAPABILITY_LABEL } from '@/lib/ai-model';

export const metadata: Metadata = { title: 'Tatva AI prompts' };

/**
 * ARD 13 AI prompts (prompt 13 E "Staff console" 3): `GET /admin/ai/prompts?capability=`, Ops and
 * Super admin. Super admin makes a stored version active through the audited settings route.
 */
export default async function AiPromptsPage({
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
  const capParam = AiCapability.safeParse(param(sp.capability));
  const capability = capParam.success ? capParam.data : undefined;
  const [res, view] = await Promise.all([
    adminGet(hrefWith('/ai/prompts', { capability }), AdminAiPromptList),
    adminGet('/ai/settings', AdminAiSettingsView),
  ]);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  return (
    <>
      <PageHeader eyebrow="Waiting on us" title={AI_ADMIN_COPY.promptsTitle} />
      <p className="t-small">{AI_ADMIN_COPY.promptsLine}</p>
      <form method="get" action="/ai/prompts" className={styles.region} aria-label="Prompt filter">
        <label className={styles.ctl}>
          <span>Feature</span>
          <select name="capability" defaultValue={capability ?? ''}>
            <option value="">All features</option>
            {AiCapability.options.map((c) => (
              <option key={c} value={c}>
                {CAPABILITY_LABEL[c]}
              </option>
            ))}
          </select>
        </label>
        <button type="submit">Show</button>
      </form>
      {res.ok ? (
        res.data.data.length === 0 ? (
          <p className="t-body">{AI_ADMIN_COPY.promptsEmpty}</p>
        ) : (
          <PromptVersions
            rows={res.data.data}
            view={view.ok ? view.data : null}
            canWrite={me.role === 'super_admin'}
          />
        )
      ) : (
        <PageState
          eyebrow="Tatva AI prompts"
          title={res.status === 403 ? AI_ADMIN_COPY.forbidden : AI_ADMIN_COPY.promptsFailed}
          action={{ href: '/ai/prompts', label: 'Try again' }}
          code={res.status === 403 ? 'STAFF_ROLE_REQUIRED' : 'LOAD_FAILED'}
        >
          {res.status === 403 ? AI_ADMIN_COPY.forbiddenLine : 'Reload the page to try again.'}
        </PageState>
      )}
    </>
  );
}
