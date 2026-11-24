import { headers } from 'next/headers';
import type { ReactNode } from 'react';
import { PublicShell } from '@/components/public/PublicShell';
import { isMemberShellPath } from '@/lib/member-shell';

/**
 * The public host frame. G-03: the member shell's routes (`(member)/layout.tsx`) draw their own
 * frame, so the public header and footer are left out for them.
 */
export default async function SiteLayout({ children }: { children: ReactNode }) {
  const path = (await headers()).get('x-tatva-path') ?? '/';
  if (isMemberShellPath(path)) return children;
  return <PublicShell>{children}</PublicShell>;
}
