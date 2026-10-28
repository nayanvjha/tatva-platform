'use client';

import {
  AdminUserSearchResult,
  type AdminUserListItem,
  type AdminUserSearch,
} from '@tatva/contracts';
import { Ban, Clock, Search } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { FilterTabs } from '@/components/admin/FilterTabs';
import styles from '@/components/admin/operations.module.css';
import { Button } from '@/components/ui/Button';
import { DataTable, type Column, type TableMessage } from '@/components/ui/DataTable';
import { Field, SelectField } from '@/components/ui/Field';
import { StatusPill } from '@/components/ui/Status';
import { useOnline } from '@/components/ui/useOnline';
import { AccessReasonDialog } from '@/components/verification/AccessReason';
import { AdminApiError, adminSend, isSignedOut, minutesText } from '@/lib/admin-client';
import { hrefWith } from '@/lib/admin-list';
import { nameQuery, PEOPLE_COPY, personRow, validPhone, type PersonRow } from '@/lib/operations';

export interface PeopleFilters {
  status?: 'active' | 'suspended' | 'deletion_pending' | 'deleted';
  role?: 'homeowner' | 'professional';
  verification?: string;
}

type Result =
  | { by: 'name'; query: string; rows: AdminUserListItem[] }
  | { by: 'phone'; rows: AdminUserListItem[] };

const STATUS_TABS: { label: string; value: PeopleFilters['status'] | undefined }[] = [
  { label: 'All', value: undefined },
  { label: 'Active', value: 'active' },
  { label: 'Suspended', value: 'suspended' },
  { label: 'Deletion scheduled', value: 'deletion_pending' },
];

export const PEOPLE_COLUMNS: Column<PersonRow>[] = [
  { key: 'name', label: 'Name', wrap: true, render: (r) => r.name },
  { key: 'phone', label: 'Phone', render: (r) => r.phone },
  { key: 'roles', label: 'Roles', render: (r) => r.roles },
  {
    key: 'status',
    label: 'Account status',
    render: (r) =>
      r.status === 'suspended' ? (
        <StatusPill tone="danger" icon={Ban} label="Suspended" />
      ) : r.status === 'deletion_pending' ? (
        <StatusPill tone="warning" icon={Clock} label="Deletion scheduled" />
      ) : r.status === 'deleted' ? (
        'Deleted'
      ) : (
        'Active'
      ),
  },
  { key: 'ver', label: 'Verification', render: (r) => r.verification },
  { key: 'joined', label: 'Joined', align: 'end', wide: true, render: (r) => r.joined },
];

/** Search results narrowed by the filters on screen (ADM-04 "Filtered empty"). */
function filtered(rows: AdminUserListItem[], f: PeopleFilters): AdminUserListItem[] {
  return rows.filter(
    (r) =>
      (!f.status || r.status === f.status) &&
      (!f.role || r.roles.includes(f.role)) &&
      (!f.verification || r.verification_status === f.verification),
  );
}

/**
 * ADM-04 People (tatva-admin-operations.html): find one account from one identifier. Two labelled
 * searches, each with its own button; "Search" is the single primary. Names and numbers travel in
 * a POST body and never reach the URL (10 C-5); a phone search asks for an access reason first
 * and the number is never echoed back. Filters (status tabs, Role and Verification) are not
 * personal, so they live in the URL and allow a browse without a search.
 */
