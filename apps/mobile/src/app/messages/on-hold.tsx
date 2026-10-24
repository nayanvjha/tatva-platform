import { InboxScreen } from '@/components/messaging/InboxScreen';

/** M-01 read-only, opened from A-17 while the account is on hold (MVP-D-080, global states). */
export default function OnHoldInbox() {
  return <InboxScreen onHold />;
}
