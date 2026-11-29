import type { Metadata } from 'next';
import { requireStaff } from '@/lib/admin-session';
import { HomeLinksScreen } from './HomeLinksScreen';

export const metadata: Metadata = { title: 'Jobs without a project' };

/**
 * W0.03 (ADM-W003-1): jobs the backfill could not file under a home project, for Operations and
 * Super admin (the API refuses Support). The read happens in the browser after the access reason.
 */
export default async function HomeLinksPage() {
  await requireStaff();
  return <HomeLinksScreen />;
}
