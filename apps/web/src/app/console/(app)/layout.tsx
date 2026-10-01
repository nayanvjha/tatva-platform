import { redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { AdminShell } from '@/components/admin/AdminShell';
import { getAdminMe } from '@/lib/admin-session';

/** Every console page needs a staff session with two-factor (08 §4.1.2); otherwise ADM-01. */
export default async function SignedInLayout({ children }: { children: ReactNode }) {
  const me = await getAdminMe();
  if (!me) redirect('/login');
  return <AdminShell me={me}>{children}</AdminShell>;
}
