import type { Metadata } from 'next';
import { RoomSharePage } from '@/components/sharing/RoomSharePage';

/**
 * EC-018 (spec EC-R-11, EC-J-04; D-EC-15, D-EC-1802): a room design someone shared as a link. No
 * sign-in. The API decides everything (a missing, ended or stopped link, or sharing switched off, all
 * show "This link is private or has expired"). Never indexed; the token never leaves as a referrer.
 */
export const metadata: Metadata = {
  title: { absolute: 'A room design shared with you | Tatva' },
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export const dynamic = 'force-dynamic';

export default async function SharedRoomRoute({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  return <RoomSharePage source={{ kind: 'token', token }} />;
}
