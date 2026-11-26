import type { Metadata } from 'next';
import { CreditsPage } from '@/components/credits/CreditsPage';

export const metadata: Metadata = { title: { absolute: 'Credits | Tatva' } };

/** G-24: the member's credit balance and history. */
export default function MemberCredits() {
  return <CreditsPage />;
}
