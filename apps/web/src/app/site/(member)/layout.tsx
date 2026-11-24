import type { Metadata } from 'next';
import { cookies, headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { MemberShell } from '@/components/member/MemberShell';
import { hasMemberSession, signInFor } from '@/lib/member-shell';
import { siteFeatures } from '@/lib/site-features';

export const metadata: Metadata = { robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

/**
 * G-03 task 7: the member shell routes. Behind `features.web_member_shell` and
 * `WEB_MEMBER_SIGNIN=on` (a switched-off shell answers "not available", 404); signed out they go to
 * `/sign-in?next=` and come back.
 */
export default async function MemberLayout({ children }: { children: ReactNode }) {
  const features = await siteFeatures();
  if (!features.memberShell) notFound();
  const cookieHeader = (await cookies())
    .getAll()
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
  if (!hasMemberSession(cookieHeader)) {
    redirect(signInFor((await headers()).get('x-tatva-path') ?? '/home'));
  }
  return <MemberShell features={features}>{children}</MemberShell>;
}
