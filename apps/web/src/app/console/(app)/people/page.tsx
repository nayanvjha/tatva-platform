import { AdminUserList, ProfessionalVerificationStatus } from '@tatva/contracts';
import type { Metadata } from 'next';
import { PageHeader } from '@/components/admin/PageHeader';
import { adminGet } from '@/lib/admin-api';
import { hrefWith, param } from '@/lib/admin-list';
import { requireStaff, signInAgain } from '@/lib/admin-session';
import { PeopleView, type PeopleFilters } from './PeopleView';

export const metadata: Metadata = { title: 'People' };

const STATUSES = new Set(['active', 'suspended', 'deletion_pending', 'deleted']);
const ROLES = new Set(['homeowner', 'professional']);

/**
 * ADM-04 People (P14.2-3). No list of everyone: before a search the page shows only the search
 * region. A filter-only browse (status, role, verification; none of them personal) is read here
 * with GET /admin/users, 25 a page with a cursor. Name and phone searches run in the browser.
 */
export default async function PeoplePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireStaff();
  const sp = await searchParams;
  const status = param(sp.status);
  const role = param(sp.role);
  const verification = param(sp.verification);
  const filters: PeopleFilters = {
    status: status && STATUSES.has(status) ? (status as PeopleFilters['status']) : undefined,
    role: role && ROLES.has(role) ? (role as PeopleFilters['role']) : undefined,
    verification: ProfessionalVerificationStatus.safeParse(verification).success
      ? verification
      : undefined,
  };
  const cursor = param(sp.cursor);
  let browse = null;
  if (filters.status || filters.role || filters.verification) {
    const res = await adminGet(
      hrefWith('/users', {
        status: filters.status,
        role: filters.role,
        verification_status: filters.verification,
        cursor,
        limit: 25,
      }),
      AdminUserList,
    );
    if (!res.ok && res.status === 401) await signInAgain(res.ended ?? null);
    browse = {
      ok: res.ok,
      rows: res.ok ? res.data.data : [],
      nextHref:
        res.ok && res.data.next_cursor
          ? hrefWith('/people', { ...filters, cursor: res.data.next_cursor })
          : null,
      prevHref: cursor ? hrefWith('/people', { ...filters }) : null,
    };
  }
  return (
    <>
      <PageHeader eyebrow="Records" title="People" />
      <PeopleView
        key={JSON.stringify(filters) + (cursor ?? '')}
        filters={filters}
        browse={browse}
      />
    </>
  );
}
