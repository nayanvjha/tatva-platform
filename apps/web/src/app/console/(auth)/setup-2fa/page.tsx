'use client';

import dynamic from 'next/dynamic';

/** Enrolment reads this tab's sign-in challenge from sessionStorage, so it renders in the browser only. */
const EnrolView = dynamic(() => import('./EnrolView'), { ssr: false });

export default function SetupTwoStepPage() {
  return <EnrolView />;
}
