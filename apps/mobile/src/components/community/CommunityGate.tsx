import { Redirect, type Href } from 'expo-router';
import type { ReactNode } from 'react';
import { useCommunityStatus } from '@/lib/community';

/**
 * MVP-T2-4: a community screen reached by a direct link (a deep link, an old notification, a
 * stale back stack) leaves once the server says the community switch is off, as the Studio
 * layout does for its own switch. Until the server answers the screen renders, and its own reads
 * answer COMMUNITY_DISABLED, so nothing community is ever shown from a guess.
 */
export function CommunityGate({ children, away }: { children: ReactNode; away: Href }) {
  const community = useCommunityStatus();
  if (community.loaded && !community.enabled) return <Redirect href={away} />;
  return <>{children}</>;
}
