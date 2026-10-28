import type { Metadata } from 'next';
import { PageHeader } from '@/components/admin/PageHeader';
import { PageState } from '@/components/admin/PageState';
import { adminGet } from '@/lib/admin-api';
import { requireStaff } from '@/lib/admin-session';
import { TODAY_COPY } from '@/lib/operations';
import { loadToday } from '@/lib/today';
import { TodayView } from './TodayView';

// The console layout's title template applies to child segments only, so this page sets its own.
export const metadata: Metadata = { title: { absolute: 'Today · Tatva operations' } };

/**
 * ADM-02 Today (P14.1-2): read on the server so the first paint has numbers; the view refreshes
 * in place. When the counts cannot be read at all, the page-region error (the rail still works).
 */
export default async function ConsoleHome() {
  const me = await requireStaff();
  const data = await loadToday(async (path, schema) => {
    const res = await adminGet(path, schema);
    return res.ok ? res.data : null;
  }, me.role);
  if (!data) {
    return (
      <>
        <PageHeader eyebrow="Waiting on us" title="Today" />
        <PageState
          eyebrow="Waiting on us"
          title={TODAY_COPY.loadFailed}
          action={{ href: '/', label: 'Try again' }}
          code="TODAY_UNAVAILABLE"
        >
          {TODAY_COPY.loadFailedLine}
        </PageState>
      </>
    );
  }
  return <TodayView role={me.role} initial={data} />;
}
