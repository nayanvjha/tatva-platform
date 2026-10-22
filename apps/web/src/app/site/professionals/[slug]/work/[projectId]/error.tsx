'use client';

import { ProfileLoadFailed } from '@/components/public/ProfileNotAvailable';

/** Project page server failure: a plain page with one action and no bar. */
export default function ProjectError() {
  return <ProfileLoadFailed retryHref="" />;
}
