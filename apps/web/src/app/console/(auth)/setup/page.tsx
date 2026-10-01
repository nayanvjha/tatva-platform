'use client';

import dynamic from 'next/dynamic';

/** Setup reads the invite token from the URL fragment, so it renders in the browser only. */
const SetupView = dynamic(() => import('./SetupView'), { ssr: false });

export default function SetupPage() {
  return <SetupView />;
}
