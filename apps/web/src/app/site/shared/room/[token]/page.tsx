import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { RoomSharePage } from '@/components/sharing/RoomSharePage';
import { ShareOpened } from '@/components/sharing/ShareOpened';
import { shareState } from '@/components/sharing/share-check';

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
  // G-03: a link that no longer opens answers 404 with the one "private or expired" page.
  const state = await shareState('/rooms/shared', token);
  if (state === 'gone') notFound();
  return (
    <>
      {state === 'open' ? <ShareOpened result="shown" /> : null}
      <RoomSharePage source={{ kind: 'token', token }} />
    </>
  );
}
