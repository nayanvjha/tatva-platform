import { AdminAiSettingsView } from '@tatva/contracts';
import type { Metadata } from 'next';
import Link from 'next/link';
import { AI_POLICY_HREF, AI_POLICY_LINK } from '@/content/console/ai-policy';
import { AiSettingsEditor } from '@/components/admin/ai/AiSettingsEditor';
import { ProviderHealth } from '@/components/admin/g25/ProviderHealth';
import { PageHeader } from '@/components/admin/PageHeader';
import { PageState } from '@/components/admin/PageState';
import { adminGet } from '@/lib/admin-api';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import { AI_ADMIN_COPY } from '@/lib/ai-admin-model';

export const metadata: Metadata = { title: 'Tatva AI settings' };

/**
 * ARD 13 AI settings (prompt 13 E "Staff console"): `GET /admin/ai/settings` for Ops and Super
 * admin; saves go through `POST /admin/ai/settings` (Super admin, reason, audited).
 */
export default async function AiSettingsPage() {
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
  const res = await adminGet('/ai/settings', AdminAiSettingsView);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  return (
    <>
      <PageHeader eyebrow="Waiting on us" title={AI_ADMIN_COPY.settingsTitle} />
      {/* W1.03 (AC-04): the rules every setting here works under. */}
      <p>
        <Link href={AI_POLICY_HREF}>{AI_POLICY_LINK}</Link>
      </p>
      {res.ok ? (
        <>
          <AiSettingsEditor initial={res.data} canWrite={me.role === 'super_admin'} />
          <ProviderHealth
            providers={res.data.adapters.filter((a) => a.set_up).map((a) => a.name)}
          />
        </>
      ) : (
        <PageState
          eyebrow="Tatva AI settings"
          title={res.status === 403 ? AI_ADMIN_COPY.forbidden : AI_ADMIN_COPY.settingsFailed}
          action={{ href: '/ai/settings', label: 'Try again' }}
          code={res.status === 403 ? 'STAFF_ROLE_REQUIRED' : 'LOAD_FAILED'}
        >
          {res.status === 403 ? AI_ADMIN_COPY.forbiddenLine : 'Reload the page to try again.'}
        </PageState>
      )}
    </>
  );
}
