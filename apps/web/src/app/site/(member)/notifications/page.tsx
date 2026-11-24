import type { Metadata } from 'next';
import { NotificationsList } from '@/components/member/NotificationsList';

export const metadata: Metadata = { title: { absolute: 'Notifications | Tatva' } };

/** G-03: in-app notifications (`GET /notifications`). */
export default function MemberNotifications() {
  return <NotificationsList />;
}
