'use client';

import { ProfileLoadFailed } from '@/components/public/ProfileNotAvailable';

/** WEB-PROFILE server failure: a plain page with one action and no bar. */
export default function ProfessionalError() {
  return <ProfileLoadFailed retryHref="" />;
}
