import { CreditPriceList } from '@tatva/contracts';
import type { Metadata } from 'next';
import { CreditsConsole } from '@/components/admin/g25/CreditsConsole';
import { PageHeader } from '@/components/admin/PageHeader';
import { PageState } from '@/components/admin/PageState';
import { adminGet } from '@/lib/admin-api';
import { requireStaff, signInAgain } from '@/lib/admin-session';

export const metadata: Metadata = { title: 'Credits' };
export const dynamic = 'force-dynamic';

/** G-25 (People and money): credit prices and a member's credits (from the G-24 routes). */
export default async function CreditsPage() {
  const me = await requireStaff();
  if (me.role === 'support')
    return (
      <PageState
        eyebrow="People and money"
        title="Prices are for Ops"
        action={{ href: '/people', label: 'Back to People' }}
        code="STAFF_ROLE_REQUIRED"
      >
        You can see a member&apos;s credits from their record.
      </PageState>
    );
  const res = await adminGet('/credits/prices', CreditPriceList);
  if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
  if (!res.ok)
    return (
      <PageState
        eyebrow="People and money"
        title="Credits could not be loaded"
        action={{ href: '/credits', label: 'Try again' }}
        code="LOAD_FAILED"
      >
        Try again in a minute.
      </PageState>
    );
  return (
    <>
      <PageHeader
        eyebrow="People and money"
        title="Credits"
        description="Prices per Tatva AI tool, and one member's credits. Grants and price changes are for super admins and are audited."
      />
      <CreditsConsole prices={res.data.data} superAdmin={me.role === 'super_admin'} />
    </>
  );
}