export function PeopleView({
  filters,
  browse,
}: {
  filters: PeopleFilters;
  /** The filter-only browse read on the server; null when no filter is set. */
  browse: {
    rows: AdminUserListItem[];
    nextHref: string | null;
    prevHref: string | null;
    ok: boolean;
  } | null;
}) {
  const router = useRouter();
  const online = useOnline();
  const nameRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);
  const [phoneError, setPhoneError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [searching, setSearching] = useState<null | 'name' | 'phone'>(null);
  const [result, setResult] = useState<Result | null>(null);
  const [failed, setFailed] = useState<null | 'name' | 'phone'>(null);

  // "/" focuses the name field (PROPOSED key map).
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return;
      const t = e.target as HTMLElement | null;
      if (t?.closest('input, textarea, select') || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      nameRef.current?.focus();
    }
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, []);

  async function run(body: AdminUserSearch, by: 'name' | 'phone', reason?: string) {
    setSearching(by);
    setFailed(null);
    try {
      const res = await adminSend(
        'POST',
        '/users/search',
        body,
        AdminUserSearchResult,
        undefined,
        reason ? { accessReason: reason } : {},
      );
      setResult(
        by === 'name' ? { by, query: name.trim(), rows: res.data } : { by, rows: res.data },
      );
      // The number is never echoed: the field is cleared after a phone search.
      if (by === 'phone') setPhone('');
    } catch (err) {
      if (isSignedOut(err)) return;
      if (err instanceof AdminApiError && err.code === 'RATE_LIMITED') {
        const wait =
          typeof err.details.retry_after_s === 'number' ? err.details.retry_after_s : null;
        const text = PEOPLE_COPY.tooMany(minutesText(wait, 5));
        if (by === 'phone') setPhoneError(text);
        else setNameError(text);
      } else {
        setFailed(by);
        setResult(null);
      }
      if (by === 'phone') setPhone('');
    } finally {
      setSearching(null);
    }
  }

  function searchName(e: FormEvent) {
    e.preventDefault();
    const q = nameQuery(name);
    if (q.kind === 'error') {
      setNameError(q.message);
      return;
    }
    setNameError(null);
    void run(q.kind === 'user_id' ? { user_id: q.value } : { name: q.value }, 'name');
  }

  function searchPhone(e: FormEvent) {
    e.preventDefault();
    if (!validPhone(phone)) {
      setPhoneError(PEOPLE_COPY.invalidPhone);
      return;
    }
    setPhoneError(null);
    setAsking(true);
  }

  const hasFilters = Boolean(filters.status || filters.role || filters.verification);
  const withFilters = (next: Partial<PeopleFilters>) =>
    hrefWith('/people', { ...filters, ...next });
  const clearFilters = () => router.push('/people');

  let body: React.ReactNode;
  if (searching) {
    body = (
      <DataTable
        caption="People, searching"
        columns={PEOPLE_COLUMNS}
        rows={[]}
        rowKey={(r) => r.id}
        state="loading"
        empty={{ kind: 'search', title: '' }}
      />
    );
  } else if (failed) {
    body = (
      <DataTable
        caption="People"
        columns={PEOPLE_COLUMNS}
        rows={[]}
        rowKey={(r) => r.id}
        state="error"
        empty={{ kind: 'search', title: '' }}
        error={{
          kind: 'error',
          title: PEOPLE_COPY.failed,
          line: PEOPLE_COPY.failedLine,
          action: (
            <Button
              variant="secondary"
              size="sm"
              onClick={() =>
                failed === 'name' ? nameRef.current?.form?.requestSubmit() : setFailed(null)
              }
            >
              Try again
            </Button>
          ),
        }}
      />
    );
  } else if (result) {
    const rows = filtered(result.rows, filters);
    const empty: TableMessage =
      result.rows.length > 0 && rows.length === 0
        ? {
            kind: 'filtered',
            title: 'No results for these filters',
            action: (
              <Button size="sm" onClick={clearFilters}>
                Clear filters
              </Button>
            ),
          }
        : result.by === 'name'
          ? {
              kind: 'search',
              title: PEOPLE_COPY.noMatchName(result.query),
              line: PEOPLE_COPY.noMatchNameLine,
            }
          : { kind: 'search', title: PEOPLE_COPY.noMatchPhone };
    body = (
      <>
        {rows.length > 0 ? (
          <p className={styles.small} role="status">
            {result.by === 'phone'
              ? PEOPLE_COPY.phoneMatch(rows.length)
              : PEOPLE_COPY.people(rows.length)}
          </p>
        ) : null}
        <DataTable
          caption="People"
          columns={PEOPLE_COLUMNS}
          rows={rows.map(personRow)}
          rowKey={(r) => r.id}
          rowHref={(r) => (online ? `/people/${r.id}` : null)}
          empty={empty}
        />
      </>
    );
  } else if (browse) {
    const rows = browse.rows.map(personRow);
    body = (
      <>
        {browse.ok && rows.length > 0 ? (
          <p className={styles.small} role="status">
            {PEOPLE_COPY.people(rows.length)}
            {browse.nextHref ? ' on this page' : ''}
          </p>
        ) : null}
        <DataTable
          caption="People"
          columns={PEOPLE_COLUMNS}
          rows={rows}
          rowKey={(r) => r.id}
          rowHref={(r) => (online ? `/people/${r.id}` : null)}
          state={browse.ok ? 'ready' : 'error'}
          empty={{
            kind: 'filtered',
            title: 'No results for these filters',
            action: (
              <Button size="sm" onClick={clearFilters}>
                Clear filters
              </Button>
            ),
          }}
          error={{
            kind: 'error',
            title: PEOPLE_COPY.failed,
            line: 'Try again.',
            action: (
              <Button variant="secondary" size="sm" onClick={() => router.refresh()}>
                Try again
              </Button>
            ),
          }}
          pager={
            browse.nextHref || browse.prevHref
              ? { range: null, nextHref: browse.nextHref, prevHref: browse.prevHref }
              : undefined
          }
        />
      </>
    );
  } else {
    body = (
      <section className={styles.region} aria-label="Before a search">
        <div className={styles.regionBody} style={{ paddingTop: 'var(--tv-space-16)' }}>
          <p className={styles.inline}>
            <Search size={20} strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
            <span className={styles.label}>{PEOPLE_COPY.before}</span>
          </p>
        </div>
      </section>
    );
  }

  return (
    <div className={styles.stack}>
      <div className={styles.search}>
        <form className={styles.searchField} role="search" onSubmit={searchName} noValidate>
          <Field
            ref={nameRef}
            label="Name or account ID"
            value={name}
            placeholder="For example Rohit Bansal"
            autoComplete="off"
            maxLength={80}
            disabled={!online}
            error={nameError}
            onChange={(e) => {
              setName(e.target.value);
              setNameError(null);
            }}
          />
          <span className={styles.searchButton}>
            <Button
              type="submit"
              size="sm"
              disabled={!online}
              loading={searching === 'name'}
              loadingLabel="Searching"
            >
              Search
            </Button>
          </span>
        </form>
        <form className={styles.searchField} role="search" onSubmit={searchPhone} noValidate>
          <Field
            label="Phone number"
            value={phone}
            inputMode="tel"
            placeholder="10-digit mobile number"
            autoComplete="off"
            maxLength={16}
            disabled={!online}
            error={phoneError}
            helper={PEOPLE_COPY.phoneHelp}
            onChange={(e) => {
              setPhone(e.target.value);
              setPhoneError(null);
            }}
          />
          <span className={styles.searchButton}>
            <Button
              type="submit"
              variant="secondary"
              size="sm"
              disabled={!online}
              loading={searching === 'phone'}
              loadingLabel="Searching"
            >
              Search by phone
            </Button>
          </span>
        </form>
      </div>
      <div className={styles.filters}>
        <SelectField
          label="Role"
          value={filters.role ?? ''}
          disabled={!online}
          onChange={(e) =>
            router.push(
              withFilters({ role: (e.target.value || undefined) as PeopleFilters['role'] }),
            )
          }
        >
          <option value="">All</option>
          <option value="homeowner">Homeowner</option>
          <option value="professional">Professional</option>
        </SelectField>
        <SelectField
          label="Verification"
          value={filters.verification ?? ''}
          disabled={!online}
          onChange={(e) => router.push(withFilters({ verification: e.target.value || undefined }))}
        >
          <option value="">All</option>
          <option value="verified">Verified</option>
          <option value="pending">Pending</option>
          <option value="needs_more">Needs more</option>
          <option value="rejected">Rejected</option>
          <option value="suspended">Suspended</option>
          <option value="not_started">Not started</option>
        </SelectField>
        {hasFilters ? (
          <Button variant="tertiary" size="sm" onClick={clearFilters}>
            Clear filters
          </Button>
        ) : null}
      </div>
      <FilterTabs
        label="Account status"
        current={filters.status ?? 'all'}
        tabs={STATUS_TABS.map((t) => ({
          href: withFilters({ status: t.value }),
          label: t.label,
          value: t.value ?? 'all',
        }))}
      />
      {body}
      <p className={styles.caption}>Keys: / focuses the name field.</p>
      <AccessReasonDialog
        open={asking}
        kind="phone_search"
        onConfirm={(reason) => {
          setAsking(false);
          void run({ phone: phone.trim() }, 'phone', reason);
        }}
        onClose={() => setAsking(false)}
      />
    </div>
  );
}
