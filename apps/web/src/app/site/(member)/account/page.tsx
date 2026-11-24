import type { Metadata } from 'next';
import { AccountPage } from '@/components/plan-studio/account/AccountPages';

export const metadata: Metadata = { title: { absolute: 'Account | Tatva' } };

/** G-03: the member's account and web sessions (moved from `/studio/plan/account`). */
export default function MemberAccount() {
  return <AccountPage />;
}
