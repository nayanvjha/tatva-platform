import { ShieldCheck } from 'lucide-react';
import type { Metadata } from 'next';
import { PageHeader } from '@/components/admin/PageHeader';
import { EmptyState } from '@/components/states/EmptyState';

// The console layout's title template applies to child segments only, so this page sets its own.
export const metadata: Metadata = { title: { absolute: 'Today · Tatva operations' } };

/** ADM-02 Today is built in P14. Reaching it needs a staff session with two-factor. */
export default function ConsoleHome() {
  return (
    <>
      <PageHeader eyebrow="Waiting on us" title="Today" />
      <EmptyState icon={ShieldCheck} title="Nothing waiting yet">
        Today&apos;s queues (verifications, reports, people) arrive with their phases. You are
        signed in with two-factor.
      </EmptyState>
    </>
  );
}
