import { LockKeyhole } from 'lucide-react';
import type { Metadata } from 'next';
import { PageHeader } from '@/components/admin/PageHeader';
import { EmptyState } from '@/components/states/EmptyState';

// The console layout's title template applies to child segments only, so this page sets its own.
export const metadata: Metadata = { title: { absolute: 'Today · Tatva operations' } };

/** ADM-02 Today is built in P14; staff sign-in (ADM-01, ADM-23) in P3. */
export default function ConsoleHome() {
  return (
    <>
      <PageHeader eyebrow="Waiting on us" title="Today" />
      <EmptyState icon={LockKeyhole} title="Sign in to see today's work">
        The console opens after staff sign-in with two-factor, which is built next. Until then it
        reads no member data.
      </EmptyState>
    </>
  );
}
