import type { Metadata } from 'next';
import { cookies, headers } from 'next/headers';
import { notFound, redirect } from 'next/navigation';
import type { ReactNode } from 'react';
import { readAppFeatures } from '@/lib/site-features';
import { hasMemberSession, signInFor } from '@/lib/member-shell';
import { memberSignInOn } from '@/lib/web-features';

export const metadata: Metadata = { robots: { index: false, follow: false } };
export const dynamic = 'force-dynamic';

/**
 * G-13: the Creative Canvas (`/canvas`, `/canvas/{id}`), a full-screen tool outside the member shell.
 * Exists only with `features.canvas_web` on and web sign-in; signed out goes to sign-in and back.
 */
export default async function CanvasLayout({ children }: { children: ReactNode }) {
  const flags = await readAppFeatures();
  if ((flags?.flags.canvas_web?.state ?? 'off') !== 'on' || !memberSignInOn(process.env))
    notFound();
  const cookieHeader = (await cookies())
    .getAll()
    .map((c) => `${c.name}=${c.value}`)
    .join('; ');
  if (!hasMemberSession(cookieHeader))
    redirect(signInFor((await headers()).get('x-tatva-path') ?? '/canvas'));
  return <>{children}</>;
}
