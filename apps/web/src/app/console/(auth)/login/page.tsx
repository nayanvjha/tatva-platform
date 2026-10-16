import { AppStatus } from '@tatva/contracts';
import type { Metadata } from 'next';
import { publicGet } from '@/lib/admin-api';
import { param } from '@/lib/admin-list';
import { safeNext, sessionEndFrom } from '@/lib/admin-paths';
import { SignInForm } from './SignInForm';

export const metadata: Metadata = { title: 'Sign in' };

/**
 * ADM-01 Staff sign-in (admin shell 31.4). The notice after a session ended and the route to
 * return to arrive in the address (`ended`, `next`); the maintenance notice comes from
 * GET /app/status.
 */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const status = await publicGet('/app/status', AppStatus);
  return (
    <SignInForm
      ended={sessionEndFrom(param(sp.ended))}
      next={safeNext(param(sp.next))}
      maintenance={status?.maintenance.enabled ?? false}
    />
  );
}
