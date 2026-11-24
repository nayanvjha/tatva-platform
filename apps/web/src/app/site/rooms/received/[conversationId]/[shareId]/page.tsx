import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { z } from 'zod';
import { RoomSharePage } from '@/components/sharing/RoomSharePage';
import { memberSignInOn } from '@/lib/web-features';

/**
 * EC-018 (spec EC-M-03, 12.10 rule 4; D-EC-1804): the professional's read of the one room design
 * version a homeowner sent into their conversation (the link in the message). Needs Tatva sign-in
 * on the web (`WEB_MEMBER_SIGNIN`), then comes back here through `/sign-in`. Never indexed.
 */
export const metadata: Metadata = {
  title: { absolute: 'A room design sent to you | Tatva' },
  robots: { index: false, follow: false },
  referrer: 'no-referrer',
};

export const dynamic = 'force-dynamic';

export default async function ReceivedRoomRoute({
  params,
}: {
  params: Promise<{ conversationId: string; shareId: string }>;
}) {
  if (!memberSignInOn(process.env)) notFound();
  const { conversationId, shareId } = await params;
  if (!z.uuid().safeParse(conversationId).success || !z.uuid().safeParse(shareId).success)
    notFound();
  return <RoomSharePage source={{ kind: 'conversation', conversationId, shareId }} />;
}
