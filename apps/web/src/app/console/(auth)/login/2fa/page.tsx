'use client';

import dynamic from 'next/dynamic';

/** The code step reads this tab's sign-in challenge from sessionStorage, so it renders in the browser only. */
const TwoFactorView = dynamic(() => import('./TwoFactorView'), { ssr: false });

export default function TwoFactorPage() {
  return <TwoFactorView />;
}
